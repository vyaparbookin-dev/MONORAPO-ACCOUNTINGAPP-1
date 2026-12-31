/**
 * Shared Offline API Response Cache (IndexedDB + Memory Mirror)
 * Persists authenticated GET responses scoped by companyId so every screen works offline
 * even after opening the app just once online (PWA, Android APK/AAB, Desktop Electron).
 */

const DB_NAME = 'vyaparbook_api_cache_v1';
const STORE_NAME = 'responses';
const MAX_LOCALSTORAGE_SNAPSHOT_BYTES = 180000;

const memoryCache = new Map();
let idbPromise = null;

function openCacheDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = (ev) => {
        const db = ev.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
  return idbPromise;
}

export function normalizeCacheUrl(url = '', params = null) {
  let clean = String(url || '').trim();
  if (clean.startsWith('/api/')) clean = clean.replace('/api/', '/');
  if (!clean.startsWith('/')) clean = `/${clean}`;
  if (params && typeof params === 'object') {
    const entries = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .sort(([a], [b]) => a.localeCompare(b));
    if (entries.length > 0) {
      const qs = new URLSearchParams(entries).toString();
      clean += (clean.includes('?') ? '&' : '?') + qs;
    }
  }
  return clean;
}

export function buildApiCacheKey(companyId, url, params) {
  const cid = String(companyId || 'global').trim() || 'global';
  // /company endpoint lists user's companies before/independent of single company selection
  const norm = normalizeCacheUrl(url, params);
  if (norm === '/company' || norm.startsWith('/company?')) {
    return `global::${norm}`;
  }
  return `${cid}::${norm}`;
}

export async function saveCachedResponse(companyId, url, params, payload) {
  if (!payload || typeof payload !== 'object' || payload.offline === true || payload.success === false) {
    return false;
  }
  const key = buildApiCacheKey(companyId, url, params);
  const record = { payload, ts: Date.now() };
  memoryCache.set(key, record);

  try {
    const db = await openCacheDb();
    if (db) {
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(record, key);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (e) {
          resolve(false);
        }
      });
    }
  } catch (e) {}

  // Lightweight localStorage fallback for tiny critical lookups when IDB is slow/unavailable
  try {
    if (typeof localStorage !== 'undefined' && (key.endsWith('::/company') || key.endsWith('::/staff'))) {
      const json = JSON.stringify(record);
      if (json.length < MAX_LOCALSTORAGE_SNAPSHOT_BYTES) {
        localStorage.setItem(`vb_apicache_${key}`, json);
      }
    }
  } catch (e) {}

  return true;
}

export async function getCachedResponse(companyId, url, params) {
  const key = buildApiCacheKey(companyId, url, params);
  const mem = memoryCache.get(key);
  if (mem && mem.payload) {
    return markOfflineCached(mem.payload);
  }

  try {
    const db = await openCacheDb();
    if (db) {
      const rec = await new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(key);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
      if (rec && rec.payload) {
        memoryCache.set(key, rec);
        return markOfflineCached(rec.payload);
      }
    }
  } catch (e) {}

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`vb_apicache_${key}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.payload) {
          memoryCache.set(key, parsed);
          return markOfflineCached(parsed.payload);
        }
      }
    }
  } catch (e) {}

  return null;
}

function markOfflineCached(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  if (Array.isArray(payload)) {
    const copy = [...payload];
    try {
      Object.defineProperty(copy, '_isOfflineCached', { value: true, enumerable: false, configurable: true });
      Object.defineProperty(copy, 'data', { value: copy, enumerable: false, configurable: true });
    } catch (e) {}
    return copy;
  }
  const clone = { ...payload };
  try {
    Object.defineProperty(clone, '_isOfflineCached', { value: true, enumerable: false, configurable: true });
    if (!('data' in clone)) {
      Object.defineProperty(clone, 'data', { value: clone, enumerable: false, configurable: true });
    }
    const arrayKey = Object.keys(clone).find((k) => Array.isArray(clone[k]));
    if (arrayKey) {
      ['filter', 'map', 'forEach', 'reduce', 'find', 'some', 'slice'].forEach((method) => {
        if (typeof clone[arrayKey][method] === 'function') {
          Object.defineProperty(clone, method, {
            value: function (...args) {
              return clone[arrayKey][method](...args);
            },
            enumerable: false,
            configurable: true
          });
        }
      });
    }
  } catch (e) {}
  return clone;
}

export async function invalidateOfflineApiCache(urlPrefix = '') {
  const cleanPrefix = String(urlPrefix || '').replace(/^\/api\//, '/').trim();
  for (const key of Array.from(memoryCache.keys())) {
    if (!cleanPrefix || key.includes(cleanPrefix)) {
      memoryCache.delete(key);
    }
  }
  try {
    const db = await openCacheDb();
    if (db) {
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const req = store.openCursor();
          req.onsuccess = (ev) => {
            const cursor = ev.target.result;
            if (!cursor) return;
            const k = String(cursor.key || '');
            if (!cleanPrefix || k.includes(cleanPrefix)) {
              cursor.delete();
            }
            cursor.continue();
          };
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (e) {
          resolve(false);
        }
      });
    }
  } catch (e) {}
}

export async function requestPersistentStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch (e) {}
  return false;
}
