/**
 * sessionVault.js
 * Persistent 365-day Multi-Layer Session Vault (localStorage + IndexedDB + Cookie)
 * Prevents accidental logouts on PWA / Desktop / Chrome after days of inactivity or
 * when localStorage hits quota / gets evicted by mobile OS cleanup.
 */

const DB_NAME = "vyaparbook_auth_vault";
const STORE_NAME = "session_store";
const RECORD_KEY = "active_session";
const COOKIE_MAX_AGE = 365 * 24 * 60 * 60; // 365 days

const isRealToken = (t) => {
  if (!t || typeof t !== "string") return false;
  const s = t.trim();
  return Boolean(s && s !== "null" && s !== "undefined" && !s.includes("demo_guest") && !s.includes("guest"));
};

const setCookie = (name, value, maxAge = COOKIE_MAX_AGE) => {
  if (typeof document === "undefined") return;
  try {
    document.cookie = `${name}=${encodeURIComponent(value || "")}; path=/; max-age=${maxAge}; SameSite=Lax`;
  } catch (e) {}
};

const getCookie = (name) => {
  if (typeof document === "undefined") return "";
  try {
    const match = document.cookie.split("; ").find((row) => row.startsWith(`${name}=`));
    return match ? decodeURIComponent(match.split("=").slice(1).join("=")) : "";
  } catch (e) {
    return "";
  }
};

const openVaultDb = () => {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
};

const idbWriteSession = async (data) => {
  const db = await openVaultDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(data, RECORD_KEY);
      tx.oncomplete = () => { try { db.close(); } catch (e) {} resolve(); };
      tx.onerror = () => { try { db.close(); } catch (e) {} resolve(); };
    } catch (e) {
      resolve();
    }
  });
};

const idbReadSession = async () => {
  const db = await openVaultDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => { try { db.close(); } catch (e) {} resolve(req.result || null); };
      req.onerror = () => { try { db.close(); } catch (e) {} resolve(null); };
    } catch (e) {
      resolve(null);
    }
  });
};

const idbClearSession = async () => {
  const db = await openVaultDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => { try { db.close(); } catch (e) {} resolve(); };
      tx.onerror = () => { try { db.close(); } catch (e) {} resolve(); };
    } catch (e) {
      resolve();
    }
  });
};

export const persistAuthSession = ({ token, user, companyId } = {}) => {
  if (!isRealToken(token)) return;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("authToken", token);
      localStorage.setItem("token", token);
      localStorage.setItem("last_login_timestamp", String(Date.now()));
      if (user) localStorage.setItem("user", typeof user === "string" ? user : JSON.stringify(user));
      if (companyId && !String(companyId).startsWith("demo_")) {
        localStorage.setItem("companyId", String(companyId));
        localStorage.setItem("selectedCompany", String(companyId));
      }
    }
    setCookie("vb_auth_token", token);
    if (companyId && !String(companyId).startsWith("demo_")) {
      setCookie("vb_auth_co", String(companyId));
    }
    if (user) {
      const uStr = typeof user === "string" ? user : JSON.stringify(user);
      if (uStr.length < 3000) setCookie("vb_auth_user", uStr);
    }
    idbWriteSession({
      token,
      user: typeof user === "string" ? JSON.parse(user) : user,
      companyId: companyId || user?.companyId || null,
      savedAt: Date.now()
    });
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
    if (typeof window !== "undefined" && window.dispatchEvent) {
      try {
        window.dispatchEvent(new CustomEvent("vb-auth-changed", { detail: { type: "login", companyId: companyId || null } }));
      } catch (e) {}
    }
  } catch (e) {}
};

export const restoreAuthSessionSync = () => {
  if (typeof localStorage === "undefined") return null;
  if (localStorage.getItem("isGuestMode") === "true") return null;

  const lsToken = localStorage.getItem("token") || localStorage.getItem("authToken");
  const lsUser = localStorage.getItem("user");

  if (isRealToken(lsToken) && lsUser) {
    // Keep cookie backed up silently for already-logged-in users
    if (!getCookie("vb_auth_token")) {
      persistAuthSession({
        token: lsToken,
        user: lsUser,
        companyId: localStorage.getItem("companyId") || localStorage.getItem("selectedCompany")
      });
    }
    return { token: lsToken, user: lsUser };
  }

  // Try synchronous Cookie recovery if localStorage was wiped or overwritten by demo_guest
  const cookieToken = getCookie("vb_auth_token");
  if (isRealToken(cookieToken)) {
    localStorage.setItem("authToken", cookieToken);
    localStorage.setItem("token", cookieToken);
    const cookieCo = getCookie("vb_auth_co");
    if (cookieCo) {
      localStorage.setItem("companyId", cookieCo);
      localStorage.setItem("selectedCompany", cookieCo);
    }
    const cookieUser = getCookie("vb_auth_user");
    if (cookieUser) {
      localStorage.setItem("user", cookieUser);
    }
    return { token: cookieToken, user: cookieUser || lsUser };
  }
  return null;
};

export const restoreAuthSessionAsync = async () => {
  const syncRestored = restoreAuthSessionSync();
  if (syncRestored?.token && syncRestored?.user) return syncRestored;

  if (typeof localStorage !== "undefined" && localStorage.getItem("isGuestMode") === "true") {
    return null;
  }

  const vault = await idbReadSession();
  if (vault && isRealToken(vault.token) && typeof localStorage !== "undefined") {
    localStorage.setItem("authToken", vault.token);
    localStorage.setItem("token", vault.token);
    if (vault.user) {
      localStorage.setItem("user", typeof vault.user === "string" ? vault.user : JSON.stringify(vault.user));
    }
    if (vault.companyId) {
      localStorage.setItem("companyId", String(vault.companyId));
      localStorage.setItem("selectedCompany", String(vault.companyId));
    }
    return vault;
  }
  return null;
};

export const clearAuthSession = () => {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.clear();
    }
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.clear();
    }
    setCookie("vb_auth_token", "", 0);
    setCookie("vb_auth_co", "", 0);
    setCookie("vb_auth_user", "", 0);
    idbClearSession();
    if (typeof window !== "undefined" && window.dispatchEvent) {
      try {
        window.dispatchEvent(new CustomEvent("vb-auth-changed", { detail: { type: "logout" } }));
      } catch (e) {}
    }
  } catch (e) {}
};
