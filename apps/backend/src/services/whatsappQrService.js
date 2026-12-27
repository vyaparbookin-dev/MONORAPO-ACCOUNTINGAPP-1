import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers, fetchLatestWaWebVersion, fetchLatestBaileysVersion } from "@whiskeysockets/baileys";

// Rate-limit noisy internal libsignal Bad MAC / closed-session stack dumps without hiding app errors
if (typeof globalThis !== "undefined" && !globalThis.__vbSignalLogPatched) {
  globalThis.__vbSignalLogPatched = true;
  let lastBadMacWarnAt = 0;
  const origErr = console.error.bind(console);
  console.error = (...args) => {
    const first = args[0] ? String(args[0]) : "";
    if (first.includes("Session error:Error: Bad MAC") || first.includes("Bad MAC")) {
      const now = Date.now();
      if (now - lastBadMacWarnAt < 60000) return;
      lastBadMacWarnAt = now;
      return origErr("⚠️ [WhatsApp Signal] Stale peer session Bad MAC (throttled to 1/min)");
    }
    return origErr(...args);
  };
}

let cachedWaWebVersion = null;
let cachedWaWebVersionAt = 0;

async function getLatestWaVersionSafe() {
  const now = Date.now();
  if (cachedWaWebVersion && now - cachedWaWebVersionAt < 2 * 60 * 60 * 1000) {
    return cachedWaWebVersion;
  }
  try {
    const res = await fetchLatestWaWebVersion({});
    if (res?.isLatest && res?.version && Array.isArray(res.version)) {
      cachedWaWebVersion = res.version;
      cachedWaWebVersionAt = now;
      console.log(`🌐 [WhatsApp Engine] Resolved live WA Web version: ${cachedWaWebVersion.join(".")}`);
      return cachedWaWebVersion;
    }
  } catch (err) {
    console.warn("[WhatsApp Engine] fetchLatestWaWebVersion fallback notice:", err.message);
  }
  try {
    const res2 = await fetchLatestBaileysVersion({});
    if (res2?.isLatest && res2?.version && Array.isArray(res2.version)) {
      cachedWaWebVersion = res2.version;
      cachedWaWebVersionAt = now;
      console.log(`🌐 [WhatsApp Engine] Resolved Baileys live version: ${cachedWaWebVersion.join(".")}`);
      return cachedWaWebVersion;
    }
  } catch (err2) {}
  // Never cache unverified/stale fallback versions; let Baileys use default or fresh check next call
  return undefined;
}
import WhatsAppSessionAuth from "../model/whatsappSessionAuth.js";
import WhatsAppMessageLog from "../model/whatsappMessageLog.js";
import pino from "pino";
import qrcode from "qrcode";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AUTH_BASE_DIR = path.resolve(__dirname, "../../data/wa_auth");

if (!fs.existsSync(AUTH_BASE_DIR)) {
  try {
    fs.mkdirSync(AUTH_BASE_DIR, { recursive: true });
  } catch (e) {}
}

/**
 * Supported Multi-WhatsApp Channels:
 * 1. 'billing': Primary invoices, receipts, counter bills
 * 2. 'recovery': Payment reminders, ledger statements, due recovery
 * 3. 'marketing': Promotional offers, festival discounts, coupons
 */
export const WA_CHANNELS = ['billing', 'recovery', 'marketing'];

export function normalizeChannel(channel) {
  if (!channel || typeof channel !== 'string') return 'billing';
  const c = channel.trim().toLowerCase();
  if (WA_CHANNELS.includes(c)) return c;
  return 'billing';
}

// Active WhatsApp Sessions per company and channel: Map<"${companyId}__${channel}", sessionObj>
const sessions = new Map();
// Concurrency & debounced cloud-sync guards so 6000+ ephemeral Baileys files never flood MongoDB or spawn duplicate sockets
const initInFlight = new Map();
const hydrateInFlight = new Map();
const syncTimers = new Map();
const syncInFlight = new Map();
const syncedFileSignatures = new Map();

function isValidPairedCreds(parsed) {
  return Boolean(parsed && (parsed.registered || (parsed.me?.id && parsed.account)));
}


/**
 * ☁️ MongoDB Cloud Persistence Helpers for WhatsApp Auth Sessions
 * Ensures credentials survive Render / Cloud container restarts, redeployments & sleep!
 */
export async function hydrateAuthDirFromDb(companyId, channel, authDir, forceFromDb = false) {
  const coKey = getCompanyKey(companyId);
  const normChan = normalizeChannel(channel);
  const sessKey = `${coKey}__${normChan}`;

  if (hydrateInFlight.has(sessKey)) {
    return hydrateInFlight.get(sessKey);
  }

  const job = (async () => {
    try {
      const credsPath = path.join(authDir, "creds.json");

      // Fast path: If disk already holds valid session files and forceFromDb isn't set, skip re-writing 1000s of files
      if (!forceFromDb && fs.existsSync(credsPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(credsPath, "utf-8"));
          if (parsed && (parsed.registered || parsed.me?.id || parsed.account)) {
            return true;
          }
        } catch (e) {}
      }

      const records = await WhatsAppSessionAuth.find({ companyId: coKey, channel: normChan }).lean();
      if (records && records.length > 0) {
        if (!fs.existsSync(authDir)) {
          fs.mkdirSync(authDir, { recursive: true });
        }
        const sigMap = new Map();
        for (const rec of records) {
          const filePath = path.join(authDir, rec.fileName);
          try {
            const buf = Buffer.from(rec.data, 'base64');
            fs.writeFileSync(filePath, buf);
          } catch (e) {
            fs.writeFileSync(filePath, rec.data, 'utf-8');
          }
          try {
            const st = fs.statSync(filePath);
            sigMap.set(rec.fileName, `${st.size}:${Math.floor(st.mtimeMs)}`);
          } catch (e) {}
        }
        syncedFileSignatures.set(sessKey, sigMap);
        console.log(`💾 [WhatsApp Cloud Sync] Hydrated ${records.length} auth files from MongoDB for ${sessKey}`);
        return true;
      }
    } catch (err) {
      console.warn(`[WhatsApp Cloud Sync] Failed to hydrate auth from DB for ${sessKey}:`, err.message);
    } finally {
      hydrateInFlight.delete(sessKey);
    }
    return false;
  })();

  hydrateInFlight.set(sessKey, job);
  return job;
}

async function performSyncAuthDirToDb(companyId, channel, authDir) {
  const coKey = getCompanyKey(companyId);
  const normChan = normalizeChannel(channel);
  const sessKey = `${coKey}__${normChan}`;

  if (syncInFlight.has(sessKey)) {
    return syncInFlight.get(sessKey);
  }

  const job = (async () => {
    try {
      if (!fs.existsSync(authDir)) return;
      const files = fs.readdirSync(authDir);
      let prevSigs = syncedFileSignatures.get(sessKey);
      if (!prevSigs) {
        prevSigs = new Map();
        syncedFileSignatures.set(sessKey, prevSigs);
      }
      const bulkOps = [];
      const pendingSigs = [];
      const now = new Date();

      for (const f of files) {
        const fullP = path.join(authDir, f);
        try {
          const st = fs.statSync(fullP);
          if (!st.isFile()) continue;
          const sig = `${st.size}:${Math.floor(st.mtimeMs)}`;
          // Only upload creds.json or files that are new/modified since last cloud sync
          if (f !== "creds.json" && prevSigs.get(f) === sig) {
            continue;
          }
          const buf = fs.readFileSync(fullP);
          bulkOps.push({
            updateOne: {
              filter: { companyId: coKey, channel: normChan, fileName: f },
              update: { $set: { data: buf.toString('base64'), updatedAt: now } },
              upsert: true
            }
          });
          pendingSigs.push([f, sig]);
        } catch (fileErr) {
          // Ignore transient ENOENT if Baileys rotated/deleted an ephemeral pre-key mid-scan
          if (fileErr?.code !== 'ENOENT') {
            console.warn(`[WhatsApp Cloud Sync] Skipping ${f}:`, fileErr.message);
          }
        }
      }

      if (bulkOps.length === 0) return;

      const CHUNK_SIZE = 250;
      for (let i = 0; i < bulkOps.length; i += CHUNK_SIZE) {
        await WhatsAppSessionAuth.bulkWrite(bulkOps.slice(i, i + CHUNK_SIZE), { ordered: false });
      }
      for (const [f, sig] of pendingSigs) {
        prevSigs.set(f, sig);
      }
      console.log(`☁️ [WhatsApp Cloud Sync] Synced ${bulkOps.length} changed auth files to MongoDB for ${sessKey} (total disk: ${files.length})`);
    } catch (err) {
      console.warn(`[WhatsApp Cloud Sync] Failed to sync auth to DB for ${sessKey}:`, err.message);
    } finally {
      syncInFlight.delete(sessKey);
    }
  })();

  syncInFlight.set(sessKey, job);
  return job;
}

export async function syncAuthDirToDb(companyId, channel, authDir, immediate = false) {
  const coKey = getCompanyKey(companyId);
  const normChan = normalizeChannel(channel);
  const sessKey = `${coKey}__${normChan}`;

  if (immediate) {
    if (syncTimers.has(sessKey)) {
      clearTimeout(syncTimers.get(sessKey));
      syncTimers.delete(sessKey);
    }
    return performSyncAuthDirToDb(companyId, normChan, authDir);
  }

  if (syncTimers.has(sessKey)) {
    clearTimeout(syncTimers.get(sessKey));
  }
  const timer = setTimeout(() => {
    syncTimers.delete(sessKey);
    performSyncAuthDirToDb(companyId, normChan, authDir).catch(() => {});
  }, 1800);
  syncTimers.set(sessKey, timer);
}

export async function wipeAuthDb(companyId, channel) {
  try {
    const coKey = getCompanyKey(companyId);
    const normChan = normalizeChannel(channel);
    syncedFileSignatures.delete(`${coKey}__${normChan}`);
    await WhatsAppSessionAuth.deleteMany({ companyId: coKey, channel: normChan });
    console.log(`🧹 [WhatsApp Cloud Sync] Deleted DB auth records for ${coKey}__${normChan}`);
  } catch (err) {
    console.warn(`[WhatsApp Cloud Sync] Failed to wipe auth DB for ${companyId}__${channel}:`, err.message);
  }
}

/**
 * 📜 Audit Trail: Record every outgoing WhatsApp message to MongoDB
 */
export async function recordWhatsAppMessageLog({
  companyId,
  channel = 'billing',
  senderPhone = '',
  recipientName = 'ग्राहक',
  recipientPhone = '',
  messageType = 'direct',
  documentId = '',
  documentNumber = '',
  messageText = '',
  status = 'SENT',
  statusReason = '',
  messageId = '',
  sentByUserId = '',
  sentByUserName = 'व्यापारी'
}) {
  try {
    const cleanRecipient = String(recipientPhone || "").replace(/\D/g, "").slice(-10);
    const log = await WhatsAppMessageLog.create({
      companyId: getCompanyKey(companyId),
      channel: normalizeChannel(channel),
      senderPhone: String(senderPhone || "").replace(/\D/g, ""),
      recipientName: recipientName || "ग्राहक",
      recipientPhone: cleanRecipient,
      messageType: messageType || "direct",
      documentId: String(documentId || ""),
      documentNumber: String(documentNumber || ""),
      messageText: messageText || "",
      status: status || "SENT",
      statusReason: statusReason || "",
      messageId: messageId || "",
      sentByUserId: String(sentByUserId || ""),
      sentByUserName: sentByUserName || "व्यापारी",
      sentAt: new Date()
    });
    return log;
  } catch (err) {
    console.warn("[WhatsApp Message Log] Failed to save message audit log:", err.message);
    return null;
  }
}

/**
 * Get or normalize company identifier
 */
function getCompanyKey(companyId) {
  return String(companyId || "default_shop").trim();
}

/**
 * Get composite session key: ${companyId}__${channel}
 */
export function getSessionKey(companyId, channel = 'billing') {
  const coKey = getCompanyKey(companyId);
  const chan = normalizeChannel(channel);
  return `${coKey}__${chan}`;
}

/**
 * Get auth directory for a specific company channel with backwards compatibility migration
 */
export function getAuthDir(companyId, channel = 'billing') {
  const coKey = getCompanyKey(companyId);
  const chan = normalizeChannel(channel);
  const newDir = path.join(AUTH_BASE_DIR, `${coKey}__${chan}`);
  const legacyDir = path.join(AUTH_BASE_DIR, coKey);

  // Backwards compatibility migration for primary billing channel
  if (chan === 'billing') {
    if (!fs.existsSync(newDir) && fs.existsSync(legacyDir)) {
      try {
        fs.renameSync(legacyDir, newDir);
        console.log(`[WhatsApp Engine] Migrated legacy auth dir ${legacyDir} -> ${newDir}`);
      } catch (e) {
        return legacyDir;
      }
    }
  }
  return newDir;
}

/**
 * Format Indian / International mobile numbers for WhatsApp JID
 */
export function formatToWhatsAppJid(phone) {
  if (!phone) return null;
  let cleaned = String(phone).replace(/\D/g, "");
  if (!cleaned) return null;

  // If 10 digits (Standard Indian Mobile), prefix country code 91
  if (cleaned.length === 10) {
    cleaned = "91" + cleaned;
  }
  // If 11 digits starting with 0, replace 0 with 91
  if (cleaned.length === 11 && cleaned.startsWith("0")) {
    cleaned = "91" + cleaned.slice(1);
  }

  return `${cleaned}@s.whatsapp.net`;
}

/**
 * Initialize or get active WhatsApp session for a company & channel
 */
export async function initWhatsAppSession(companyId, channel = 'billing', forceNew = false, isInternalReconnect = false) {
  const normChan = normalizeChannel(channel);
  const sessKey = getSessionKey(companyId, normChan);
  const existing = sessions.get(sessKey);
  const nowMs = Date.now();
  const hasActivePairingLock = Boolean(
    existing &&
    (existing.isPairing || existing.status === "PAIRING") &&
    existing.pairingLockUntil &&
    nowMs < existing.pairingLockUntil
  );

  // If phone JUST scanned QR and 515 handshake is actively running, never let an API forceNew call wipe creds!
  if (forceNew && hasActivePairingLock && !isInternalReconnect) {
    console.log(`🛡️ [WhatsApp Engine][${normChan}] Ignoring stray forceNew during active 515 pairing handshake for ${sessKey}`);
    return {
      channel: normChan,
      status: "PAIRING",
      qrDataUrl: null,
      userPhone: existing.userPhone,
      userName: existing.userName,
      isConnected: false
    };
  }

  // 0. Unified Channel Check: If ANY channel is actively CONNECTED and forceNew is false, reuse it!
  if (!forceNew && !isInternalReconnect) {
    const coKey = getCompanyKey(companyId);
    for (const ch of ['recovery', 'billing', 'marketing']) {
      const altKey = `${coKey}__${ch}`;
      const altSess = sessions.get(altKey);
      if (altSess && altSess.status === "CONNECTED" && altSess.sock) {
        console.log(`♻️ [WhatsApp Engine] Channel '${normChan}' reusing already CONNECTED channel '${ch}' (${altSess.userPhone})`);
        return {
          channel: normChan,
          status: "CONNECTED",
          qrDataUrl: null,
          userPhone: altSess.userPhone,
          userName: altSess.userName,
          isConnected: true,
          activeChannel: ch
        };
      }
    }
  }

  // 1. External API callers should reuse existing active session instead of resetting it
  if (existing && !forceNew && !isInternalReconnect) {
    if (existing.status === "CONNECTED" && existing.sock) {
      return {
        channel: normChan,
        status: existing.status,
        qrDataUrl: null,
        userPhone: existing.userPhone,
        userName: existing.userName,
        isConnected: true
      };
    }
    // If phone already scanned QR and handshake / 515 restart is in progress, return PAIRING status without resetting socket
    if (existing.status === "PAIRING" || (existing.isPairing && existing.status === "INITIALIZING")) {
      return {
        channel: normChan,
        status: "PAIRING",
        qrDataUrl: null,
        userPhone: existing.userPhone,
        userName: existing.userName,
        isConnected: false
      };
    }
    // If socket is actively alive and has a fresh QR ready or is initializing, return current state
    if (existing.sock && (existing.status === "QR_READY" || existing.status === "INITIALIZING") && existing.qrDataUrl) {
      console.log(`♻️ [WhatsApp Engine][${normChan}] Keeping existing active QR session alive for ${sessKey}`);
      return {
        channel: normChan,
        status: existing.status,
        qrDataUrl: existing.qrDataUrl,
        userPhone: existing.userPhone,
        userName: existing.userName,
        isConnected: false
      };
    }
  }

  // 1.5 Deduplicate concurrent in-flight session boots for the same channel
  if (!forceNew && initInFlight.has(sessKey)) {
    return initInFlight.get(sessKey);
  }

  const runInit = (async () => {
  const authDir = getAuthDir(companyId, normChan);

  // ☁️ Hydrate from MongoDB cloud store if local folder is empty (e.g. Render redeploy/restart)
  if (!forceNew) {
    await hydrateAuthDirFromDb(companyId, normChan, authDir);
  }

  const credsFile = path.join(authDir, "creds.json");
  let hasRegisteredCreds = false;
  let hasPairingCreds = Boolean(existing?.isPairing);
  if (fs.existsSync(credsFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(credsFile, "utf-8"));
      hasRegisteredCreds = isValidPairedCreds(parsed);
      // During QR-scan -> 515 restart handshake, Baileys saves `me.id` / `account` BEFORE `registered` flips true!
      if (parsed && (parsed.registered || parsed.me?.id || parsed.account || parsed.advSecretKey)) {
        hasPairingCreds = Boolean(parsed.registered || parsed.me?.id || parsed.account || existing?.isPairing);
      }
    } catch (e) {
      hasRegisteredCreds = false;
    }
  }

  // Only preserve QR image if we are NOT already in a post-scan pairing handshake
  const isResumingPair = Boolean(!forceNew && (hasRegisteredCreds || hasPairingCreds || existing?.isPairing));
  const preservedQrDataUrl = isResumingPair ? null : (existing?.qrDataUrl || null);
  const preservedQr = isResumingPair ? null : (existing?.qr || null);

  // 2. Cleanly teardown any existing socket before opening a fresh one
  if (existing) {
    if (existing.reconnectTimer) {
      clearTimeout(existing.reconnectTimer);
      existing.reconnectTimer = null;
    }
    if (existing.sock) {
      try {
        existing.sock.ev.removeAllListeners();
        existing.sock.end(undefined);
      } catch (e) {}
      existing.sock = null;
    }
  }

  // 🛡️ Wipe credentials ONLY when forced OR when local authDir is clearly an orphaned/unpaired attempt
  if (forceNew || (!hasRegisteredCreds && !hasPairingCreds && fs.existsSync(authDir))) {
    if (fs.existsSync(authDir)) {
      try {
        fs.rmSync(authDir, { recursive: true, force: true });
        console.log(`🧹 [WhatsApp Engine][${normChan}] Cleared ${forceNew ? 'forced' : 'unregistered'} credentials in ${sessKey}`);
      } catch (e) {}
    }
    await wipeAuthDb(companyId, normChan);
  }

  if (!fs.existsSync(authDir)) {
    try {
      fs.mkdirSync(authDir, { recursive: true });
    } catch (e) {}
  }

  const sessionObj = {
    channel: normChan,
    sock: null,
    status: isResumingPair ? "PAIRING" : (preservedQrDataUrl ? "QR_READY" : "INITIALIZING"),
    qr: preservedQr,
    qrDataUrl: preservedQrDataUrl,
    userPhone: null,
    userName: null,
    isRegistered: hasRegisteredCreds,
    isPairing: Boolean(!forceNew && (hasPairingCreds || hasActivePairingLock) && !hasRegisteredCreds),
    pairingLockUntil: (!forceNew && existing?.pairingLockUntil) ? existing.pairingLockUntil : 0,
    reconnectTimer: null,
    retryCount: forceNew ? 0 : (existing?.retryCount || 0),
    lastError: null
  };
  sessions.set(sessKey, sessionObj);

  try {
    const [{ state, saveCreds }, waVersion] = await Promise.all([
      useMultiFileAuthState(authDir),
      getLatestWaVersionSafe()
    ]);

    const sock = makeWASocket({
      auth: state,
      ...(waVersion ? { version: waVersion } : {}),
      logger: pino({ level: "silent" }),
      printQRInTerminal: false,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      keepAliveIntervalMs: 25000,
      emitOwnEvents: false,
      browser: Browsers.macOS("Chrome"),
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      markOnlineOnConnect: false
    });

    sessionObj.sock = sock;

    let resolveInitialEvent;
    const initialEventPromise = new Promise((resolve) => {
      resolveInitialEvent = resolve;
    });
    const safeResolveInitial = () => {
      if (resolveInitialEvent) {
        const fn = resolveInitialEvent;
        resolveInitialEvent = null;
        fn();
      }
    };

    sock.ev.on("creds.update", async () => {
      await saveCreds();
      // CRITICAL: Baileys QR pairing leaves `state.creds.registered` as false forever (only sets me.id + account).
      // Never revert a CONNECTED or already-open session back to PAIRING when creds.update fires during sync!
      if (
        !sessionObj.isRegistered &&
        sessionObj.status !== "CONNECTED" &&
        state?.creds?.me?.id &&
        !state?.creds?.registered
      ) {
        sessionObj.isPairing = true;
        sessionObj.status = "PAIRING";
        sessionObj.qr = null;
        sessionObj.qrDataUrl = null;
      }
      if (state?.creds?.registered || state?.creds?.me?.id || state?.creds?.account) {
        syncAuthDirToDb(companyId, normChan, authDir).catch(() => {});
      }
    });

    sock.ev.on("connection.update", async (update) => {
      // 🛡️ Guard: If this socket has been replaced by a newer one, ignore events
      if (sessions.get(sessKey)?.sock !== sock) {
        return;
      }

      const { connection, lastDisconnect, qr } = update;

      if (qr && !sessionObj.isPairing) {
        sessionObj.status = "QR_READY";
        sessionObj.qr = qr;
        sessionObj.retryCount = 0;
        sessionObj.lastError = null;
        try {
          sessionObj.qrDataUrl = await qrcode.toDataURL(qr, {
            margin: 2,
            width: 320,
            color: { dark: normChan === 'recovery' ? "#991B1B" : normChan === 'marketing' ? "#7C2D12" : "#065F46", light: "#FFFFFF" }
          });
        } catch (qrErr) {
          console.warn(`[WhatsApp Engine][${normChan}] QR to DataURL error:`, qrErr.message);
        }
        console.log(`📲 [WhatsApp Engine][${normChan}] Active QR code refreshed for ${sessKey}`);
        safeResolveInitial();
      }

      if (connection === "open") {
        sessionObj.status = "CONNECTED";
        sessionObj.isPairing = false;
        sessionObj.pairingLockUntil = 0;
        sessionObj.qr = null;
        sessionObj.qrDataUrl = null;
        sessionObj.isRegistered = true;
        sessionObj.retryCount = 0;
        sessionObj.lastError = null;
        if (sessionObj.reconnectTimer) {
          clearTimeout(sessionObj.reconnectTimer);
          sessionObj.reconnectTimer = null;
        }

        const rawId = sock.user?.id || "";
        const uPhone = rawId.split(":")[0]?.replace(/\D/g, "") || sock.user?.lid || "Unknown";
        sessionObj.userPhone = uPhone;
        sessionObj.userName = sock.user?.name || "व्यापारी";

        console.log(`✅ [WhatsApp Engine][${normChan}] Connected successfully for ${sessKey}! Phone: ${uPhone}`);
        // Force immediate creds save & cloud backup so session survives restarts
        await saveCreds().catch(() => {});
        syncAuthDirToDb(companyId, normChan, authDir, true).catch(() => {});
        safeResolveInitial();
      }

      if (connection === "close") {
        // 🛡️ Guard: Only handle closure if this is still the active socket
        if (sessions.get(sessKey)?.sock !== sock) {
          return;
        }

        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const errMsg = lastDisconnect?.error?.message || `Connection closed (${statusCode || 'unknown'})`;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        const isRestartRequired = statusCode === DisconnectReason.restartRequired || statusCode === 515;

        console.log(`⚠️ [WhatsApp Engine][${normChan}] Connection closed for ${sessKey}. Code: ${statusCode}, Err: ${errMsg}, LoggedOut: ${isLoggedOut}, RestartRequired: ${isRestartRequired}`);

        // Mark socket as closed
        sessionObj.sock = null;

        if (isLoggedOut) {
          sessionObj.status = "DISCONNECTED";
          sessionObj.isPairing = false;
          sessionObj.qr = null;
          sessionObj.qrDataUrl = null;
          sessionObj.userPhone = null;
          sessionObj.isRegistered = false;
          sessionObj.lastError = "WhatsApp से लॉगआउट हुआ। कृपया नया QR कोड स्कैन करें।";
          try {
            fs.rmSync(authDir, { recursive: true, force: true });
          } catch (e) {}
          wipeAuthDb(companyId, normChan).catch(() => {});
          safeResolveInitial();
        } else if (isRestartRequired) {
          // 🔄 CRITICAL FIX: Baileys emits 515 (restartRequired) right after the phone scans the QR code!
          // Save creds, lock PAIRING for 25s against accidental forceNew calls, and open reconnect socket with isInternalReconnect=true!
          console.log(`🔄 [WhatsApp Engine][${normChan}] Code 515 (restartRequired): Phone scanned QR! Finalizing handshake for ${sessKey}...`);
          sessionObj.isPairing = true;
          sessionObj.status = "PAIRING";
          sessionObj.pairingLockUntil = Date.now() + 25000;
          sessionObj.qr = null;
          sessionObj.qrDataUrl = null;
          try { await saveCreds(); } catch (e) {}
          syncAuthDirToDb(companyId, normChan, authDir, true).catch(() => {});
          if (sessionObj.reconnectTimer) clearTimeout(sessionObj.reconnectTimer);
          sessionObj.reconnectTimer = setTimeout(() => {
            initWhatsAppSession(companyId, normChan, false, true).catch((err) => {
              console.warn(`[WhatsApp Engine][${normChan}] 515 Reconnect notice:`, err.message);
            });
          }, 300);
        } else if (statusCode !== DisconnectReason.connectionReplaced) {
          sessionObj.retryCount = (sessionObj.retryCount || 0) + 1;

          // Clear cached version on 405 so next attempt fetches live WA Web version cleanly
          if (statusCode === 405) {
            cachedWaWebVersion = null;
            cachedWaWebVersionAt = 0;
            if (!sessionObj.isRegistered && !sessionObj.isPairing) {
              try { fs.rmSync(authDir, { recursive: true, force: true }); } catch (e) {}
              wipeAuthDb(companyId, normChan).catch(() => {});
            }
          }

          // Stop infinite reconnect loops on hard protocol rejection (e.g. 405 / 403)
          if (sessionObj.retryCount >= 3 && (statusCode === 405 || statusCode === 403 || (!sessionObj.qrDataUrl && !sessionObj.isRegistered && !sessionObj.isPairing))) {
            sessionObj.status = "FAILED";
            sessionObj.isPairing = false;
            sessionObj.lastError = `WhatsApp सर्वर से QR कनेक्ट नहीं हो पा रहा (${errMsg})। आप नीचे '🔄 नया QR लाएं' दबाएं या सीधे 'WhatsApp में खोलें' से भेजें।`;
            safeResolveInitial();
            return;
          }

          // 🛡️ CRITICAL FIX FOR 408 & TRANSIENT TIMEOUTS:
          // If session is pairing or already registered, DO NOT revert status to QR_READY!
          const hasSaved = sessionObj.isRegistered || sessionObj.isPairing || hasRegisteredCreds || Boolean(state?.creds?.me?.id);
          sessionObj.status = hasSaved ? "PAIRING" : (sessionObj.qrDataUrl ? "QR_READY" : "INITIALIZING");
          if (hasSaved) {
            sessionObj.isPairing = !sessionObj.isRegistered;
            sessionObj.qr = null;
            sessionObj.qrDataUrl = null;
          }

          if (sessionObj.reconnectTimer) clearTimeout(sessionObj.reconnectTimer);
          sessionObj.reconnectTimer = setTimeout(() => {
            initWhatsAppSession(companyId, normChan, false, true).catch((err) => {
              console.warn(`[WhatsApp Engine][${normChan}] Auto-reconnect notice:`, err.message);
            });
          }, 1500);
        }
      }
    });

    // Wait up to 12s for initial QR code / connected status
    await Promise.race([
      initialEventPromise,
      new Promise((resolve) => setTimeout(resolve, 12000))
    ]);

    return {
      channel: normChan,
      status: sessionObj.status,
      qrDataUrl: sessionObj.qrDataUrl,
      userPhone: sessionObj.userPhone,
      userName: sessionObj.userName,
      isConnected: sessionObj.status === "CONNECTED",
      error: sessionObj.lastError || null
    };
  } catch (initErr) {
    console.error(`[WhatsApp Engine][${normChan}] Init error for ${sessKey}:`, initErr.message);
    sessionObj.status = "DISCONNECTED";
    sessionObj.sock = null;
    return {
      channel: normChan,
      status: "DISCONNECTED",
      qrDataUrl: sessionObj.qrDataUrl || null,
      userPhone: null,
      userName: null,
      isConnected: false,
      error: initErr.message
    };
  }
  })();

  if (!forceNew) {
    initInFlight.set(sessKey, runInit);
  }
  try {
    return await runInit;
  } finally {
    if (initInFlight.get(sessKey) === runInit) {
      initInFlight.delete(sessKey);
    }
  }
}

/**
 * Get live WhatsApp connection status for a company across all 3 channels
 */
export function getWhatsAppStatus(companyId, requestedChannel = null) {
  const coKey = getCompanyKey(companyId);

  const getSingleChannelStatus = (ch) => {
    const sKey = `${coKey}__${ch}`;
    const sess = sessions.get(sKey);
    const authDir = getAuthDir(companyId, ch);
    let hasCreds = false;
    try {
      const cf = path.join(authDir, "creds.json");
      if (fs.existsSync(cf)) {
        const parsed = JSON.parse(fs.readFileSync(cf, "utf-8"));
        hasCreds = isValidPairedCreds(parsed);
      }
    } catch (e) {}

    if (!sess) {
      return {
        channel: ch,
        status: hasCreds ? "INITIALIZING" : "DISCONNECTED",
        qrDataUrl: null,
        userPhone: null,
        userName: null,
        isConnected: false,
        hasSavedSession: hasCreds
      };
    }
    return {
      channel: ch,
      status: sess.status,
      qrDataUrl: sess.qrDataUrl,
      userPhone: sess.userPhone,
      userName: sess.userName,
      isConnected: sess.status === "CONNECTED",
      hasSavedSession: hasCreds,
      error: sess.lastError || null
    };
  };

  const billing = getSingleChannelStatus('billing');
  const recoveryRaw = getSingleChannelStatus('recovery');
  const marketingRaw = getSingleChannelStatus('marketing');

  // Unified Multi-Channel Cross-Inheritance:
  // If ANY channel (billing, recovery, marketing) is connected, all channels can reuse it!
  const anyConnected = billing.isConnected || recoveryRaw.isConnected || marketingRaw.isConnected;
  const anySavedSession = billing.hasSavedSession || recoveryRaw.hasSavedSession || marketingRaw.hasSavedSession;
  const anyActive = recoveryRaw.isConnected ? recoveryRaw : (billing.isConnected ? billing : (marketingRaw.isConnected ? marketingRaw : null));
  const fallbackPhone = anyActive ? anyActive.userPhone : null;
  const fallbackName = anyActive ? anyActive.userName : null;

  const recovery = {
    ...recoveryRaw,
    isInherited: !recoveryRaw.isConnected && anyConnected,
    effectivePhone: recoveryRaw.isConnected ? recoveryRaw.userPhone : fallbackPhone,
    effectiveStatus: recoveryRaw.isConnected ? recoveryRaw.status : (anyConnected ? 'INHERITED_ACTIVE' : recoveryRaw.status)
  };

  const billingUnified = {
    ...billing,
    isInherited: !billing.isConnected && anyConnected,
    effectivePhone: billing.isConnected ? billing.userPhone : fallbackPhone,
    effectiveStatus: billing.isConnected ? billing.status : (anyConnected ? 'INHERITED_ACTIVE' : billing.status)
  };

  const marketing = {
    ...marketingRaw,
    isInherited: !marketingRaw.isConnected && anyConnected,
    effectivePhone: marketingRaw.isConnected ? marketingRaw.userPhone : fallbackPhone,
    effectiveStatus: marketingRaw.isConnected ? marketingRaw.status : (anyConnected ? 'INHERITED_ACTIVE' : marketingRaw.status)
  };

  const channels = { billing: billingUnified, recovery, marketing };

  const activeChannel = requestedChannel ? normalizeChannel(requestedChannel) : (anyActive ? anyActive.channel : 'billing');
  const target = channels[activeChannel] || billingUnified;

  // Fallback QR: If requested target has no QR, provide active QR from any active channel
  const effectiveQrDataUrl = target.qrDataUrl || channels.billing?.qrDataUrl || channels.recovery?.qrDataUrl || channels.marketing?.qrDataUrl || null;

  return {
    channel: activeChannel,
    status: (target.isConnected || anyConnected) ? 'CONNECTED' : target.status,
    qrDataUrl: effectiveQrDataUrl,
    userPhone: target.effectivePhone || fallbackPhone || target.userPhone,
    userName: target.userName || fallbackName,
    isConnected: Boolean(target.isConnected || anyConnected),
    effectivePhone: target.effectivePhone || fallbackPhone || target.userPhone,
    isInherited: Boolean(target.isInherited || (!target.isConnected && anyConnected)),
    activeConnectedChannel: anyActive ? anyActive.channel : null,
    hasSavedSession: Boolean(target.hasSavedSession || anySavedSession),
    error: target.error || channels.billing?.error || channels.recovery?.error || null,
    channels
  };
}

/**
 * Disconnect and logout company WhatsApp session for a specific channel
 */
export async function disconnectWhatsApp(companyId, channel = 'billing') {
  const normChan = normalizeChannel(channel);
  const sessKey = getSessionKey(companyId, normChan);
  const session = sessions.get(sessKey);

  if (session) {
    if (session.reconnectTimer) {
      clearTimeout(session.reconnectTimer);
      session.reconnectTimer = null;
    }
    if (session.sock) {
      try {
        session.sock.ev.removeAllListeners();
        await session.sock.logout();
      } catch (e) {
        try { session.sock.end(); } catch (e2) {}
      }
    }
  }

  sessions.delete(sessKey);
  if (syncTimers.has(sessKey)) {
    clearTimeout(syncTimers.get(sessKey));
    syncTimers.delete(sessKey);
  }
  initInFlight.delete(sessKey);

  const authDir = getAuthDir(companyId, normChan);
  if (fs.existsSync(authDir)) {
    try {
      fs.rmSync(authDir, { recursive: true, force: true });
    } catch (e) {}
  }
  await wipeAuthDb(companyId, normChan);

  const chanNameHindi = normChan === 'recovery' ? 'उधारी वसूली' : normChan === 'marketing' ? 'मार्केटिंग' : 'बिलिंग';
  console.log(`🔌 [WhatsApp Engine] ${chanNameHindi} (${normChan}) session disconnected & wiped for ${companyId}`);
  return { 
    success: true, 
    channel: normChan,
    message: `${chanNameHindi} WhatsApp सफलतापूर्वक डिस्कनेक्ट हो गया!` 
  };
}

/**
 * Send WhatsApp payload (text or PDF document) with Smart Multi-Channel Fallback
 */
async function sendWhatsAppPayload(companyId, toMobile, baileyContent, logMessageText, targetChannel = 'billing', metadata = {}) {
  const normChan = normalizeChannel(targetChannel);
  let sessKey = getSessionKey(companyId, normChan);
  let session = sessions.get(sessKey);
  let usedChannel = normChan;

  // 1. Attempt auto-restore for target channel if credentials exist
  if (!session || session.status !== "CONNECTED" || !session.sock) {
    const aDir = getAuthDir(companyId, normChan);
    if (fs.existsSync(aDir) && fs.readdirSync(aDir).length > 0) {
      await initWhatsAppSession(companyId, normChan, false);
      session = sessions.get(sessKey);
    }
  }

  // 2. Smart Fallback: If recovery or marketing is not connected, fallback to billing channel!
  if ((!session || session.status !== "CONNECTED" || !session.sock) && normChan !== 'billing') {
    const billingKey = getSessionKey(companyId, 'billing');
    let billingSession = sessions.get(billingKey);
    if (!billingSession || billingSession.status !== "CONNECTED" || !billingSession.sock) {
      const bDir = getAuthDir(companyId, 'billing');
      if (fs.existsSync(bDir) && fs.readdirSync(bDir).length > 0) {
        await initWhatsAppSession(companyId, 'billing', false);
        billingSession = sessions.get(billingKey);
      }
    }

    if (billingSession && billingSession.status === "CONNECTED" && billingSession.sock) {
      console.log(`ℹ️ [WhatsApp Engine] Channel '${normChan}' not linked. Falling back to primary 'billing' channel (${billingSession.userPhone}).`);
      session = billingSession;
      usedChannel = 'billing';
    }
  }

  // 3. Global Single-Engine Fallback: Check ANY connected WhatsApp channel for this company!
  if (!session || session.status !== "CONNECTED" || !session.sock) {
    for (const altChan of ['billing', 'recovery', 'marketing']) {
      const altKey = getSessionKey(companyId, altChan);
      let altSess = sessions.get(altKey);
      if (!altSess || altSess.status !== "CONNECTED" || !altSess.sock) {
        const altDir = getAuthDir(companyId, altChan);
        if (fs.existsSync(altDir) && fs.readdirSync(altDir).length > 0) {
          try {
            await initWhatsAppSession(companyId, altChan, false);
            altSess = sessions.get(altKey);
          } catch (e) {}
        }
      }
      if (altSess && altSess.status === "CONNECTED" && altSess.sock) {
        console.log(`ℹ️ [WhatsApp Engine] Unified Engine: Falling back from '${normChan}' to active channel '${altChan}' (${altSess.userPhone}).`);
        session = altSess;
        usedChannel = altChan;
        break;
      }
    }
  }

  if (!session || session.status !== "CONNECTED" || !session.sock) {
    return {
      success: false,
      isQrRequired: true,
      channel: normChan,
      message: "WhatsApp कनेक्ट नहीं है! कृपया बिज़नेस प्रोफाइल से QR कोड स्कैन करें।"
    };
  }

  const jid = formatToWhatsAppJid(toMobile);
  if (!jid) {
    return {
      success: false,
      message: "अमान्य मोबाइल नंबर! कृपया 10 अंकों का वैध मोबाइल नंबर दर्ज करें।"
    };
  }

  // 🔍 1. Verify if the recipient number is registered and active on WhatsApp
  try {
    const onWaResults = await session.sock.onWhatsApp(jid);
    const targetOnWa = Array.isArray(onWaResults) && onWaResults.length > 0 ? onWaResults[0] : null;
    if (targetOnWa && targetOnWa.exists === false) {
      console.warn(`⚠️ [WhatsApp Engine][${usedChannel}] Recipient ${jid} is NOT registered on WhatsApp!`);
      return {
        success: false,
        notOnWhatsApp: true,
        channel: usedChannel,
        senderPhone: session.userPhone,
        message: `⚠️ मोबाइल नंबर (+${toMobile.slice(-10)}) WhatsApp पर पंजीकृत (Active) नहीं है! हो सकता है ग्राहक का नंबर बदल चुका हो या WhatsApp बंद हो।`
      };
    }
  } catch (waCheckErr) {
    console.warn(`[WhatsApp Engine][${usedChannel}] onWhatsApp check notice:`, waCheckErr.message);
  }

  try {
    const sentMsg = await session.sock.sendMessage(jid, baileyContent);
    console.log(`📤 [WhatsApp Engine][${usedChannel}] Message sent successfully to ${jid} (Msg ID: ${sentMsg?.key?.id}) via ${session.userPhone}`);
    
    // 📜 Record Successful Message Log
    await recordWhatsAppMessageLog({
      companyId,
      channel: usedChannel,
      senderPhone: session.userPhone,
      recipientName: metadata.recipientName || 'ग्राहक',
      recipientPhone: toMobile,
      messageType: metadata.messageType || 'direct',
      documentId: metadata.documentId || '',
      documentNumber: metadata.documentNumber || '',
      messageText: logMessageText,
      status: 'SENT',
      statusReason: 'सफलतापूर्वक भेजा गया',
      messageId: sentMsg?.key?.id,
      sentByUserId: metadata.sentByUserId || '',
      sentByUserName: metadata.sentByUserName || 'व्यापारी'
    });

    return {
      success: true,
      messageId: sentMsg?.key?.id,
      usedChannel,
      senderPhone: session.userPhone,
      message: "संदेश बैकग्राउंड में सफलतापूर्वक भेज दिया गया!"
    };
  } catch (sendErr) {
    console.error(`[WhatsApp Engine][${usedChannel}] Send error to ${jid}:`, sendErr.message);
    const rawMsg = String(sendErr.message || '').toLowerCase();
    let userReason = "संदेश भेजने में विफल: " + sendErr.message;
    if (rawMsg.includes('not-authorized') || rawMsg.includes('connection closed') || rawMsg.includes('logged out') || rawMsg.includes('515') || rawMsg.includes('restart required')) {
      userReason = "⚠️ WhatsApp सॉकेट डिस्कनेक्ट या लॉगआउट हो चुका है। कृपया बिज़नेस प्रोफाइल से दोबारा QR कोड स्कैन करें।";
    } else if (rawMsg.includes('timed out') || rawMsg.includes('timeout') || rawMsg.includes('econnreset') || rawMsg.includes('enotfound') || rawMsg.includes('network')) {
      userReason = "⚠️ नेटवर्क समस्या या इंटरनेट रुकावट के कारण WhatsApp संदेश नहीं भेजा जा सका। कृपया इंटरनेट जांचें।";
    }
    await recordWhatsAppMessageLog({
      companyId,
      channel: usedChannel,
      senderPhone: session?.userPhone || '',
      recipientName: metadata.recipientName || 'ग्राहक',
      recipientPhone: toMobile,
      messageType: metadata.messageType || 'direct',
      documentId: metadata.documentId || '',
      documentNumber: metadata.documentNumber || '',
      messageText: logMessageText,
      status: 'FAILED',
      statusReason: userReason,
      sentByUserId: metadata.sentByUserId || '',
      sentByUserName: metadata.sentByUserName || 'व्यापारी'
    });

    return {
      success: false,
      channel: usedChannel,
      message: userReason
    };
  }
}

export async function sendDirectWhatsAppMessage(companyId, toMobile, messageText, targetChannel = 'billing', metadata = {}) {
  return sendWhatsAppPayload(companyId, toMobile, { text: messageText }, messageText, targetChannel, metadata);
}

export async function sendDirectWhatsAppDocument(companyId, toMobile, buffer, fileName, caption = '', targetChannel = 'recovery', metadata = {}) {
  return sendWhatsAppPayload(
    companyId,
    toMobile,
    {
      document: buffer,
      fileName: fileName || 'Statement_A4.pdf',
      mimetype: 'application/pdf',
      ...(caption ? { caption } : {})
    },
    caption || `[A4 PDF Attached: ${fileName}]`,
    targetChannel,
    metadata
  );
}

/**
 * Auto-restore saved sessions across all channels on server boot
 */
export async function autoRestoreWhatsAppSessions() {
  try {
    const restoredKeys = new Set();

    // 1. ☁️ Discover and hydrate all active sessions from MongoDB Cloud Database!
    try {
      const dbSessions = await WhatsAppSessionAuth.aggregate([
        { $group: { _id: { companyId: "$companyId", channel: "$channel" }, count: { $sum: 1 } } }
      ]);

      if (dbSessions && dbSessions.length > 0) {
        console.log(`☁️ [WhatsApp Cloud Engine] Discovered ${dbSessions.length} active WhatsApp sessions in MongoDB!`);
        for (const s of dbSessions) {
          const { companyId, channel } = s._id;
          const sKey = getSessionKey(companyId, channel);
          if (restoredKeys.has(sKey)) continue;

          const authDir = getAuthDir(companyId, channel);
          await hydrateAuthDirFromDb(companyId, channel, authDir, true);
          let isReg = false;
          try {
            const cf = path.join(authDir, "creds.json");
            if (fs.existsSync(cf)) {
              const p = JSON.parse(fs.readFileSync(cf, "utf-8"));
              isReg = Boolean(p && (p.registered || p.me?.id || p.account));
            }
          } catch (e) {}
          if (!isReg) {
            console.log(`🧹 [WhatsApp Cloud Engine] Skipping & cleaning unregistered DB session ${companyId} [${channel}]`);
            try { fs.rmSync(authDir, { recursive: true, force: true }); } catch (e) {}
            wipeAuthDb(companyId, channel).catch(() => {});
            continue;
          }
          restoredKeys.add(sKey);
          console.log(`🔄 [WhatsApp Engine] Restoring cloud session for ${companyId} [${channel}]...`);
          initWhatsAppSession(companyId, channel, false).catch(e =>
            console.warn(`Failed to restore WA cloud session for ${companyId} [${channel}]:`, e.message)
          );
        }
      }
    } catch (dbErr) {
      console.warn("[WhatsApp Cloud Engine] DB session discovery note:", dbErr.message);
    }

    // 2. Also restore any legacy local files on disk if present
    if (fs.existsSync(AUTH_BASE_DIR)) {
      const subDirs = fs.readdirSync(AUTH_BASE_DIR);
      for (const d of subDirs) {
        const fullP = path.join(AUTH_BASE_DIR, d);
        if (fs.statSync(fullP).isDirectory() && fs.readdirSync(fullP).length > 0) {
          let companyId = d;
          let channel = 'billing';
          if (d.includes('__')) {
            const parts = d.split('__');
            companyId = parts[0];
            channel = parts[1] || 'billing';
          }
          const sKey = getSessionKey(companyId, channel);
          if (!restoredKeys.has(sKey) && !sessions.has(sKey) && !initInFlight.has(sKey)) {
            restoredKeys.add(sKey);
            initWhatsAppSession(companyId, channel, false).catch(() => {});
          }
        }
      }
    }
  } catch (err) {
    console.warn("[WhatsApp Engine] Auto-restore warning:", err.message);
  }
}
