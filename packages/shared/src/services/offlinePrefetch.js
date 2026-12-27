/**
 * Background Offline Prefetcher
 * Ensures opening the app ONCE while online downloads and stores every core module
 * (Staff, PagarBook, Parties, Bills, Inventory, Purchases, Expenses, Bank, Quotations, Reports)
 * into IndexedDB + storageManager for full offline reliability across PWA, APK/AAB, and Desktop.
 */
import api from './api';
import { requestPersistentStorage } from './offlineCache';

const lastPrefetchByCompany = new Map();
const activePrefetchByCompany = new Map();
const MIN_PREFETCH_INTERVAL_MS = 90 * 1000;

let storageHooks = null;
export function registerOfflineStorageManager(manager) {
  storageHooks = manager || null;
}

const extractArray = (res, keys = []) => {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  for (const k of keys) {
    if (Array.isArray(res[k])) return res[k];
    if (res.data && Array.isArray(res.data[k])) return res.data[k];
  }
  if (Array.isArray(res.data)) return res.data;
  return [];
};

export async function preloadAllCompanyData({ companyId, force = false } = {}) {
  const cid = String(
    companyId ||
      (typeof localStorage !== 'undefined' &&
        (localStorage.getItem('selectedCompany') || localStorage.getItem('companyId'))) ||
      ''
  ).trim();

  if (!cid || cid === 'isolated_pending') return { skipped: true, reason: 'no_company' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { skipped: true, reason: 'offline' };
  }

  const token =
    typeof localStorage !== 'undefined'
      ? localStorage.getItem('authToken') || localStorage.getItem('token') || ''
      : '';
  if (!token || token.includes('demo_guest')) {
    return { skipped: true, reason: 'guest_or_unauthenticated' };
  }

  const lastRun = lastPrefetchByCompany.get(cid) || 0;
  if (!force && Date.now() - lastRun < MIN_PREFETCH_INTERVAL_MS) {
    return { skipped: true, reason: 'throttled' };
  }

  if (activePrefetchByCompany.has(cid)) {
    return activePrefetchByCompany.get(cid);
  }

  const runPromise = (async () => {
    try {
      requestPersistentStorage().catch(() => {});

      const now = new Date();
      const month = now.getMonth() + 1;
      const year = now.getFullYear();

      // Batch 1: Critical operational ledgers (Parties, Bills, Inventory, Expenses, Staff, PagarBook)
      const [
        companyRes,
        partyRes,
        billRes,
        invRes,
        expRes,
        staffRes,
        pagarRes
      ] = await Promise.allSettled([
        api.get('/api/company'),
        api.get('/api/party'),
        api.get('/api/billing?limit=500'),
        api.get('/api/inventory'),
        api.get('/api/expenses?limit=1000'),
        api.get('/api/staff'),
        api.get(`/api/staff/pagarbook-summary?month=${month}&year=${year}`)
      ]);

      // Populate storageManager synchronously + IndexedDB mirror
      if (storageHooks) {
        if (partyRes.status === 'fulfilled' && !partyRes.value?._isOfflineCached) {
          const list = extractArray(partyRes.value, ['parties', 'data']);
          if (list.length > 0 && storageHooks.mergeParties) storageHooks.mergeParties(cid, list);
        }
        if (billRes.status === 'fulfilled' && !billRes.value?._isOfflineCached) {
          const list = extractArray(billRes.value, ['bills', 'data']);
          if (list.length > 0 && storageHooks.mergeBills) storageHooks.mergeBills(cid, list);
        }
        if (invRes.status === 'fulfilled' && !invRes.value?._isOfflineCached) {
          const list = extractArray(invRes.value, ['products', 'items', 'data']);
          if (list.length > 0 && storageHooks.saveProducts) storageHooks.saveProducts(cid, list);
        }
        if (expRes.status === 'fulfilled' && !expRes.value?._isOfflineCached) {
          const list = extractArray(expRes.value, ['expenses', 'list', 'data']);
          if (storageHooks.mergeExpenses) {
            storageHooks.mergeExpenses(cid, list, [], { isLiveServer: true });
          } else if (list.length > 0 && storageHooks.saveExpenses) {
            storageHooks.saveExpenses(cid, list);
          }
        }
        if (staffRes.status === 'fulfilled' && !staffRes.value?._isOfflineCached) {
          const list = extractArray(staffRes.value, ['staff', 'data']);
          if (list.length > 0 && storageHooks.saveStaff) storageHooks.saveStaff(cid, list);
        }
        if (pagarRes.status === 'fulfilled' && !pagarRes.value?._isOfflineCached) {
          const raw = pagarRes.value?.data?.success ? pagarRes.value.data : pagarRes.value;
          if (raw && (raw.success || Array.isArray(raw.staff))) {
            if (storageHooks.savePagarBookSummary) storageHooks.savePagarBookSummary(cid, month, year, raw);
            if (Array.isArray(raw.staff) && raw.staff.length > 0 && storageHooks.saveStaff) {
              storageHooks.saveStaff(cid, raw.staff);
            }
          }
        }
      }

      // Batch 2: Secondary ledgers & reports (Purchases, Salaries, Attendance, Quotations, Leads, Banks, Savings, DayBook, P&L)
      const [
        purchRes,
        salRes,
        attRes,
        quotRes,
        leadRes,
        bankRes,
        savRes,
        daybookRes,
        plRes,
        bsRes,
        perfRes
      ] = await Promise.allSettled([
        api.get('/api/purchase?limit=500'),
        api.get('/api/salary'),
        api.get('/api/attendance'),
        api.get('/api/quotations'),
        api.get('/api/leads'),
        api.get('/api/bank-accounts'),
        api.get('/api/savings'),
        api.get('/api/daybook?period=all&limit=500'),
        api.get('/api/reports/profit-loss'),
        api.get('/api/reports/balancesheet'),
        api.get('/api/reports/staff-performance'),
        api.get('/api/category'),
        api.get('/api/subcategory'),
        api.get('/api/brand')
      ]);

      if (storageHooks && quotRes.status === 'fulfilled' && !quotRes.value?._isOfflineCached) {
        const qList = extractArray(quotRes.value, ['quotations', 'data']);
        if (storageHooks.saveQuotations) storageHooks.saveQuotations(cid, qList);
      }

      if (storageHooks && leadRes.status === 'fulfilled' && !leadRes.value?._isOfflineCached) {
        const lList = extractArray(leadRes.value, ['leads', 'data']);
        if (storageHooks.mergeLeads) {
          storageHooks.mergeLeads(cid, lList);
        } else if (storageHooks.saveLeads) {
          storageHooks.saveLeads(cid, lList);
        }
      }

      if (storageHooks && purchRes.status === 'fulfilled' && !purchRes.value?._isOfflineCached) {
        const pList = extractArray(purchRes.value, ['purchases', 'data']);
        if (storageHooks.savePurchases) storageHooks.savePurchases(cid, pList);
      }

      if (storageHooks && bankRes.status === 'fulfilled' && !bankRes.value?._isOfflineCached) {
        const bList = extractArray(bankRes.value, ['bankAccounts', 'accounts', 'banks', 'data']);
        if (storageHooks.saveBankAccounts) storageHooks.saveBankAccounts(cid, bList);
      }

      if (storageHooks && daybookRes.status === 'fulfilled' && !daybookRes.value?._isOfflineCached) {
        const dv = daybookRes.value?.data || daybookRes.value;
        if (dv && Array.isArray(dv.partyTransactions) && storageHooks.idbSet) {
          storageHooks.idbSet(storageHooks.getKey('partyTxs', cid), dv.partyTransactions);
        }
      }

      lastPrefetchByCompany.set(cid, Date.now());
      return {
        success: true,
        companyId: cid,
        prefetchedAt: new Date().toISOString(),
        cachedCount: [
          companyRes, partyRes, billRes, invRes, expRes, staffRes, pagarRes,
          purchRes, salRes, attRes, quotRes, leadRes, bankRes, savRes, daybookRes, plRes, bsRes, perfRes
        ].filter((r) => r.status === 'fulfilled').length
      };
    } catch (err) {
      return { success: false, error: err?.message || 'prefetch_failed' };
    } finally {
      activePrefetchByCompany.delete(cid);
    }
  })();

  activePrefetchByCompany.set(cid, runPromise);
  return runPromise;
}
