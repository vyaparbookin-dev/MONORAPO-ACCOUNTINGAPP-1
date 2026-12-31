// --- PLATFORM-SAFE LOCAL STORAGE HELPERS ---
const getCurrentCompanyId = () => {
  if (typeof localStorage === 'undefined') return '';
  try {
    return String(localStorage.getItem('companyId') || localStorage.getItem('selectedCompany') || '').trim();
  } catch (e) {
    return '';
  }
};

const getStorageKeysForCompany = (key) => {
  const companyId = getCurrentCompanyId();
  const scoped = companyId ? `${key}_${companyId}` : key;
  return [scoped, key];
};

export const readLocalJson = (keys, fallback = []) => {
  if (typeof localStorage === 'undefined') return fallback;
  const candidates = Array.isArray(keys) ? keys : [keys];
  const isArrayFallback = Array.isArray(fallback);
  const orderedKeys = [];

  for (const key of candidates) {
    const variants = getStorageKeysForCompany(key);
    for (const variant of variants) {
      if (!orderedKeys.includes(variant)) orderedKeys.push(variant);
    }
  }

  const isSyncQueueLookup = candidates.some(c => String(c || '').includes('sync_queue'));

  // If expecting an array (e.g. bills, parties, items, expenses), merge across ALL candidate keys!
  // This prevents newly scoped keys from shadowing or hiding legacy/unscoped records.
  if (isArrayFallback) {
    const collected = [];
    const seen = new Set();

    for (const key of orderedKeys) {
      try {
        const raw = localStorage.getItem(key);
        if (raw === null || raw === undefined || raw === 'null') continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (!item || typeof item !== 'object') continue;
            const itemId = isSyncQueueLookup
              ? String(
                  item._qid ||
                  item.id ||
                  ((item.entityId || item.localId) ? `${item.type || item.method || ''}:${item.entityId || item.localId}` : '') ||
                  JSON.stringify(item)
                )
              : String(item._id || item.id || item.billNumber || item.invoiceNumber || JSON.stringify(item));
            if (!seen.has(itemId)) {
              seen.add(itemId);
              collected.push(item);
            }
          }
        }
      } catch (e) {
        // Continue to next key on error
      }
    }

    // Also do a resilient fallback sweep across any matching localStorage keys if none found yet
    // (Never sweep unrelated company sync queues!)
    if (collected.length === 0 && !isSyncQueueLookup) {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const lk = localStorage.key(i);
          if (!lk) continue;
          for (const cand of candidates) {
            if (lk.includes(cand)) {
              const raw = localStorage.getItem(lk);
              if (!raw || raw === 'null') continue;
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed)) {
                for (const item of parsed) {
                  if (!item || typeof item !== 'object') continue;
                  const itemId = String(item._id || item.id || item.billNumber || item.invoiceNumber || JSON.stringify(item));
                  if (!seen.has(itemId)) {
                    seen.add(itemId);
                    collected.push(item);
                  }
                }
              }
            }
          }
        }
      } catch (e) {}
    }

    if (collected.length > 0) return collected;
    return fallback;
  }

  // For non-array objects / primitives, return the first valid found value
  for (const key of orderedKeys) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null || raw === undefined || raw === 'null') continue;
      const parsed = JSON.parse(raw);
      if (parsed !== null) return parsed;
    } catch (e) {
      // Ignore malformed cached values and continue with the next key.
    }
  }

  return fallback;
};

export const writeLocalJson = (keys, value) => {
  if (typeof localStorage === 'undefined') return;
  const candidates = Array.isArray(keys) ? keys : [keys];
  const payload = typeof value === 'string' ? value : JSON.stringify(value);
  const orderedKeys = [];

  for (const key of candidates) {
    const variants = getStorageKeysForCompany(key);
    for (const variant of variants) {
      if (!orderedKeys.includes(variant)) orderedKeys.push(variant);
    }
  }

  for (const key of orderedKeys) {
    try {
      localStorage.setItem(key, payload);
    } catch (e) {
      // Ignore storage quota errors and keep the app usable.
    }
  }
};

// --- DYNAMIC DATA GENERATOR FOR GUEST & RESILIENT OFFLINE FALLBACK MODE ---
const getGuestMockData = (url, method = 'GET') => {
  const u = (url || '').toLowerCase();
  
  if (method !== 'GET') {
    if (u.includes('ai-advisor/ask')) {
      return {
        success: true,
        data: {
          answer: "आपकी दुकान की वर्तमान स्थिति स्थिर है। नियमित बिक्री व खर्च दर्ज करते रहें ताकि सटीक AI वित्तीय विश्लेषण मिल सके।",
          growthTip: "💡 अपनी नियमित पार्टियों को समय पर WhatsApp रिमाइंडर भेजकर उधारी वसूली को 25% तेज करें।",
          tokenMetrics: { promptTokens: 60, completionTokens: 40, totalTokens: 100 }
        }
      };
    }
    
    // Auto-persist offline / fallback expense mutations
    if (u.includes('expense')) {
      return { success: true, message: "Expense Saved Successfully!", data: { _id: `exp_${Date.now()}` } };
    }

    return { success: true, message: "Action Successful!", data: { _id: `mock_${Date.now()}` } };
  }

  // Real Local Bills from localStorage
  let localBills = [];
  try {
    if (typeof localStorage !== 'undefined') {
      const companyKey = localStorage.getItem('companyId') || localStorage.getItem('selectedCompany');
      const scopedKey = companyKey ? `vb_local_manual_bills_${companyKey}` : 'vb_local_manual_bills';
      const stored = localStorage.getItem(scopedKey) || localStorage.getItem('vb_local_manual_bills') || localStorage.getItem('bills') || localStorage.getItem('manual_bills');
      if (stored) localBills = JSON.parse(stored) || [];
    }
  } catch (e) {}
  const rawBillsList = Array.isArray(localBills) ? localBills : [];
  const fullBills = rawBillsList.map(b => {
    const amt = Number(b.amount || b.finalAmount || b.total || b.totalAmount || b.grandTotal || 0);
    const pm = String(b.paymentMode || b.paymentMethod || b.type || "CASH").toUpperCase();
    const billNum = b.billNumber || b.invoiceNumber || b.id || b._id || `BILL-${Date.now()}`;
    const cust = b.customerName || b.partyName || b.customer || "काउंटर नकद ग्राहक";
    return {
      ...b,
      _id: b._id || b.id || billNum,
      id: b.id || b._id || billNum,
      billNumber: billNum,
      invoiceNumber: billNum,
      customerName: cust,
      customer: cust,
      amount: amt,
      finalAmount: amt,
      total: amt,
      totalAmount: amt,
      grandTotal: amt,
      type: pm,
      paymentMode: pm,
      paymentMethod: pm === "CREDIT" || pm === "UDHAR" ? "credit" : "cash",
      date: b.rawDate || b.date || new Date().toISOString(),
      rawDate: b.rawDate || b.date || new Date().toISOString(),
      createdAt: b.createdAt || b.rawDate || b.date || new Date().toISOString(),
      items: Array.isArray(b.items) ? b.items : []
    };
  });

  // Real Local Expenses from localStorage (respecting vb_v2 primary store and deleted tombstones)
  let localExpenses = [];
  try {
    if (typeof localStorage !== 'undefined') {
      const companyKey = getCurrentCompanyId();
      const v2Key = `vb_v2_${companyKey || '6a8314470d93e58ad0920950'}_expenses`;
      const scopedKey = companyKey ? `vb_local_expenses_${companyKey}` : 'vb_local_expenses';
      const storedExp = localStorage.getItem(v2Key) || localStorage.getItem(scopedKey) || localStorage.getItem('vb_local_expenses') || localStorage.getItem('expenses');
      if (storedExp) localExpenses = JSON.parse(storedExp) || [];
      let deletedSet = new Set();
      try {
        const delArr = JSON.parse(localStorage.getItem('vb_deleted_entry_ids') || '[]');
        if (Array.isArray(delArr)) deletedSet = new Set(delArr.map(x => String(x || '').trim().toLowerCase()).filter(Boolean));
      } catch (de) {}
      if (Array.isArray(localExpenses) && deletedSet.size > 0) {
        localExpenses = localExpenses.filter(e => {
          if (!e || e.isDeleted) return false;
          const id1 = String(e._id || '').trim().toLowerCase();
          const id2 = String(e.id || '').trim().toLowerCase();
          const id3 = String(e.offlineLocalId || '').trim().toLowerCase();
          return !(id1 && deletedSet.has(id1)) && !(id2 && deletedSet.has(id2)) && !(id3 && deletedSet.has(id3));
        });
      }
    }
  } catch (e) {}
  const fullExpenses = Array.isArray(localExpenses) ? localExpenses : [];

  // Split Operating (Shop) vs Personal (Ghar Kharch / Drawings)
  const isPersonalExp = (e) => {
    if (!e) return false;
    const t = String(e.expenseType || '').toLowerCase();
    // Operating / Business expenses are NEVER personal — exit early
    if (t === 'operating' || t === '') return false;
    const c = String(e.category || '').toLowerCase();
    const tit = String(e.title || '').toLowerCase();
    const mem = String(e.familyMember || e.member || '').trim();
    return t === 'drawings' || t === 'ghar_kharch' || t === 'personal' || 
           c.includes('घर खर्च') || c.includes('family') || c.includes('personal') ||
           tit.includes('घर खर्च') || (mem !== '' && mem !== 'Admin' && mem !== 'Shop');
  };

  const shopExpensesList = fullExpenses.filter(e => !isPersonalExp(e));
  const gharKharchList = fullExpenses.filter(e => isPersonalExp(e));
  const totalShopExpenses = shopExpensesList.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const totalGharKharch = gharKharchList.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const totalAllExpenses = totalShopExpenses + totalGharKharch;

  const totalCashSales = fullBills
    .filter(b => String(b.type || b.paymentMode || b.paymentMethod || '').toUpperCase() !== 'UDHAR' && String(b.type || b.paymentMode || b.paymentMethod || '').toUpperCase() !== 'CREDIT')
    .reduce((s, b) => s + Number(b.amount || b.finalAmount || b.total || 0), 0);
  const totalSalesAll = fullBills.reduce((s, b) => s + Number(b.amount || b.finalAmount || b.total || 0), 0);

  // 1. Daybook Reports
  if (u.includes('daybook')) {
    const daybookData = {
      bills: fullBills,
      sales: fullBills,
      partyTransactions: [],
      purchases: [],
      expenses: shopExpensesList,
      personalExpenses: gharKharchList,
      salaries: [],
      summary: {
        totalIn: totalCashSales,
        totalOut: totalShopExpenses + totalGharKharch,
        netBalance: totalCashSales - (totalShopExpenses + totalGharKharch),
        cashSales: totalCashSales,
        totalSales: totalSalesAll,
        partyIn: 0,
        cashPurchases: 0,
        expenses: totalShopExpenses,
        operatingExpenses: totalShopExpenses,
        gharKharch: totalGharKharch,
        salaries: 0,
        partyOut: 0
      }
    };
    return { success: true, data: daybookData, ...daybookData };
  }

  // 2. AI Advisor Endpoints
  if (u.includes('ai-advisor')) {
    if (u.includes('usage-stats')) {
      return {
        success: true,
        data: {
          totalTokens: 1200,
          monthlyQuota: 50000,
          tokensRemaining: 48800
        }
      };
    }
    return {
      success: true,
      data: {
        answer: totalSalesAll > 0
          ? `आपकी दुकान की कुल दर्ज बिक्री ₹${totalSalesAll.toLocaleString('en-IN')} है और दुकान खर्च ₹${totalShopExpenses.toLocaleString('en-IN')} हैं।`
          : "आपकी दुकान का खाता तैयार है। बिक्री व खर्च दर्ज करना शुरू करें।",
        growthTip: "💡 अपनी नियमित पार्टियों को WhatsApp पर डिजिटल हिसाब शेयर करें।",
        tokenMetrics: { promptTokens: 60, completionTokens: 40, totalTokens: 100 }
      }
    };
  }

  // 3. Staff / Salary / PagarBook
  if (u.includes('staff') || u.includes('salary') || u.includes('pagarbook') || u.includes('attendance')) {
    const staffList = readLocalJson([`vb_v2_${getCurrentCompanyId() || '6a8314470d93e58ad0920950'}_staff`, 'vb_local_staff', 'staff'], []);
    return {
      success: true,
      staff: staffList,
      data: staffList,
      list: staffList,
      daysInMonth: 30,
      daysConsidered: new Date().getDate(),
      totalCompanySalaryEarned: 0,
      totalCompanyAdvanceGiven: 0,
      totalCompanyNetPayable: 0
    };
  }

  // 4. Profit & Loss Report
  if (u.includes('profitloss')) {
    const netProfit = totalSalesAll - totalShopExpenses;
    const plData = {
      totalSales: totalSalesAll,
      totalPurchase: 0,
      totalExpenses: totalAllExpenses,
      businessExpenses: totalShopExpenses,
      gharKharch: totalGharKharch,
      netProfit: netProfit,
      breakdown: {
        foodCost: 0,
        staffSalaries: 0,
        gasAndPower: 0,
        rentAndProperty: 0,
        gharKharch: totalGharKharch,
        otherExpenses: totalShopExpenses
      }
    };
    return { success: true, data: plData, ...plData };
  }

  // 5. Inventory / Products
  if (u.includes('inventory') || u.includes('product')) {
    let localProducts = [];
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem('vb_local_products') || localStorage.getItem('products');
        if (stored) localProducts = JSON.parse(stored) || [];
      }
    } catch (e) {}
    const products = Array.isArray(localProducts) ? localProducts : [];
    return { 
      success: true, 
      data: products, 
      products: products, 
      items: products, 
      total: products.length, 
      summary: { totalProducts: products.length, lowStockItems: 0, totalStockValue: 0, totalCategories: 0 } 
    };
  }

  // 6. Categories, Subcategories, Brands, Units
  if (u.includes('category') || u.includes('categories') || u.includes('brand') || u.includes('unit') || u.includes('subcategory')) {
    const mockCategories = [
      { _id: "c1", name: "General", description: "General Items & Products" },
      { _id: "c2", name: "Grocery / किराना", description: "Kirana & Packaged Goods" },
      { _id: "c3", name: "Hardware & Tools", description: "Hardware Tools & Equipment" },
      { _id: "c4", name: "Electricals", description: "Wires, Switches & Lighting" },
      { _id: "c5", name: "Paints & Putty", description: "Color, Paints & Wall Putty" },
      { _id: "c6", name: "Stationery", description: "Office & School Stationery" },
      { _id: "c7", name: "Electronics", description: "Appliances & Accessories" }
    ];
    return { success: true, data: mockCategories, categories: mockCategories, subcategories: [], brands: [], units: [{ name: 'pcs' }, { name: 'box' }, { name: 'kg' }, { name: 'ltr' }, { name: 'pkt' }, { name: 'mtr' }] };
  }

  // 7. Billing / Invoices / BillWise
  if (u.includes('billing') || u.includes('bill') || u.includes('invoice')) {
    const normBills = fullBills.map(b => ({
      _id: b._id || b.id,
      id: b.id || b.billNumber || b._id,
      billNumber: b.billNumber || b.invoiceNumber || b.id || `BILL-${b._id}`,
      invoiceNumber: b.billNumber || b.invoiceNumber || b.id || `BILL-${b._id}`,
      date: b.rawDate || b.date || new Date().toISOString(),
      customerName: b.customerName || b.partyName || "Counter Cash Customer",
      customer: b.customerName || b.partyName || "Counter Cash Customer",
      totalAmount: Number(b.amount || b.finalAmount || b.total || 0),
      amount: Number(b.amount || b.finalAmount || b.total || 0),
      paymentMode: b.type || b.paymentMode || "CASH",
      items: b.items || []
    }));

    return { 
      success: true, 
      data: normBills, 
      bills: normBills, 
      invoices: normBills,
      reports: normBills,
      total: normBills.length, 
      totalSales: totalSalesAll, 
      totalRevenue: totalSalesAll 
    };
  }

  // 8. Expenses
  if (u.includes('expense')) {
    return { 
      success: true, 
      data: fullExpenses, 
      expenses: fullExpenses, 
      recentExpenses: fullExpenses,
      list: fullExpenses, 
      total: fullExpenses.length, 
      totalExpenses: totalAllExpenses,
      totalDrawings: totalGharKharch,
      totalOperating: totalShopExpenses
    };
  }

  // 9. Parties / Customers & PartyWise
  if (u.includes('party') || u.includes('customer')) {
    let localParties = [];
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem('vb_local_parties') || localStorage.getItem('parties');
        if (stored) localParties = JSON.parse(stored) || [];
      }
    } catch (e) {}
    const parties = Array.isArray(localParties) ? localParties : [];

    const partyWiseReports = parties.map(p => {
      const pNameNorm = String(p.name || p.partyName || '').trim().toLowerCase();
      const pIdStr = String(p._id || p.id || '');
      const partyBills = fullBills.filter(b => {
        const bParty = String(b.customerName || b.partyName || '').trim().toLowerCase();
        const bPartyId = String(b.partyId || b.customer || '');
        return (bParty && bParty === pNameNorm) || (bPartyId && bPartyId === pIdStr);
      });
      const partySales = partyBills.reduce((s, b) => s + Number(b.amount || b.finalAmount || b.total || 0), 0);
      const balance = Number(p.balance !== undefined ? p.balance : (p.currentBalance !== undefined ? p.currentBalance : 0));
      return {
        _id: p._id || p.id,
        partyName: p.name || p.partyName || "Party",
        phone: p.phone || p.mobileNumber || "",
        partyType: p.partyType || p.type || "customer",
        address: p.address || "",
        totalPurchase: 0,
        totalSales: partySales,
        balance
      };
    });

    return { 
      success: true, 
      data: partyWiseReports, 
      parties: partyWiseReports, 
      customers: partyWiseReports, 
      reports: partyWiseReports,
      total: partyWiseReports.length 
    };
  }

  // 10. Approvals
  if (u.includes('approval')) {
    return { success: true, data: { bills: [], expenses: [] }, bills: [], expenses: [] };
  }

  // 11. Savings & Investments (FD, RD, SIP, LIC, PPF)
  if (u.includes('savings') || u.includes('saving')) {
    let localSavings = [];
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem('vb_local_savings');
        if (stored) localSavings = JSON.parse(stored) || [];
      }
    } catch (e) {}
    const savingsList = Array.isArray(localSavings) ? localSavings : [];
    const totalInvested = savingsList.reduce((sum, item) => sum + Number(item.currentValue || item.investedAmount || item.totalDeposited || 0), 0);
    return {
      success: true,
      data: savingsList,
      savings: savingsList,
      list: savingsList,
      total: savingsList.length,
      totalInvested
    };
  }

  // 12. Bank Accounts & CC Limits
  if (u.includes('bank-account') || u.includes('bank_account') || u.includes('bank') || u.includes('cash')) {
    let localBankAccounts = [];
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem('vb_local_bank_accounts');
        if (stored) localBankAccounts = JSON.parse(stored) || [];
      }
    } catch (e) {}
    const bankList = Array.isArray(localBankAccounts) && localBankAccounts.length > 0 ? localBankAccounts : [
      { _id: "bnk1", bankName: "Main Business Cash Account", accountNumber: "CASH-MAIN", accountType: "CASH", balance: totalCashSales - totalAllExpenses, transactions: [] },
      { _id: "bnk2", bankName: "Bank Current Account", accountNumber: "XXXX1234", accountType: "CURRENT", balance: 0, transactions: [] }
    ];
    return {
      success: true,
      data: bankList,
      banks: bankList,
      accounts: bankList,
      list: bankList,
      total: bankList.length
    };
  }

  // 13. Tally Export
  if (u.includes('tally')) {
    return '<?xml version="1.0" encoding="utf-8"?><ENVELOPE><HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDATA></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>';
  }

  // 13. Reports (GST, Aging, etc.)
  if (u.includes('report') || u.includes('gst')) {
    const taxable = Math.round(totalSalesAll / 1.18);
    const gstAmt = totalSalesAll - taxable;
    return { 
      success: true, 
      data: { 
        totalSales: totalSalesAll, 
        totalExpenses: totalShopExpenses, 
        netProfit: totalSalesAll - totalShopExpenses, 
        totalTaxable: taxable,
        cgst: Math.round(gstAmt / 2),
        sgst: Math.round(gstAmt / 2),
        igst: 0,
        totalGst: gstAmt,
        transactions: fullBills,
        b2b: [],
        b2cs: fullBills
      },
      summary: { totalSales: totalSalesAll, totalExpenses: totalShopExpenses, netProfit: totalSalesAll - totalShopExpenses },
      daybook: fullBills,
      records: fullBills,
      reports: fullBills
    };
  }

  // 14. CRM Leads & Customer Demands
  if (u.includes('/leads') || u.includes('/lead') || u.includes('/crm')) {
    const lList = readLocalJson([`vb_v2_${getCurrentCompanyId() || '6a8314470d93e58ad0920950'}_leads`, 'vb_local_leads', 'leads'], []);
    return { success: true, data: lList, leads: lList, list: lList, total: lList.length };
  }

  // 15. Staff & PagarBook
  if (u.includes('staff') || u.includes('pagarbook')) {
    const sList = readLocalJson([`vb_v2_${getCurrentCompanyId() || '6a8314470d93e58ad0920950'}_staff`, 'vb_local_staff', 'staff'], []);
    return {
      success: true,
      staff: sList,
      data: sList,
      totalStaffCount: sList.length,
      totalCompanySalaryEarned: sList.reduce((sum, s) => sum + Number(s.salary || s.wageAmount || 0), 0),
      totalCompanyAdvanceGiven: 0,
      totalCompanyNetPayable: sList.reduce((sum, s) => sum + Number(s.balance || s.salary || s.wageAmount || 0), 0)
    };
  }

  // Default Fallback
  return { success: true, data: [], items: [], list: [] };
};

import axios from "axios";
import { saveCachedResponse, getCachedResponse } from "./offlineCache";

// --- Platform-Aware Storage (Tab-Scoped sessionStorage first, localStorage fallback) ---
let getStorage, setStorage;

const getTabAwareItem = (key) => {
  try {
    if (typeof sessionStorage !== "undefined") {
      if (key === "authToken" || key === "token") {
        const t = sessionStorage.getItem("vb_tab_token");
        if (t) return t;
      } else if (key === "companyId" || key === "selectedCompany") {
        const c = sessionStorage.getItem("vb_tab_companyId");
        if (c) return c;
      } else if (key === "user") {
        const u = sessionStorage.getItem("vb_tab_user");
        if (u) return u;
      } else if (key === "isGuestMode") {
        const g = sessionStorage.getItem("vb_tab_isGuest");
        if (g !== null) return g;
      }
    }
  } catch (e) {}
  return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
};

getStorage = async (key) => getTabAwareItem(key);
setStorage = async (key, value) => {
  if (typeof localStorage === "undefined") return;
  if (value === "" || value === null || value === undefined) {
    localStorage.removeItem(key);
  } else {
    localStorage.setItem(key, value);
  }
};

// Helper to safely get env vars across Vite, Next.js, React Native, Node
const getEnv = (key) => {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env[key]) {
      return import.meta.env[key];
    }
  } catch (e) {}
  if (typeof process !== 'undefined' && process.env) {
    return process.env[key];
  }
  return null;
};

// Helper to determine base URL dynamically
const getBaseUrl = () => {
  const envUrl = getEnv("VITE_API_URL") || getEnv("REACT_APP_API_URL") || getEnv("EXPO_PUBLIC_API_URL");
  if (envUrl) {
    return envUrl;
  }
  if (typeof window !== 'undefined' && window.location && window.location.hostname === 'localhost') {
    return "http://localhost:5001/api";
  }
  return "https://monorapo-accountingapp-1.onrender.com/api";
};

// Base axios instance: fast 15s default timeout (longer only for heavy AI/PDF/backup ops) + 0ms offline cache adapter
const defaultHttpAdapter = axios.getAdapter(axios.defaults.adapter);

const isLongRunningUrl = (url = '') =>
  /ai-advisor|voice-parse|parse|ocr|whatsapp|pdf|upload|export|backup|tally|bulk/i.test(String(url || ''));

const api = axios.create({
  baseURL: getBaseUrl(),
  timeout: 15000,
  adapter: async (config) => {
    const reqMethod = String(config?.method || 'GET').toLowerCase();
    const url = String(config?.url || '');
    const isAuthRoute = url.includes('/auth') || url.includes('/login') || url.includes('/magic-login') || url.includes('/quick-reset-password') || url.includes('/register') || url.includes('/verify-otp');
    const offlineBrowser = typeof navigator !== 'undefined' && navigator.onLine === false;

    if (reqMethod === 'get' && offlineBrowser && !isAuthRoute && config?.allowOfflineCache !== false) {
      const token = getTabAwareItem("authToken") || getTabAwareItem("token");
      const companyId = config?.headers?.["x-company-id"] || getCurrentCompanyId();
      const isGuestOrDemo = (token && (token.includes("demo_guest") || token.includes("guest"))) ||
                            (companyId && (String(companyId).includes("demo_") || String(companyId).includes("custom_co_"))) ||
                            (getTabAwareItem("isGuestMode") === "true");
      if (isGuestOrDemo) {
        const mockData = getGuestMockData(url, 'GET');
        return { data: mockData, status: 200, statusText: 'OK (Offline Mock)', headers: {}, config };
      }
      const cached = await getCachedResponse(companyId, url, config?.params);
      if (cached) {
        return { data: cached, status: 200, statusText: 'OK (Offline IDB Cache)', headers: {}, config };
      }
    }

    if (!config.timeout && !isLongRunningUrl(url)) {
      config.timeout = 15000;
    } else if (isLongRunningUrl(url) && (!config.timeout || config.timeout <= 15000)) {
      config.timeout = 120000;
    }
    return defaultHttpAdapter(config);
  }
});

// Request interceptor with async storage support
api.interceptors.request.use(async (config) => {
  if (config.url?.startsWith("/api/")) {
    config.url = config.url.replace("/api/", "/");
  }
  
  let token = (await getStorage("authToken")) || (await getStorage("token"));
  let rawCompanyId = (await getStorage("selectedCompany")) || (await getStorage("companyId"));

  const isGuestMode = getTabAwareItem("isGuestMode") === "true";

  // Use transient guest fallback header ONLY when in explicit Guest/Demo mode
  if (!token || token === "null" || token === "undefined") {
    token = "demo_guest_token_2026_valid";
  }
  config.headers.Authorization = `Bearer ${token}`;

  const isGuestSession = isGuestMode || token.includes("demo_guest");
  const DEFAULT_PRIMARY_COMPANY_ID = "6a8314470d93e58ad0920950";

  // STRICT TENANT ISOLATION: NEVER inject primary company ID for authenticated real users
  if (isGuestSession) {
    if (!rawCompanyId || rawCompanyId === "my_primary_company" || rawCompanyId === "demo_company_guest" || (typeof rawCompanyId === 'string' && (rawCompanyId.startsWith("demo_") || rawCompanyId.startsWith("custom_co_")))) {
      rawCompanyId = DEFAULT_PRIMARY_COMPANY_ID;
    }
  } else if (typeof rawCompanyId === 'string' && (rawCompanyId === "my_primary_company" || rawCompanyId === "demo_company_guest" || rawCompanyId.startsWith("demo_") || rawCompanyId.startsWith("custom_co_"))) {
    rawCompanyId = "";
  }

  let companyId = rawCompanyId;
  if (companyId && typeof companyId === 'string' && (companyId.startsWith('{') || companyId.startsWith('['))) {
    try {
      const parsed = JSON.parse(companyId);
      companyId = parsed._id || parsed.id || companyId;
    } catch (e) {}
  }

  if (companyId && typeof companyId === 'string' && !companyId.startsWith('{')) {
    config.headers["x-company-id"] = companyId;
  }

  return config;
});

const rejectWithStatus = (err, status) => {
  const rejection = err.response?.data || err;
  if (rejection && typeof rejection === 'object' && status && !rejection.status) {
    try {
      Object.defineProperty(rejection, 'status', { value: status, enumerable: false, configurable: true });
    } catch (e) {}
  }
  return Promise.reject(rejection);
};

// Response interceptor
api.interceptors.response.use(
  async (res) => {
    const payload = res.data || {};
    const url = res.config?.url || '';
    const method = (res.config?.method || 'GET').toLowerCase();
    const companyId = res.config?.headers?.["x-company-id"] || getCurrentCompanyId();

    const isObject = typeof payload === 'object' && payload !== null;

    // Never allow synthetic offline JSON (e.g. from legacy SW cache) to impersonate a live server response
    if (isObject && payload.offline === true) {
      if (method === 'get' && res.config?.allowOfflineCache !== false) {
        const cached = await getCachedResponse(companyId, url, res.config?.params);
        if (cached) return cached;
      }
      const offlineErr = new Error(payload.message || 'Offline mode active');
      offlineErr.isNetworkFailure = true;
      offlineErr.isOfflineError = true;
      return Promise.reject(offlineErr);
    }

    const hasDataProperty = isObject && 'data' in payload;

    if (isObject && !Array.isArray(payload)) {
      const arrayKey = Object.keys(payload).find(k => Array.isArray(payload[k]));
      if (arrayKey) {
        ['filter', 'map', 'forEach', 'reduce', 'find', 'some', 'slice'].forEach(methodName => {
          if (typeof payload[arrayKey][methodName] === 'function') {
            Object.defineProperty(payload, methodName, {
              value: function(...args) { return payload[arrayKey][methodName](...args); },
              enumerable: false,
              configurable: true
            });
          }
        });
      }
    }

    if (isObject && !hasDataProperty) {
      Object.defineProperty(payload, 'data', { value: payload, enumerable: false, configurable: true });
    }

    // Persist live GET responses in IndexedDB cache for offline availability
    const isAuthRoute = url.includes('/auth') || url.includes('/login') || url.includes('/register');
    if (method === 'get' && !isAuthRoute && res.config?.responseType !== 'blob' && isObject) {
      saveCachedResponse(companyId, url, res.config?.params, payload).catch(() => {});
    }

    return payload;
  },
  async (err) => {
    const url = err.config?.url || '';
    const status = err.response?.status;
    console.warn("API Request Encountered Status:", url, status || err.message);
    
    // Check if current user is in Guest / Demo mode or Demo Company
    const token = getTabAwareItem("authToken") || getTabAwareItem("token");
    const companyId = getTabAwareItem("companyId") || getTabAwareItem("selectedCompany");
    const isGuestOrDemo = (token && (token.includes("demo_guest") || token.includes("guest"))) ||
                          (companyId && (String(companyId).includes("demo_") || String(companyId).includes("custom_co_"))) ||
                          (getTabAwareItem("isGuestMode") === "true");

    // Auth endpoints should NEVER return mock payload, they must report true backend responses
    const isAuthRoute = url.includes('/auth') || url.includes('/login') || url.includes('/magic-login') || url.includes('/quick-reset-password') || url.includes('/register') || url.includes('/verify-otp') || url.includes('/forgot-password') || url.includes('/reset-password');
    if (isAuthRoute) {
      if (status === 400 || status === 401 || status === 403 || status === 422) {
        return rejectWithStatus(err, status);
      }
      if (!err.response || status >= 500) {
        return Promise.reject({
          message: "सर्वर से संपर्क नहीं हो सका (Server unreachable). कृपया इंटरनेट चेक करें या 1-Click Guest Mode चुनें।"
        });
      }
      return rejectWithStatus(err, status);
    }

    // Only use mock data for confirmed Guest / Demo sessions.
    // Real authenticated users get IndexedDB cached GET fallback when offline, or genuine error rejections for writes.
    const isNetworkFailure = !err.response || err.code === 'ERR_NETWORK' || err.code === 'ECONNABORTED';
    const guestOrDemoFallback = isGuestOrDemo && (status === 500 || status === 502 || status === 503 || status === 504 || status === 404 || isNetworkFailure);

    if (isNetworkFailure && err && typeof err === 'object') {
      try {
        err.isNetworkFailure = true;
        err.isOfflineError = true;
      } catch (e) {}
    }

    if (guestOrDemoFallback) {
      console.info("[API Resilience] Serving instant mock payload for Guest/Demo URL:", url);
      const mockPayload = getGuestMockData(url, err.config?.method?.toUpperCase());
      return Promise.resolve(mockPayload);
    }

    // Real authenticated GET fallback: serve persisted company-scoped IndexedDB cache when offline
    const reqMethod = (err.config?.method || 'GET').toLowerCase();
    if (!isGuestOrDemo && reqMethod === 'get' && (isNetworkFailure || status >= 500) && err.config?.allowOfflineCache !== false) {
      const reqCompanyId = err.config?.headers?.["x-company-id"] || getCurrentCompanyId();
      const cached = await getCachedResponse(reqCompanyId, url, err.config?.params);
      if (cached) {
        return Promise.resolve(cached);
      }
    }

    if (isNetworkFailure) {
      return rejectWithStatus(err, status || 0);
    }

    // --- Universal 401 Handler for Real Users ---
    if (status === 401 && !isGuestOrDemo) {
      const loginTime = typeof localStorage !== 'undefined' ? Number(localStorage.getItem("last_login_timestamp") || 0) : 0;
      const isFreshLogin = (Date.now() - loginTime) < 15000; // 15 second grace period after login

      if (!isFreshLogin && typeof window !== 'undefined' && window.location) {
        const publicPaths = ['/login', '/register', '/verify-otp', '/forgot-password', '/key-recovery', '/landing', '/welcome', '/m', '/mobile-app'];
        const currentPath = window.location.protocol === 'file:' ? window.location.hash.replace('#', '').split('?')[0] : window.location.pathname;
        const isPublicPage = publicPaths.some(p => currentPath === p || currentPath.startsWith(p + '/'));

        if (!isPublicPage) {
          console.warn(`Auth Error (401) on route ${url}.`);
        }
      }
    }

    // --- Handle Company Issues Gracefully ---
    // Do not wipe companyId on transient 404, let background fallback resolve it smoothly

    return rejectWithStatus(err, status);
  }
);

const setBaseUrl = (url) => {
  api.defaults.baseURL = url;
};

export { api, getStorage, setStorage, setBaseUrl };
export default api;
