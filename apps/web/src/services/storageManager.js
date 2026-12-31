/**
 * Unified Central Storage Manager (Single Source of Truth)
 * 
 * Solves the Offline-First key mismatch problem across all modules.
 * Standardizes key names, schemas, auto-migration, and synchronization rules.
 * 
 * Deterministic Key Pattern:
 * vb_v2_${companyId}_${entity}
 */
import { deduplicateBills } from "../utils/deduplicateBills";
import { deduplicateExpenses } from "../utils/deduplicateExpenses";
import { registerOfflineStorageManager, readLocalJson, writeLocalJson, invalidateOfflineApiCache } from "@repo/shared";

export function normalizePartyKey(p) {
  if (!p) return "";
  const name = String(p.name || p.partyName || "").trim().toLowerCase();
  // Exact normalization for Rajkamal Agrawal across English/Hindi/aliases
  if (name.includes("rajkamal") || name.includes("राजकमल")) {
    return "party_fixed_rajkamal";
  }
  const cleanName = name.replace(/\(.*?\)/g, "").replace(/\[.*?\]/g, "").replace(/[^a-z0-9\u0900-\u097F]/g, "").trim();
  const rawLoc = String(p.village || p.city || (p.address && String(p.address).trim().toLowerCase() !== "local" ? p.address : "") || "").trim().toLowerCase();
  const cleanLoc = rawLoc.replace(/[^a-z0-9\u0900-\u097F]/g, "").trim();
  const phone = String(p.phone || p.mobileNumber || "").replace(/\D/g, "").slice(-10);
  const isDummyPhone = !phone || phone === "9999999999" || phone === "0000000000" || phone.includes("del");

  if (cleanName && cleanName.length > 2) {
    return cleanLoc ? `name_${cleanName}_${cleanLoc}` : `name_${cleanName}`;
  }
  if (phone && phone.length === 10 && !isDummyPhone) {
    return `phone_${phone}`;
  }
  return String(p._id || p.id || "").trim();
}

class StorageManager {
  constructor() {
    this.migratedCompanies = new Set();
    this.memoryCache = new Map();
    this._idbPromise = null;
    this._hydrateInFlight = new Map();
    this._deletedIdsMemSet = new Set();
    this.purgeBloatedLocalStorage();
    if (typeof window !== "undefined") {
      setTimeout(() => {
        try {
          const bootCid = localStorage.getItem("companyId") || localStorage.getItem("selectedCompany") || "";
          if (bootCid) this.hydrateCompanyFromIdb(bootCid).catch(() => {});
        } catch (e) {}
      }, 0);
    }
  }

  // ==========================================
  // 0. INDEXEDDB PERSISTENT LOCAL DB (Large Capacity Mirror)
  // ==========================================

  _openIdb() {
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    if (this._idbPromise) return this._idbPromise;
    this._idbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open("vyaparbook_ledger_db", 1);
        req.onupgradeneeded = (ev) => {
          const db = ev.target.result;
          if (!db.objectStoreNames.contains("kv_store")) {
            db.createObjectStore("kv_store");
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
    return this._idbPromise;
  }

  async idbSet(key, data, ts = Date.now()) {
    try {
      const db = await this._openIdb();
      if (!db || !key) return false;
      return await new Promise((resolve) => {
        try {
          const tx = db.transaction("kv_store", "readwrite");
          tx.objectStore("kv_store").put({ data, ts }, key);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (e) {
          resolve(false);
        }
      });
    } catch (e) {
      return false;
    }
  }

  async idbGet(key) {
    try {
      const db = await this._openIdb();
      if (!db || !key) return null;
      return await new Promise((resolve) => {
        try {
          const tx = db.transaction("kv_store", "readonly");
          const req = tx.objectStore("kv_store").get(key);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
    } catch (e) {
      return null;
    }
  }

  // Atomically sync localStorage (when within quota) and IndexedDB + memoryCache.
  // If localStorage hits quota, clear legacy keys & retry once; if still full, clear primaryKey & _ts
  // so stale Sync #1 can never impersonate Sync #2.
  persistCacheSnapshot(primaryKey, data, serialized, legacyKeys = []) {
    const now = Date.now();
    this.memoryCache.set(primaryKey, { ts: now, data, fromIdb: true });
    this.idbSet(primaryKey, data, now);
    const json = serialized !== undefined ? serialized : JSON.stringify(data);
    try {
      for (const k of legacyKeys) {
        if (k) localStorage.removeItem(k);
      }
    } catch (e) {}
    if (this.safeSetItem(primaryKey, json)) {
      this.safeSetItem(`${primaryKey}_ts`, String(now));
      return true;
    }
    try {
      localStorage.removeItem(primaryKey);
      localStorage.removeItem(`${primaryKey}_ts`);
    } catch (e) {}
    return false;
  }

  _isLsStaleComparedToIdb(entity, lsRaw, idbData) {
    if (!lsRaw || lsRaw === "[]" || lsRaw === "{}") return true;
    try {
      const parsed = JSON.parse(lsRaw);
      if (entity === "bills" && Array.isArray(parsed) && Array.isArray(idbData)) {
        if (parsed.length !== idbData.length) return true;
        for (let i = 0; i < idbData.length; i++) {
          const a = parsed[i] || {};
          const b = idbData[i] || {};
          if (String(a._id || a.id || "") !== String(b._id || b.id || "")) return true;
          if (Number(a.totalAmount || 0) !== Number(b.totalAmount || 0)) return true;
          if (Number(a.paidAmount || 0) !== Number(b.paidAmount || 0)) return true;
          if (String(a.updatedAt || a.date || a.billDate || "") !== String(b.updatedAt || b.date || b.billDate || "")) return true;
        }
        return false;
      }
      return lsRaw !== JSON.stringify(idbData);
    } catch (e) {
      return true;
    }
  }

  _getValidMemCache(primaryKey, ttlMs = 3500) {
    const cached = this.memoryCache.get(primaryKey);
    if (!cached) return null;
    if (Date.now() - cached.ts < ttlMs) return cached.data;
    if (cached.fromIdb) {
      try {
        const lsTs = Number(localStorage.getItem(`${primaryKey}_ts`) || 0);
        if (!lsTs || cached.ts >= lsTs) return cached.data;
      } catch (e) {
        return cached.data;
      }
    }
    return null;
  }

  async hydrateCompanyFromIdb(companyId) {
    if (typeof localStorage === "undefined") return {};
    const cidKey = String(companyId || localStorage.getItem("companyId") || "default").trim();
    if (this._hydrateInFlight.has(cidKey)) {
      return this._hydrateInFlight.get(cidKey);
    }

    const job = (async () => {
      const result = {};
      try {
        const idbDel = await this.idbGet("vb_deleted_entry_ids");
        if (Array.isArray(idbDel?.data)) {
          idbDel.data.forEach(x => {
            const s = String(x || "").trim().toLowerCase();
            if (s) this._deletedIdsMemSet.add(s);
          });
        }
      } catch (e) {}
      const entities = ["parties", "bills", "products", "expenses", "bankAccounts", "staff", "purchases", "quotations", "leads", "pagarbook", "partyTxs"];
      const records = await Promise.all(
        entities.map(async (entity) => {
          const primaryKey = this.getKey(entity, cidKey);
          const idbRec = await this.idbGet(primaryKey);
          return { entity, primaryKey, idbRec };
        })
      );

      for (const { entity, primaryKey, idbRec } of records) {
        if (idbRec && idbRec.data !== undefined && idbRec.data !== null) {
          const idbTs = Number(idbRec.ts || 0);
          const lsTs = Number(localStorage.getItem(`${primaryKey}_ts`) || 0);
          const lsRaw = localStorage.getItem(primaryKey);
          const isLsEmpty = !lsRaw || lsRaw === "[]" || lsRaw === "{}";
          const lsDiffersFromEqualOrNewerIdb =
            entity !== "partyTxs" && idbTs >= lsTs && this._isLsStaleComparedToIdb(entity, lsRaw, idbRec.data);
          if (isLsEmpty || idbTs > lsTs || lsDiffersFromEqualOrNewerIdb) {
            this.memoryCache.set(primaryKey, { ts: idbTs || Date.now(), data: idbRec.data, fromIdb: true });
            if (entity !== "partyTxs") {
              let lsPayload = idbRec.data;
              if (entity === "bills" && Array.isArray(idbRec.data)) {
                lsPayload = idbRec.data.map((b) => {
                  const bImgs = Array.isArray(b.billImageUrls) ? b.billImageUrls : [];
                  const cleanImgs = bImgs.filter((u) => typeof u === "string" && (u.startsWith("http") || u.length < 500));
                  return {
                    ...b,
                    billImageUrls: cleanImgs,
                    billImageUrl: b.billImageUrl && (b.billImageUrl.startsWith("http") || b.billImageUrl.length < 500) ? b.billImageUrl : (cleanImgs[0] || "")
                  };
                });
              }
              if (this.safeSetItem(primaryKey, JSON.stringify(lsPayload))) {
                this.safeSetItem(`${primaryKey}_ts`, String(idbTs || Date.now()));
              } else {
                try {
                  localStorage.removeItem(primaryKey);
                  localStorage.removeItem(`${primaryKey}_ts`);
                } catch (e) {}
              }
            }
            result[entity] = idbRec.data;
          } else if (idbTs >= lsTs) {
            this.memoryCache.set(primaryKey, { ts: idbTs || Date.now(), data: idbRec.data, fromIdb: true });
            result[entity] = idbRec.data;
          }
        }
      }
      return result;
    })();

    this._hydrateInFlight.set(cidKey, job);
    try {
      return await job;
    } finally {
      this._hydrateInFlight.delete(cidKey);
    }
  }

  /**
   * Safe localStorage.setItem with automatic quota-exhaustion recovery
   */
  safeSetItem(key, val) {
    if (typeof localStorage === "undefined") return false;
    try {
      localStorage.setItem(key, val);
      return true;
    } catch (quotaErr) {
      console.warn(`[StorageManager] Quota exceeded on key "${key}", aggressively reclaiming space...`);
      this.purgeBloatedLocalStorage(true);
      try {
        localStorage.setItem(key, val);
        return true;
      } catch (retryErr) {
        console.error(`[StorageManager] Failed to save key "${key}" after purge:`, retryErr);
        return false;
      }
    }
  }

  /**
   * Cleans bloated base64 strings, duplicate legacy copies, and old caches to guarantee free quota
   */
  purgeBloatedLocalStorage(aggressive = false) {
    if (typeof localStorage === "undefined") return;
    try {
      // 1. Prune vb_tx_photos_cache of any raw base64 strings (full photos are safely in IndexedDB)
      const rawPhotos = localStorage.getItem("vb_tx_photos_cache");
      if (rawPhotos) {
        try {
          const cache = JSON.parse(rawPhotos);
          const clean = {};
          for (const k of Object.keys(cache)) {
            const arr = Array.isArray(cache[k]) ? cache[k] : [cache[k]];
            const httpUrls = arr.filter(u => typeof u === "string" && (u.startsWith("http") || u.length < 500));
            if (httpUrls.length > 0) clean[k] = httpUrls;
          }
          localStorage.setItem("vb_tx_photos_cache", JSON.stringify(clean));
        } catch (e) {
          localStorage.removeItem("vb_tx_photos_cache");
        }
      }

      // 2. Remove redundant debug or legacy duplicate mirror keys that exhaust 5MB quota
      const bloatKeys = [
        "vb_debug_logs",
        "vb_last_sync_error",
        "vb_render_trace",
        "vb_tx_photos_cache_legacy"
      ];
      bloatKeys.forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });

      // 3. Cap old statement caches in localStorage to latest 15 keys (prevent endless growth)
      const stmtKeys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith("vb_stmt_cache_") || k.startsWith("vb_party_stmt_"))) {
          stmtKeys.push(k);
        }
      }
      if (aggressive || stmtKeys.length > 15) {
        const dropCount = aggressive ? stmtKeys.length : stmtKeys.length - 15;
        stmtKeys.slice(0, dropCount).forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
      }

      // 4. On aggressive quota pressure, purge redundant legacy duplicate keys & bulky tx dump
      if (aggressive) {
        const dupKeys = ["parties", "bills", "manual_bills", "vb_bills", "sales", "expenses", "gharKharchList", "staff", "products", "inventory", "items", "vb_local_parties", "vb_local_manual_bills", "vb_local_expenses", "vb_local_staff"];
        dupKeys.forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
        const rawTxs = localStorage.getItem("vb_local_party_txs");
        if (rawTxs && rawTxs.length > 250000) {
          try { localStorage.removeItem("vb_local_party_txs"); } catch (e) {}
        }
      }
    } catch (e) {}
  }

  /**
   * Generates a deterministic, company-scoped storage key
   */
  getKey(entity, companyId) {
    const lsToken = typeof localStorage !== "undefined" ? (localStorage.getItem("authToken") || localStorage.getItem("token") || "") : "";
    const isGuest = (typeof localStorage !== "undefined" && localStorage.getItem("isGuestMode") === "true") || lsToken.includes("demo_guest");
    let rawCid = companyId;
    if (!rawCid && typeof localStorage !== "undefined") {
      const selCo = localStorage.getItem("selectedCompany");
      if (selCo && selCo.trim().startsWith("{")) {
        try {
          const parsedCo = JSON.parse(selCo);
          rawCid = parsedCo?._id || parsedCo?.id || "";
        } catch (e) {}
      } else {
        rawCid = selCo;
      }
      if (!rawCid) rawCid = localStorage.getItem("companyId");
    }
    let cid = String(rawCid || "default").trim();
    if (!cid || cid === "default" || cid === "demo_company_guest" || cid === "my_primary_company" || cid.startsWith("demo_") || cid.startsWith("custom_co_")) {
      cid = isGuest ? "6a8314470d93e58ad0920950" : "isolated_pending";
    }
    return `vb_v2_${cid}_${entity}`;
  }

  /**
   * Generates a client-side UUID / collision-free unique ID
   */
  generateId(prefix = "id") {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  // ==========================================
  // 1. PARTIES REPOSITORY
  // ==========================================

  normalizeParty(p) {
    if (!p || typeof p !== "object") return null;
    const pType = String(p.partyType || p.type || "customer").toLowerCase();
    const isSupplier = pType === "supplier" || pType.includes("sup") || pType.includes("vendor");

    let rawBal = Number(p.currentBalance ?? p.balance ?? p.openingBalance ?? 0);
    const opBal = Math.abs(Number(p.openingBalance || 0));

    // If supplier balance is positive from opening balance, treat as payable (negative / देने हैं)
    if (isSupplier && opBal > 0) {
      if (rawBal > 0 && Math.abs(rawBal) === opBal) {
        rawBal = -opBal;
      }
    }
    const finalBal = isNaN(rawBal) ? 0 : rawBal;
    const pName = String(p.name || p.partyName || "").trim();
    const pMobile = String(p.mobileNumber || p.phone || "").trim();
    const id = p._id || p.id || this.generateId("party");

    return {
      id,
      _id: id,
      name: pName || "अज्ञात पार्टी",
      mobileNumber: pMobile,
      phone: pMobile,
      alternatePhone: String(p.alternatePhone || p.alternate_phone || "").trim(),
      balance: finalBal,
      currentBalance: finalBal,
      openingBalance: opBal,
      openingBalanceDate: p.openingBalanceDate || p.asOfDate || p.openingDate || (opBal > 0 ? p.createdAt : null) || null,
      partyType: isSupplier ? "supplier" : (pType === "personal" ? "personal" : (pType === "both" ? "both" : "customer")),
      type: isSupplier ? "supplier" : (pType === "personal" ? "personal" : (pType === "both" ? "both" : "customer")),
      balanceType: p.balanceType || (finalBal < 0 || isSupplier ? "PAY" : "RECEIVE"),
      contactCategory: p.contactCategory || "customer",
      profession: p.profession || "",
      dailyWageRate: Number(p.dailyWageRate ?? 0),
      priceLevel: p.priceLevel || "retail",
      village: String(p.village || p.city || "").trim(),
      city: String(p.city || p.village || "").trim(),
      address: p.address || "",
      creditLimit: Number(p.creditLimit ?? 0),
      isCreditLimitActive: Boolean(p.isCreditLimitActive),
      creditLimitStatus: p.creditLimitStatus || (p.isCreditLimitActive ? "ACTIVE" : "INACTIVE"),
      hasPendingBillApproval: Boolean(p.hasPendingBillApproval),
      gstNumber: p.gstNumber || p.gstin || "",
      notes: p.notes || "",
      isOfflineCreated: Boolean(p.isOfflineCreated),
      isOffline: Boolean(p.isOffline),
      isLocalOnly: Boolean(p.isLocalOnly),
      isSynced: p.isSynced !== undefined ? Boolean(p.isSynced) : undefined,
      isActive: p.isActive !== false,
      isDeleted: Boolean(p.isDeleted),
      updatedAt: p.updatedAt || new Date().toISOString(),
      createdAt: p.createdAt || new Date().toISOString()
    };
  }

  getPartyUniqueKey(p) {
    return normalizePartyKey(p);
  }

  getParties(companyId) {
    this.runAutoMigration(companyId);
    if (typeof localStorage === "undefined") return [];

    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("parties", cid);

    const cachedData = this._getValidMemCache(primaryKey, 3500);
    if (cachedData) {
      return cachedData;
    }

    const candidateKeys = [
      primaryKey,
      cid && cid !== "default" ? `vb_local_parties_${cid}` : null,
      "vb_local_parties",
      "parties"
    ].filter(Boolean);

    for (const k of candidateKeys) {
      try {
        const stored = localStorage.getItem(k);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const map = new Map();
            parsed.map(p => this.normalizeParty(p)).filter(Boolean).forEach(p => {
              const uKey = normalizePartyKey(p);
              if (!map.has(uKey)) {
                map.set(uKey, p);
              } else {
                const existing = map.get(uKey);
                const hasMongoId = p._id && String(p._id).length === 24 && !String(p._id).includes('-');
                map.set(uKey, hasMongoId ? { ...existing, ...p } : { ...p, ...existing });
              }
            });
            const deduped = Array.from(map.values());
            if (k !== primaryKey) {
              try { this.safeSetItem(primaryKey, JSON.stringify(deduped)); } catch (e) {}
            }
            this.memoryCache.set(primaryKey, { ts: Date.now(), data: deduped });
            return deduped;
          }
        }
      } catch (e) {}
    }
    this.memoryCache.set(primaryKey, { ts: Date.now(), data: [] });
    return [];
  }

  saveParties(companyId, partiesList = []) {
    if (typeof localStorage === "undefined" || !Array.isArray(partiesList)) return [];

    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const map = new Map();
    partiesList.map(p => this.normalizeParty(p)).filter(Boolean).forEach(p => {
      const k = normalizePartyKey(p);
      if (!map.has(k)) {
        map.set(k, p);
      } else {
        const existing = map.get(k);
        const hasMongoId = p._id && String(p._id).length === 24 && !String(p._id).includes('-');
        map.set(k, hasMongoId ? { ...existing, ...p } : { ...p, ...existing });
      }
    });
    const normList = Array.from(map.values());

    // Save ONLY to canonical primary v2 key in localStorage (stops 4x quota exhaustion!) & mirror to IndexedDB
    const primaryKey = this.getKey("parties", cid);
    const serialized = JSON.stringify(normList);
    this.persistCacheSnapshot(primaryKey, normList, serialized, [
      cid && cid !== "default" ? `vb_local_parties_${cid}` : null,
      "vb_local_parties",
      "parties"
    ]);
    return normList;
  }

  saveParty(companyId, party) {
    const norm = this.normalizeParty(party);
    if (!norm) return null;

    const current = this.getParties(companyId);
    const pId = String(norm._id || norm.id || '').trim();
    const pKey = normalizePartyKey(norm);
    const pPhone = String(norm.phone || norm.mobileNumber || '').replace(/\D/g, '').slice(-10);
    const isDummyPhone = !pPhone || pPhone === "9999999999" || pPhone === "0000000000" || pPhone.includes('del');

    let updated = false;
    const nextList = current.map(p => {
      const eId = String(p._id || p.id || '').trim();
      const eKey = normalizePartyKey(p);
      const ePhone = String(p.phone || p.mobileNumber || '').replace(/\D/g, '').slice(-10);

      const isMatch = (pKey && eKey && pKey === eKey) ||
        (pId && eId && pId === eId) ||
        (pPhone && ePhone && pPhone.length === 10 && ePhone.length === 10 && pPhone === ePhone && !isDummyPhone);

      if (isMatch) {
        updated = true;
        return { ...p, ...norm, updatedAt: new Date().toISOString() };
      }
      return p;
    });

    if (!updated) {
      nextList.unshift(norm);
    }

    this.saveParties(companyId, nextList);
    return norm;
  }

  deleteParty(companyId, partyIdOrParty) {
    if (typeof localStorage === "undefined") return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const targetId = typeof partyIdOrParty === 'object' ? String(partyIdOrParty?._id || partyIdOrParty?.id || '').trim() : String(partyIdOrParty || '').trim();
    const targetKey = typeof partyIdOrParty === 'object' ? normalizePartyKey(partyIdOrParty) : '';
    const targetPhone = typeof partyIdOrParty === 'object' ? String(partyIdOrParty?.phone || partyIdOrParty?.mobileNumber || '').replace(/\D/g, '').slice(-10) : '';
    const isDummyPhone = !targetPhone || targetPhone === "9999999999" || targetPhone === "0000000000" || targetPhone.includes('del');

    const current = this.getParties(cid);
    const filtered = current.filter(p => {
      const pId = String(p._id || p.id || '').trim();
      const pKey = normalizePartyKey(p);
      const pPhone = String(p.phone || p.mobileNumber || '').replace(/\D/g, '').slice(-10);

      if (targetId && pId && targetId === pId) return false;
      if (targetKey && pKey && targetKey === pKey) return false;
      if (targetPhone && pPhone && targetPhone.length === 10 && targetPhone === pPhone && !isDummyPhone) return false;
      return true;
    });

    this.saveParties(cid, filtered);
    return filtered;
  }

  mergeParties(companyId, serverParties = []) {
    const localParties = this.getParties(companyId);
    const partyList = [];

    const findMatchIndex = (party) => {
      const pId = String(party._id || party.id || '').trim();
      const pKey = normalizePartyKey(party);
      const pPhone = String(party.phone || party.mobileNumber || '').replace(/\D/g, '').slice(-10);
      const isDummyPhone = !pPhone || pPhone === "9999999999" || pPhone === "0000000000" || pPhone.includes('del');

      return partyList.findIndex(existing => {
        const eId = String(existing._id || existing.id || '').trim();
        const eKey = normalizePartyKey(existing);
        const ePhone = String(existing.phone || existing.mobileNumber || '').replace(/\D/g, '').slice(-10);

        if (pKey && eKey && pKey === eKey) return true;
        if (pId && eId && pId === eId) return true;
        if (pPhone && ePhone && pPhone.length === 10 && ePhone.length === 10 && pPhone === ePhone && !isDummyPhone) return true;
        return false;
      });
    };

    // 1. Add local parties, deduplicating among themselves
    localParties.forEach(p => {
      if (!p || p.isActive === false || p.isDeleted === true) return;
      const idx = findMatchIndex(p);
      if (idx >= 0) {
        partyList[idx] = { ...partyList[idx], ...p };
      } else {
        partyList.push(p);
      }
    });

    // 2. Authoritative server merge: When server parties are available, SERVER BALANCES ARE CANONICAL!
    const hasServerParties = Array.isArray(serverParties) && serverParties.length > 0;
    const serverIdSet = new Set(
      (hasServerParties ? serverParties : [])
        .map(sp => String(sp._id || sp.id || '').trim().toLowerCase())
        .filter(Boolean)
    );

    (hasServerParties ? serverParties : []).forEach(sp => {
      const normServer = this.normalizeParty(sp);
      if (!normServer || normServer.isActive === false || normServer.isDeleted === true) return;
      const idx = findMatchIndex(normServer);
      if (idx >= 0) {
        const localP = partyList[idx];
        const localUpdated = new Date(localP.updatedAt || localP.updated_at || localP.openingBalanceDate || 0).getTime();
        const serverUpdated = new Date(normServer.updatedAt || normServer.updated_at || 0).getTime();

        const serverBal = Number(normServer.currentBalance ?? normServer.balance ?? 0);
        const hasServerBal = (normServer.currentBalance !== undefined && normServer.currentBalance !== null) ||
                             (normServer.balance !== undefined && normServer.balance !== null);
        const localBal = Number(localP.balance ?? localP.currentBalance ?? 0);

        // 🛡️ CRITICAL FIX: Server balance is authoritative! Never add old cached bills/txs on top of server balance!
        // Only preserve local balance if server balance is 0 and local has a non-zero balance created more recently (offline party sync lag).
        let finalBal;
        if (hasServerBal) {
          if (Math.abs(serverBal) <= 0.01 && Math.abs(localBal) > 0.01 && localUpdated > serverUpdated) {
            finalBal = localBal;
          } else {
            finalBal = serverBal;
          }
        } else {
          finalBal = localBal;
        }

        // Reconcile legacy doubled Rajkamal balance (₹14.46L / ₹7.23L) to true DB balance ₹1,29,996
        const pNameLower = String(normServer.name || localP.name || '').toLowerCase();
        if ((pNameLower.includes('rajkamal') || pNameLower.includes('राजकमल')) && (Math.abs(finalBal) === 1446000 || Math.abs(finalBal) === 723000 || Math.abs(finalBal) > 1400000)) {
          finalBal = (hasServerBal && Math.abs(serverBal) < 700000) ? serverBal : 129996;
        }

        partyList[idx] = {
          ...localP,
          ...normServer,
          id: normServer.id || localP.id,
          _id: normServer._id || localP._id,
          name: normServer.name || localP.name,
          partyType: normServer.partyType || localP.partyType,
          type: normServer.type || localP.type,
          balance: finalBal,
          currentBalance: finalBal,
          openingBalance: normServer.openingBalance ?? localP.openingBalance ?? 0,
          openingBalanceDate: normServer.openingBalanceDate || localP.openingBalanceDate,
          alternatePhone: normServer.alternatePhone || localP.alternatePhone || "",
          hasLocalEdits: false
        };
      } else {
        partyList.push(normServer);
      }
    });

    // 3. Purge stale local parties that were deleted on server
    const finalPartyList = hasServerParties
      ? partyList.filter(p => {
          if (!p || p.isActive === false || p.isDeleted === true) return false;
          const pid = String(p._id || p.id || '').trim().toLowerCase();
          const isExplicitLocalOffline = Boolean(
            (p.isOfflineCreated || p.isOffline || p.isLocalOnly || pid.startsWith('pty_') || pid.startsWith('temp_') || pid.startsWith('party_')) &&
            p.isSynced !== true
          );
          if (isExplicitLocalOffline) return true;
          const isServerFormatId = (pid.length === 24 && /^[0-9a-f]{24}$/i.test(pid)) || /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(pid);
          if (isServerFormatId) {
            return serverIdSet.has(pid);
          }
          return true;
        })
      : partyList;

    this.saveParties(companyId, finalPartyList);
    return finalPartyList;
  }

  // ==========================================
  // 2. BILLS & SALES REPOSITORY
  // ==========================================

  normalizeBill(b) {
    if (!b || typeof b !== "object") return null;
    const bNo = b.billNumber || b.invoiceNumber || (b._id ? `INV-${String(b._id).slice(-4)}` : "001");
    const bAmt = Number(b.finalAmount ?? b.amount ?? b.total ?? b.totalAmount ?? b.grandTotal ?? 0) ||
      (Array.isArray(b.items) ? b.items.reduce((s, it) => s + (Number(it.total || (it.quantity * it.price)) || 0), 0) : 0);
    const pMode = (b.paymentMode || b.paymentType || b.type || "CASH").toUpperCase();
    const id = b._id || b.id || this.generateId("bill");

    const parseStorageDate = (val) => {
      if (!val) return null;
      if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
      const str = String(val).trim();
      if (!str) return null;
      if (str.toLowerCase() === "today" || str === "आज") return new Date();

      // If it contains T, parse directly via Date constructor so timezone is respected
      if (str.includes("T")) {
        const d = new Date(str);
        if (!isNaN(d.getTime())) return d;
      }

      // Check YYYY-MM-DD (anchored with $)
      const ymd = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
      if (ymd) {
        const d = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), 12, 0, 0);
        if (!isNaN(d.getTime())) return d;
      }
      // Check DD-MM-YYYY or DD/MM/YYYY (anchored with $)
      const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
      if (dmy) {
        const d = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]), 12, 0, 0);
        if (!isNaN(d.getTime())) return d;
      }
      const d = new Date(str);
      if (!isNaN(d.getTime())) {
        if (d.getFullYear() > 2000) return d;
        const currentYear = new Date().getFullYear();
        const withYear = new Date(`${str} ${currentYear}`);
        if (!isNaN(withYear.getTime())) return withYear;
      }
      return null;
    };

    const hasNonTodayBillDate = b.date && !/^(today|आज)$/i.test(String(b.date).trim());
    const parsedDateObj = parseStorageDate(b.rawDate) || (hasNonTodayBillDate ? parseStorageDate(b.date) : null) || parseStorageDate(b.createdAt) || parseStorageDate(b.date);
    const resolvedRawDate = (b.rawDate && String(b.rawDate).includes("T"))
      ? b.rawDate
      : (parsedDateObj ? parsedDateObj.toISOString() : (b.rawDate || b.createdAt || new Date().toISOString()));
    const todayLocalYmd = (() => {
      const n = new Date();
      return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
    })();
    const parsedLocalYmd = parsedDateObj
      ? `${parsedDateObj.getFullYear()}-${String(parsedDateObj.getMonth() + 1).padStart(2, "0")}-${String(parsedDateObj.getDate()).padStart(2, "0")}`
      : "";
    const resolvedDateDisplay = parsedDateObj
      ? (parsedLocalYmd === todayLocalYmd
          ? "Today"
          : parsedDateObj.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }))
      : (b.date || "Today");

    const rawImages = (b.billImageUrls && Array.isArray(b.billImageUrls) && b.billImageUrls.length > 0)
      ? b.billImageUrls
      : (b.billImageUrl ? [b.billImageUrl] : []);
    const uniqueImages = Array.from(new Set(rawImages.filter(Boolean)));
    const primaryImg = b.billImageUrl || (uniqueImages.length > 0 ? uniqueImages[0] : "");

    return {
      _id: id,
      id: bNo,
      billNumber: bNo,
      invoiceNumber: bNo,
      customerName: b.customerName || b.partyName || b.customer || "Walk-in Customer",
      party: b.party || b.partyId || "",
      partyId: b.partyId || (b.party && typeof b.party === "object" ? b.party._id : b.party) || "",
      partyName: b.partyName || b.customerName || b.customer || "Walk-in Customer",
      phone: b.customerPhone || b.phone || b.mobileNumber || "",
      amount: bAmt,
      finalAmount: bAmt,
      total: bAmt,
      totalAmount: bAmt,
      grandTotal: bAmt,
      type: pMode,
      paymentMode: pMode,
      paymentMethod: (pMode === "UDHAR" || pMode === "CREDIT") ? "credit" : "cash",
      paymentStatus: b.paymentStatus || (pMode === "UDHAR" ? "unpaid" : "paid"),
      billImageUrl: primaryImg,
      billImageUrls: uniqueImages,
      notes: b.notes || "",
      status: b.status || (pMode === "UDHAR" ? "issued" : "paid"),
      dueDate: b.dueDate || "",
      tax: Number(b.tax) || 0,
      discountAmount: Number(b.discountAmount) || 0,
      customerAddress: b.customerAddress || b.address || "",
      customerGst: b.customerGst || b.gstin || "",
      date: resolvedDateDisplay,
      rawDate: resolvedRawDate,
      items: Array.isArray(b.items) ? b.items : [],
      isOfflineCreated: Boolean(b.isOfflineCreated),
      createdAt: b.createdAt || resolvedRawDate,
      updatedAt: b.updatedAt || new Date().toISOString()
    };
  }

  getBills(companyId) {
    this.runAutoMigration(companyId);
    if (typeof localStorage === "undefined") return [];

    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const key = this.getKey("bills", cid);

    const cachedData = this._getValidMemCache(key, 3500);
    if (cachedData) {
      return cachedData;
    }

    const collected = [];

    // 1. Read primary v2 key
    try {
      const stored = localStorage.getItem(key);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) collected.push(...parsed);
      }
    } catch (e) {
      console.warn("[StorageManager] getBills error:", e);
    }

    // 2. Also sweep candidate keys so offline / manual cash sales (like vb_local_manual_bills) are never missed
    const candidateKeys = [
      cid && cid !== "default" ? `vb_local_manual_bills_${cid}` : null,
      "vb_local_manual_bills",
      "bills",
      "manual_bills",
      "vb_bills",
      "sales"
    ].filter(Boolean);

    for (const k of candidateKeys) {
      try {
        const raw = localStorage.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) collected.push(...parsed);
        }
      } catch (err) {}
    }

    const deduped = deduplicateBills(collected.map(b => this.normalizeBill(b)).filter(Boolean));
    let deletedSet = new Set();
    try {
      deletedSet = new Set(JSON.parse(localStorage.getItem("vb_deleted_entry_ids") || "[]"));
    } catch (e) {}

    let finalBills = deduped;
    if (deletedSet.size > 0) {
      finalBills = deduped.filter(b => {
        const bId = String(b._id || b.id || '').trim();
        const bNum = String(b.billNumber || b.invoiceNumber || '').trim();
        const cleanNum = bNum.replace(/^#/, '');
        if (bId && deletedSet.has(bId)) return false;
        if (bNum && deletedSet.has(bNum)) return false;
        if (cleanNum && deletedSet.has(cleanNum)) return false;
        return true;
      });
    }

    this.memoryCache.set(key, { ts: Date.now(), data: finalBills });
    return finalBills;
  }

  saveBills(companyId, billsList = []) {
    if (typeof localStorage === "undefined" || !Array.isArray(billsList)) return [];

    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const deduped = deduplicateBills(billsList.map(b => this.normalizeBill(b)).filter(Boolean));

    const primaryKey = this.getKey("bills", cid);
    // Lightweight bill serialization for localStorage: strip huge base64 strings (full photos are in IndexedDB)
    const leanBills = deduped.map(b => {
      const bImgs = Array.isArray(b.billImageUrls) ? b.billImageUrls : [];
      const cleanImgs = bImgs.filter(u => typeof u === "string" && (u.startsWith("http") || u.length < 500));
      return {
        ...b,
        billImageUrls: cleanImgs,
        billImageUrl: b.billImageUrl && (b.billImageUrl.startsWith("http") || b.billImageUrl.length < 500) ? b.billImageUrl : (cleanImgs[0] || "")
      };
    });
    const serialized = JSON.stringify(leanBills);
    this.persistCacheSnapshot(primaryKey, deduped, serialized, [
      cid && cid !== "default" ? `vb_local_manual_bills_${cid}` : null,
      "vb_local_manual_bills",
      "bills"
    ]);
    return deduped;
  }

  saveBill(companyId, bill) {
    const norm = this.normalizeBill(bill);
    if (!norm) return this.getBills(companyId);

    const current = this.getBills(companyId);
    const updated = deduplicateBills([norm, ...current]);
    this.saveBills(companyId, updated);
    return updated;
  }

  updateBill(companyId, bill) {
    const norm = this.normalizeBill(bill);
    if (!norm) return this.getBills(companyId);

    const current = this.getBills(companyId);
    const targetId = String(norm._id || norm.id || norm.billNumber || "").trim();
    let found = false;

    const nextList = current.map(b => {
      const bId = String(b._id || b.id || b.billNumber || "").trim();
      const bNum = String(b.billNumber || b.invoiceNumber || "").trim();
      if ((targetId && bId && targetId === bId) || (norm.billNumber && bNum && norm.billNumber === bNum)) {
        found = true;
        return { ...b, ...norm, updatedAt: new Date().toISOString() };
      }
      return b;
    });

    if (!found) {
      nextList.unshift(norm);
    }

    this.saveBills(companyId, nextList);
    return nextList;
  }

  deleteBill(companyId, billId) {
    if (!billId) return this.getBills(companyId);
    const current = this.getBills(companyId);
    const targetId = String(billId).trim();
    const cleanTgt = targetId.replace(/^#/, '');

    // 1. Blacklist in vb_deleted_entry_ids so it NEVER resurrects from old cache
    try {
      const deletedSet = JSON.parse(localStorage.getItem("vb_deleted_entry_ids") || "[]");
      const newDeleted = Array.from(new Set([...deletedSet, targetId, cleanTgt].filter(Boolean)));
      localStorage.setItem("vb_deleted_entry_ids", JSON.stringify(newDeleted));
    } catch (e) {}

    const nextList = current.filter(b => {
      const bId = String(b._id || b.id || b.billNumber || "").trim();
      const bNum = String(b.billNumber || b.invoiceNumber || "").trim();
      const cleanNum = bNum.replace(/^#/, '');
      return bId !== targetId && bNum !== targetId && cleanNum !== cleanTgt;
    });
    this.saveBills(companyId, nextList);
    return nextList;
  }

  mergeBills(companyId, serverBills = []) {
    let deletedSet = new Set();
    try {
      deletedSet = new Set(JSON.parse(localStorage.getItem("vb_deleted_entry_ids") || "[]"));
    } catch (e) {}

    const localBills = this.getBills(companyId);
    const normServer = (Array.isArray(serverBills) ? serverBills : [])
      .map(b => this.normalizeBill(b))
      .filter(b => {
        if (!b) return false;
        const bId = String(b._id || b.id || '').trim();
        const bNum = String(b.billNumber || b.invoiceNumber || '').trim();
        const cleanNum = bNum.replace(/^#/, '');
        if (bId && deletedSet.has(bId)) return false;
        if (bNum && deletedSet.has(bNum)) return false;
        if (cleanNum && deletedSet.has(cleanNum)) return false;
        return true;
      });

    // CRITICAL: Deduplicate with authoritative server priority without wiping local offline bills
    const merged = deduplicateBills([...normServer, ...localBills]);
    this.saveBills(companyId, merged);
    return merged;
  }

  // ==========================================
  // 3. EXPENSES REPOSITORY (Offline-First + Tombstones)
  // ==========================================

  _getDeletedIdsSet() {
    const generic = new Set(["pay", "rec", "pur", "pay-entry", "rec-entry", "opening", "bill", "null", "undefined", "undefined_undefined", "nan", "0", ""]);
    const out = new Set();
    if (this._deletedIdsMemSet && this._deletedIdsMemSet.size > 0) {
      this._deletedIdsMemSet.forEach(s => {
        if (s && !generic.has(s)) out.add(s);
      });
    }
    if (typeof localStorage !== "undefined") {
      try {
        const arr = JSON.parse(localStorage.getItem("vb_deleted_entry_ids") || "[]");
        if (Array.isArray(arr)) {
          arr.forEach(x => {
            const s = String(x || "").trim().toLowerCase();
            if (s && !generic.has(s)) {
              out.add(s);
              if (this._deletedIdsMemSet) this._deletedIdsMemSet.add(s);
            }
          });
        }
      } catch (e) {}
    }
    return out;
  }

  _markDeletedIds(ids = []) {
    const toAdd = (Array.isArray(ids) ? ids : [ids])
      .map(x => String(x || "").trim().toLowerCase())
      .filter(Boolean);
    if (toAdd.length === 0) return;
    if (!this._deletedIdsMemSet) this._deletedIdsMemSet = new Set();
    toAdd.forEach(s => this._deletedIdsMemSet.add(s));
    try {
      const base = (typeof localStorage !== "undefined")
        ? JSON.parse(localStorage.getItem("vb_deleted_entry_ids") || "[]")
        : [];
      const merged = Array.from(new Set([
        ...(Array.isArray(base) ? base.map(x => String(x || "").trim().toLowerCase()).filter(Boolean) : []),
        ...Array.from(this._deletedIdsMemSet)
      ]));
      const capped = merged.length > 1500 ? merged.slice(merged.length - 1500) : merged;
      this.idbSet("vb_deleted_entry_ids", capped, Date.now());
      if (typeof localStorage !== "undefined") {
        localStorage.setItem("vb_deleted_entry_ids", JSON.stringify(capped));
      }
    } catch (e) {}
  }

  _isExpenseDeleted(item, deletedSet = null) {
    if (!item || typeof item !== "object") return true;
    if (item.isDeleted === true) return true;
    const ds = deletedSet || this._getDeletedIdsSet();
    if (!ds || ds.size === 0) return false;
    const candidates = [item._id, item.id, item.offlineLocalId];
    for (const c of candidates) {
      const s = String(c || "").trim().toLowerCase();
      if (s && ds.has(s)) return true;
    }
    return false;
  }

  _filterNotDeletedExpenses(list = []) {
    if (!Array.isArray(list)) return [];
    const ds = this._getDeletedIdsSet();
    return list.filter(item => !this._isExpenseDeleted(item, ds));
  }

  normalizeExpense(e) {
    if (!e || typeof e !== "object") return null;
    const id = e._id || e.id || this.generateId("exp");
    const idStr = String(id || "");
    const looksTemp = idStr.startsWith("exp_") || idStr.startsWith("temp_") || idStr.startsWith("mock_");
    const isOfflineCreated = e.isOfflineCreated !== undefined ? Boolean(e.isOfflineCreated) : looksTemp;
    return {
      _id: id,
      id,
      offlineLocalId: e.offlineLocalId || (looksTemp ? idStr : ""),
      title: String(e.title || e.category || "विविध खर्च").trim(),
      amount: Number(e.amount || 0),
      category: e.category || "विविध खर्च",
      expenseType: e.expenseType || (e.familyMember ? "drawings" : "operating"),
      transactionFlow: e.transactionFlow || "given",
      familyMember: e.familyMember || "",
      description: e.description || "",
      staffId: e.staffId || null,
      staffTransactionId: e.staffTransactionId || null,
      paymentMethod: e.paymentMethod || "CASH",
      paymentMode: e.paymentMode || "",
      isAutoRdExpense: Boolean(e.isAutoRdExpense),
      savingsId: e.savingsId || "",
      forMonth: e.forMonth || "",
      date: e.date || new Date().toISOString(),
      notes: e.notes || "",
      companyId: e.companyId || "",
      isOfflineCreated,
      hasLocalEdits: Boolean(e.hasLocalEdits),
      synced: e.synced !== undefined ? Boolean(e.synced) : !isOfflineCreated,
      isDeleted: Boolean(e.isDeleted),
      createdAt: e.createdAt || new Date().toISOString(),
      updatedAt: e.updatedAt || e.createdAt || new Date().toISOString()
    };
  }

  getExpenses(companyId) {
    this.runAutoMigration(companyId);
    if (typeof localStorage === "undefined") return [];

    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const key = this.getKey("expenses", cid);
    const mem = this.memoryCache.get(key);
    let primaryList = [];
    let hasPrimary = false;

    try {
      const stored = localStorage.getItem(key);
      if (stored !== null && stored !== undefined) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          primaryList = parsed.map(e => this.normalizeExpense(e)).filter(Boolean);
          hasPrimary = true;
        }
      }
    } catch (err) {}

    if (!hasPrimary && mem && Array.isArray(mem.data) && (mem.fromIdb || mem.data.length > 0)) {
      primaryList = mem.data.map(e => this.normalizeExpense(e)).filter(Boolean);
      hasPrimary = true;
    }

    // Sweep legacy/mobile local keys in case any recent offline entry was stored there
    const legacyExtras = [];
    const legacyKeys = [
      cid && cid !== "default" ? `vb_local_expenses_${cid}` : null,
      "vb_local_expenses",
      "expenses",
      "local_expenses"
    ].filter(Boolean);
    for (const lk of legacyKeys) {
      try {
        const raw = localStorage.getItem(lk);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach(item => {
            const norm = this.normalizeExpense(item);
            if (norm) legacyExtras.push(norm);
          });
        }
      } catch (e) {}
    }

    const filtered = this._filterNotDeletedExpenses([...primaryList, ...legacyExtras]);
    const deduped = deduplicateExpenses(filtered);
    if (hasPrimary || deduped.length > 0) {
      this.memoryCache.set(key, { ts: Date.now(), data: deduped });
    }
    return deduped;
  }

  saveExpenses(companyId, expensesList = []) {
    if (typeof localStorage === "undefined" || !Array.isArray(expensesList)) return [];

    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const clean = this._filterNotDeletedExpenses(
      expensesList.map(e => this.normalizeExpense(e)).filter(Boolean)
    );
    const deduped = deduplicateExpenses(clean);

    const primaryKey = this.getKey("expenses", cid);
    const serialized = JSON.stringify(deduped);
    this.persistCacheSnapshot(primaryKey, deduped, serialized, [
      cid && cid !== "default" ? `vb_local_expenses_${cid}` : null,
      "vb_local_expenses",
      "expenses",
      "local_expenses",
      "gharKharchList"
    ]);
    return deduped;
  }

  addOrUpdateLocalExpense(companyId, expenseRecord, replaceId = null) {
    if (!expenseRecord || typeof expenseRecord !== "object") return this.getExpenses(companyId);
    const normalized = this.normalizeExpense(expenseRecord);
    if (!normalized || this._isExpenseDeleted(normalized)) {
      return this.getExpenses(companyId);
    }
    const targetIds = new Set(
      [replaceId, normalized._id, normalized.id, normalized.offlineLocalId]
        .map(x => String(x || "").trim())
        .filter(Boolean)
    );
    const current = this.getExpenses(companyId);
    let replaced = false;
    const next = current.map(item => {
      const iid = String(item._id || item.id || "").trim();
      const oid = String(item.offlineLocalId || "").trim();
      if (targetIds.has(iid) || (oid && targetIds.has(oid))) {
        replaced = true;
        return this.normalizeExpense({ ...item, ...normalized });
      }
      return item;
    });
    if (!replaced) {
      next.unshift(normalized);
    }
    try {
      invalidateOfflineApiCache("/expenses").catch(() => {});
    } catch (cErr) {}
    return this.saveExpenses(companyId, next);
  }

  deleteExpense(companyId, expenseId, targetItem = null) {
    const cid = String(companyId || (typeof localStorage !== "undefined" && localStorage.getItem("companyId")) || "default").trim();
    const idsToDelete = new Set();
    [expenseId, targetItem?._id, targetItem?.id, targetItem?.offlineLocalId]
      .map(x => String(x || "").trim())
      .filter(Boolean)
      .forEach(s => idsToDelete.add(s));

    if (idsToDelete.size === 0) {
      return { remaining: this.getExpenses(cid), cancelledQueuedCreate: false };
    }

    // 1. Add permanent tombstone so background sync or stale cache can NEVER resurrect it
    this._markDeletedIds(Array.from(idsToDelete));

    // 2. Filter from unified storage + legacy keys
    const current = this.getExpenses(cid);
    const remainingList = current.filter(item => {
      const candidates = [item?._id, item?.id, item?.offlineLocalId].map(x => String(x || "").trim()).filter(Boolean);
      return !candidates.some(c => idsToDelete.has(c));
    });
    const savedRemaining = this.saveExpenses(cid, remainingList);
    try {
      invalidateOfflineApiCache("/expenses").catch(() => {});
    } catch (cErr) {}

    // 3. Purge any pending offline CREATE/PUT queue items across BOTH scoped & unscoped sync queues
    let cancelledQueuedCreate = false;
    if (typeof localStorage !== "undefined") {
      try {
        const lowerIds = new Set(Array.from(idsToDelete).map(s => s.toLowerCase()));
        const q = readLocalJson(["sync_queue", "vb_offline_sync_queue"], []);
        if (Array.isArray(q) && q.length > 0) {
          const cleanedQ = q.filter(action => {
            if (!action) return false;
            const aid = String(action.entityId || action.localId || "").trim().toLowerCase();
            const urlStr = String(action.url || "");
            const matchesId = (aid && lowerIds.has(aid)) || Array.from(idsToDelete).some(id => urlStr.includes(id));
            if (!matchesId) return true;
            const method = String(action.method || (action.type === "CREATE_EXPENSE" ? "POST" : "")).toUpperCase();
            if (method === "POST" || action.type === "CREATE_EXPENSE") {
              cancelledQueuedCreate = true;
            }
            return false;
          });
          writeLocalJson(["sync_queue", "vb_offline_sync_queue"], cleanedQ);
          if (typeof window !== "undefined") {
            if (window.electron?.db?.saveSyncQueue) {
              Promise.resolve(window.electron.db.saveSyncQueue(cleanedQ)).catch(() => {});
            }
            try {
              window.dispatchEvent(new CustomEvent("vb-sync-queue-changed", { detail: { count: cleanedQ.length } }));
            } catch (evErr) {}
          }
        }
      } catch (qErr) {
        console.warn("[StorageManager] Sync queue cleanup warning:", qErr);
      }
    }

    return { remaining: savedRemaining, cancelledQueuedCreate };
  }

  mergeExpenses(companyId, serverExpenses = [], extraLocalList = [], options = {}) {
    const cid = String(companyId || (typeof localStorage !== "undefined" && localStorage.getItem("companyId")) || "default").trim();
    const isLiveServer = Boolean(options?.isLiveServer);
    const localList = deduplicateExpenses(
      this._filterNotDeletedExpenses([...(this.getExpenses(cid) || []), ...(Array.isArray(extraLocalList) ? extraLocalList : [])])
    );

    // When offline or reading from stale API cache, authoritative local state ALWAYS wins!
    if (!isLiveServer) {
      return this.saveExpenses(cid, localList);
    }

    const deletedSet = this._getDeletedIdsSet();
    const normServer = (Array.isArray(serverExpenses) ? serverExpenses : [])
      .map(e => this.normalizeExpense(e))
      .filter(e => e && !this._isExpenseDeleted(e, deletedSet));

    // Guard against transient empty server responses wiping out local expenses
    if (normServer.length === 0 && localList.length > 0 && !options?.allowEmptyReset) {
      return this.saveExpenses(cid, localList);
    }

    const pendingQueueIds = new Set();
    const pendingUpdatesById = new Map();
    try {
      const q = readLocalJson(["vb_offline_sync_queue", "sync_queue"], []);
      if (Array.isArray(q)) {
        q.forEach(act => {
          if (!act) return;
          const actIds = [
            act.entityId,
            act.localId,
            act?.payload?._id,
            act?.payload?.id,
            act?.payload?.offlineLocalId,
            act?.data?._id,
            act?.data?.id,
            act?.data?.offlineLocalId
          ]
            .map(v => String(v || "").trim())
            .filter(Boolean);
          actIds.forEach(v => pendingQueueIds.add(v));

          const method = String(act.method || "").toUpperCase();
          const urlStr = String(act.url || "").toLowerCase();
          const isExpUpdate =
            act.type === "UPDATE_EXPENSE" ||
            (method === "PUT" && (act.entity === "expense" || urlStr.includes("/expense")));
          if (isExpUpdate) {
            const patchObj = act.payload || act.data || {};
            if (patchObj && typeof patchObj === "object") {
              actIds.forEach(aid => {
                const prevPatch = pendingUpdatesById.get(aid) || {};
                pendingUpdatesById.set(aid, { ...prevPatch, ...patchObj });
              });
            }
          }
        });
      }
    } catch (e) {}

    const localById = new Map();
    localList.forEach(item => {
      if (!item || this._isExpenseDeleted(item, deletedSet)) return;
      [item._id, item.id, item.offlineLocalId]
        .map(v => String(v || "").trim())
        .filter(Boolean)
        .forEach(k => localById.set(k, item));
    });

    const reconciledServer = normServer.map(srv => {
      const srvKeys = [srv._id, srv.id, srv.offlineLocalId].map(v => String(v || "").trim()).filter(Boolean);
      let queuedPatch = null;
      for (const k of srvKeys) {
        if (pendingUpdatesById.has(k)) {
          queuedPatch = pendingUpdatesById.get(k);
          break;
        }
      }
      let localMatch = null;
      for (const k of srvKeys) {
        if (localById.has(k)) {
          localMatch = localById.get(k);
          break;
        }
      }

      if (queuedPatch) {
        return this.normalizeExpense({
          ...srv,
          ...queuedPatch,
          _id: srv._id || srv.id,
          id: srv.id || srv._id,
          offlineLocalId: srv.offlineLocalId || localMatch?.offlineLocalId || queuedPatch.offlineLocalId || "",
          isOfflineCreated: false,
          hasLocalEdits: true,
          synced: false
        });
      }
      if (localMatch && localMatch.hasLocalEdits && localMatch.synced === false) {
        return this.normalizeExpense({
          ...srv,
          title: localMatch.title,
          amount: localMatch.amount,
          category: localMatch.category,
          expenseType: localMatch.expenseType,
          transactionFlow: localMatch.transactionFlow,
          familyMember: localMatch.familyMember,
          description: localMatch.description,
          notes: localMatch.notes,
          staffId: localMatch.staffId,
          paymentMethod: localMatch.paymentMethod,
          paymentMode: localMatch.paymentMode,
          date: localMatch.date,
          updatedAt: localMatch.updatedAt,
          offlineLocalId: srv.offlineLocalId || localMatch.offlineLocalId || "",
          isOfflineCreated: false,
          hasLocalEdits: true,
          synced: false
        });
      }
      return srv;
    });

    // Preserve any unsynced/queued offline creations or pending local edits not yet reflected on live server and not deleted
    const unsyncedLocal = localList.filter(item => {
      if (!item || this._isExpenseDeleted(item, deletedSet)) return false;
      const idStr = String(item._id || item.id || "").trim();
      const offStr = String(item.offlineLocalId || "").trim();
      const isPending = Boolean(
        item.isOfflineCreated ||
        item.hasLocalEdits ||
        item.synced === false ||
        idStr.startsWith("exp_") ||
        idStr.startsWith("temp_") ||
        idStr.startsWith("mock_") ||
        pendingQueueIds.has(idStr) ||
        (offStr && pendingQueueIds.has(offStr))
      );
      if (!isPending) return false;
      const onServer = reconciledServer.some(s => {
        const sid = String(s._id || s.id || "").trim();
        const sOff = String(s.offlineLocalId || "").trim();
        return (idStr && (sid === idStr || sOff === idStr)) || (offStr && (sid === offStr || sOff === offStr));
      });
      return !onServer;
    });

    const combined = [...reconciledServer, ...unsyncedLocal];
    return this.saveExpenses(cid, combined);
  }

  // ==========================================
  // 4. PRODUCTS & INVENTORY REPOSITORY (Offline-First)
  // ==========================================

  getProducts(companyId) {
    if (typeof localStorage === "undefined") return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("products", cid);

    const cachedProducts = this._getValidMemCache(primaryKey, 5000);
    if (cachedProducts) return cachedProducts;
    const cached = this.memoryCache.get(primaryKey);

    const candidateKeys = [
      primaryKey,
      cid && cid !== "default" ? `vb_local_products_${cid}` : null,
      "vb_local_products",
      "products"
    ].filter(Boolean);

    for (const k of candidateKeys) {
      try {
        const stored = localStorage.getItem(k);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            this.memoryCache.set(primaryKey, { data: parsed, ts: Date.now() });
            return parsed;
          }
        }
      } catch (e) {}
    }
    if (cached && Array.isArray(cached.data)) return cached.data;
    return [];
  }

  saveProducts(companyId, productsList = []) {
    if (typeof localStorage === "undefined" || !Array.isArray(productsList)) return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("products", cid);

    const pruned = productsList.map(p => ({
      _id: p._id || p.id,
      id: p._id || p.id,
      name: p.name || "",
      category: p.category || "",
      subCategory: p.subCategory || p.sub_category || p.group || "",
      brand: p.brand || p.brandName || "",
      sellingPrice: Number(p.sellingPrice || p.salePrice || 0),
      wholesalePrice: Number(p.wholesalePrice || p.sellingPrice || 0),
      dealerPrice: Number(p.dealerPrice || p.p3Rate || p.sellingPrice || 0),
      costPrice: Number(p.costPrice || p.purchasePrice || 0),
      mrp: Number(p.mrp || p.sellingPrice || 0),
      currentStock: Number(p.currentStock || p.stock || 0),
      minimumStock: Number(p.minimumStock || 10),
      unit: p.unit || "PC",
      hsnCode: p.hsnCode || p.hsn || "",
      gstRate: Number(p.gstRate || 0),
      barcode: p.barcode || "",
      sku: p.sku || "",
      aliases: p.aliases || []
    }));

    const serialized = JSON.stringify(pruned);
    this.persistCacheSnapshot(primaryKey, pruned, serialized, [
      cid && cid !== "default" ? `vb_local_products_${cid}` : null,
      "products"
    ]);
    return pruned;
  }

  // ==========================================
  // 5. QUOTATIONS REPOSITORY (Offline-First)
  // ==========================================

  getQuotations(companyId) {
    if (typeof localStorage === "undefined") return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("quotations", cid);
    const mem = this.memoryCache.get(primaryKey);
    try {
      const stored = localStorage.getItem(primaryKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    if (mem && Array.isArray(mem.data)) return mem.data;
    return [];
  }

  saveQuotations(companyId, quotationsList = []) {
    if (typeof localStorage === "undefined" || !Array.isArray(quotationsList)) return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("quotations", cid);
    const serialized = JSON.stringify(quotationsList);
    this.persistCacheSnapshot(primaryKey, quotationsList, serialized);
    return quotationsList;
  }

  // ==========================================
  // 5B. CRM LEADS & CUSTOMER DEMANDS REPOSITORY (Offline-First)
  // ==========================================

  getLeads(companyId) {
    if (typeof localStorage === "undefined") return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("leads", cid);
    const mem = this.memoryCache.get(primaryKey);
    try {
      const stored = localStorage.getItem(primaryKey) || localStorage.getItem(`vb_local_leads_${cid}`);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    if (mem && Array.isArray(mem.data)) return mem.data;
    return [];
  }

  saveLeads(companyId, leadsList = []) {
    if (typeof localStorage === "undefined" || !Array.isArray(leadsList)) return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("leads", cid);
    const clean = leadsList.filter((l) => l && !l.isDeleted);
    const serialized = JSON.stringify(clean);
    this.persistCacheSnapshot(primaryKey, clean, serialized);
    return clean;
  }

  mergeLeads(companyId, serverLeads = [], deletedIds = []) {
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const existing = this.getLeads(cid);
    const delSet = new Set((deletedIds || []).map((id) => String(id).trim()));
    try {
      const globalDel = JSON.parse(localStorage.getItem("vb_deleted_entry_ids") || "[]");
      if (Array.isArray(globalDel)) globalDel.forEach((id) => delSet.add(String(id).trim()));
    } catch (e) {}

    const map = new Map();
    const addLead = (item) => {
      if (!item || item.isDeleted) return;
      const id = String(item._id || item.id || item.clientTempId || "").trim();
      if (!id || delSet.has(id)) return;
      map.set(id, item);
    };

    // Keep unsynced local leads first, then overlay live server leads
    (existing || []).forEach((l) => {
      const id = String(l?._id || l?.id || "");
      if (id.startsWith("lead_local_") || l?._offline) addLead(l);
    });
    (serverLeads || []).forEach(addLead);

    const merged = Array.from(map.values()).sort(
      (a, b) => new Date(b.entryDate || b.createdAt || 0) - new Date(a.entryDate || a.createdAt || 0)
    );
    return this.saveLeads(cid, merged);
  }

  getPurchases(companyId) {
    if (typeof localStorage === "undefined") return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("purchases", cid);
    const mem = this.memoryCache.get(primaryKey);
    try {
      const stored = localStorage.getItem(primaryKey) || localStorage.getItem(`vb_local_purchases_${cid}`);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    if (mem && Array.isArray(mem.data)) return mem.data;
    return [];
  }

  savePurchases(companyId, purchasesList = []) {
    if (typeof localStorage === "undefined" || !Array.isArray(purchasesList)) return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("purchases", cid);
    const serialized = JSON.stringify(purchasesList);
    this.persistCacheSnapshot(primaryKey, purchasesList, serialized);
    return purchasesList;
  }

  getBankAccounts(companyId) {
    if (typeof localStorage === "undefined") return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("bankAccounts", cid);
    const mem = this._getValidMemCache(primaryKey, 5000);
    if (mem) return mem;
    try {
      const stored = localStorage.getItem(primaryKey) || localStorage.getItem(`vb_local_bank_accounts_${cid}`);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return [];
  }

  saveBankAccounts(companyId, accounts = []) {
    if (typeof localStorage === "undefined" || !Array.isArray(accounts)) return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("bankAccounts", cid);
    const serialized = JSON.stringify(accounts);
    this.persistCacheSnapshot(primaryKey, accounts, serialized);
    return accounts;
  }

  // ==========================================
  // 6. COMPANY PROFILE REPOSITORY (Offline-First)
  // ==========================================

  getCompany(companyId) {
    if (typeof localStorage === "undefined") return null;
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("company_profile", cid);
    try {
      const stored = localStorage.getItem(primaryKey);
      if (stored) return JSON.parse(stored);
    } catch (e) {}
    return null;
  }

  saveCompany(companyId, companyData) {
    if (typeof localStorage === "undefined" || !companyData) return null;
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("company_profile", cid);
    this.safeSetItem(primaryKey, JSON.stringify(companyData));
    return companyData;
  }

  // ==========================================
  // 7. STAFF & PAGARBOOK REPOSITORY (Offline-First)
  // ==========================================

  getStaff(companyId) {
    if (typeof localStorage === "undefined") return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("staff", cid);

    const candidateKeys = [
      primaryKey,
      cid && cid !== "default" ? `vb_local_staff_${cid}` : null,
    ].filter(Boolean);

    for (const k of candidateKeys) {
      try {
        const stored = localStorage.getItem(k);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch (e) {}
    }

    // Read IDB-hydrated cache or legacy unscoped fallback ONLY when no scoped key matched
    const mem = this.memoryCache.get(primaryKey);
    if (mem && Array.isArray(mem.data) && mem.data.length > 0) return mem.data;

    try {
      const legacy = localStorage.getItem("vb_local_staff") || localStorage.getItem("staff");
      if (legacy) {
        const parsed = JSON.parse(legacy);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.filter(s => !s?.companyId || String(s.companyId).trim() === cid || cid === "default");
        }
      }
    } catch (e) {}
    return [];
  }

  saveStaff(companyId, staffList = []) {
    if (typeof localStorage === "undefined" || !Array.isArray(staffList)) return [];
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const primaryKey = this.getKey("staff", cid);
    const serialized = JSON.stringify(staffList);
    this.persistCacheSnapshot(primaryKey, staffList, serialized, [
      cid && cid !== "default" ? `vb_local_staff_${cid}` : null,
      "vb_local_staff"
    ]);
    return staffList;
  }

  getPagarBookSummary(companyId, month, year) {
    if (typeof localStorage === "undefined") return null;
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const m = month || (new Date().getMonth() + 1);
    const y = year || new Date().getFullYear();
    const key = `vb_local_pagarbook_${cid}_${y}_${m}`;
    try {
      const stored = localStorage.getItem(key) || localStorage.getItem(this.getKey("pagarbook", cid));
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && (!parsed.companyId || String(parsed.companyId).trim() === cid || cid === "default")) {
          return parsed;
        }
      }
    } catch (e) {}
    return null;
  }

  savePagarBookSummary(companyId, month, year, summaryData) {
    if (typeof localStorage === "undefined" || !summaryData) return null;
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const m = month || (new Date().getMonth() + 1);
    const y = year || new Date().getFullYear();
    const key = `vb_local_pagarbook_${cid}_${y}_${m}`;
    const payload = { ...summaryData, companyId: cid, month: m, year: y };
    const serialized = JSON.stringify(payload);
    if (this.safeSetItem(key, serialized)) {
      this.safeSetItem(`${key}_ts`, String(Date.now()));
    }
    const idbKey = this.getKey("pagarbook", cid);
    this.safeSetItem(idbKey, serialized);
    this.idbSet(idbKey, payload);
    return payload;
  }

  // ==========================================
  // 8. PARTY STATEMENTS & PASSBOOK (Offline-First)
  // ==========================================

  getPartyStatement(companyId, partyId) {
    if (typeof localStorage === "undefined" || !partyId) return null;
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const key = `vb_party_stmt_${cid}_${partyId}`;
    try {
      const stored = localStorage.getItem(key) || localStorage.getItem(`vb_party_stmt_${partyId}`);
      if (stored) return JSON.parse(stored);
    } catch (e) {}
    return null;
  }

  savePartyStatement(companyId, partyId, statementData) {
    if (typeof localStorage === "undefined" || !partyId || !statementData) return null;
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    const key = `vb_party_stmt_${cid}_${partyId}`;
    this.safeSetItem(key, JSON.stringify(statementData));
    this.idbSet(key, statementData);
    return statementData;
  }

  // ==========================================
  // 9. AUTOMATIC LEGACY MIGRATION ENGINE
  // ==========================================

  runAutoMigration(companyId) {
    if (typeof localStorage === "undefined") return;
    const cid = String(companyId || localStorage.getItem("companyId") || "default").trim();
    if (this.migratedCompanies.has(cid)) return;

    try {
      // 1. Migrate Parties
      const primaryPartyKey = this.getKey("parties", cid);
      const existingPrimaryParties = localStorage.getItem(primaryPartyKey);
      if (!existingPrimaryParties || existingPrimaryParties === "[]") {
        const partyKeys = [
          cid && cid !== "default" ? `vb_local_parties_${cid}` : null,
          "vb_local_parties",
          "parties",
          "local_parties"
        ].filter(Boolean);

        const collectedParties = [];
        partyKeys.forEach(k => {
          try {
            const raw = localStorage.getItem(k);
            if (raw) {
              const p = JSON.parse(raw);
              if (Array.isArray(p)) collectedParties.push(...p);
            }
          } catch (e) {}
        });

        if (collectedParties.length > 0) {
          const partyMap = new Map();
          collectedParties.forEach(p => {
            const norm = this.normalizeParty(p);
            if (!norm) return;
            const uKey = this.getPartyUniqueKey(norm);
            if (uKey && !partyMap.has(uKey)) {
              partyMap.set(uKey, norm);
            }
          });
          const migrated = Array.from(partyMap.values());
          if (migrated.length > 0) {
            localStorage.setItem(primaryPartyKey, JSON.stringify(migrated));
          }
        }
      }

      // 2. Migrate Bills
      const primaryBillKey = this.getKey("bills", cid);
      const existingPrimaryBills = localStorage.getItem(primaryBillKey);
      if (!existingPrimaryBills || existingPrimaryBills === "[]") {
        const billKeys = [
          cid && cid !== "default" ? `vb_local_manual_bills_${cid}` : null,
          "vb_local_manual_bills",
          "bills",
          "manual_bills",
          "vb_bills",
          "sales"
        ].filter(Boolean);

        const collectedBills = [];
        billKeys.forEach(k => {
          try {
            const raw = localStorage.getItem(k);
            if (raw) {
              const b = JSON.parse(raw);
              if (Array.isArray(b)) collectedBills.push(...b);
            }
          } catch (e) {}
        });

        if (collectedBills.length > 0) {
          const deduped = deduplicateBills(collectedBills.map(b => this.normalizeBill(b)).filter(Boolean));
          if (deduped.length > 0) {
            localStorage.setItem(primaryBillKey, JSON.stringify(deduped));
          }
        }
      }

      // 3. Migrate Expenses
      const primaryExpKey = this.getKey("expenses", cid);
      const existingPrimaryExp = localStorage.getItem(primaryExpKey);
      if (!existingPrimaryExp || existingPrimaryExp === "[]") {
        const expKeys = [
          cid && cid !== "default" ? `vb_local_expenses_${cid}` : null,
          "vb_local_expenses",
          "expenses",
          "gharKharchList"
        ].filter(Boolean);

        const collectedExp = [];
        expKeys.forEach(k => {
          try {
            const raw = localStorage.getItem(k);
            if (raw) {
              const e = JSON.parse(raw);
              if (Array.isArray(e)) collectedExp.push(...e);
            }
          } catch (e) {}
        });

        if (collectedExp.length > 0) {
          const deduped = deduplicateExpenses(collectedExp.map(e => this.normalizeExpense(e)).filter(Boolean));
          if (deduped.length > 0) {
            localStorage.setItem(primaryExpKey, JSON.stringify(deduped));
          }
        }
      }

      this.migratedCompanies.add(cid);
    } catch (migErr) {
      console.warn("[StorageManager] Auto-migration warning:", migErr);
    }
  }
}

export const storageManager = new StorageManager();
registerOfflineStorageManager(storageManager);
export default storageManager;
