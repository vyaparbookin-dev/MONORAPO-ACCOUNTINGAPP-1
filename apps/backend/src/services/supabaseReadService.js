import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import { supabase } from "../config/supabase.js";
import { mongoIdToUuid } from "./supabaseSyncService.js";

const isSupabaseConfigured = Boolean(supabase);

/**
 * Execute a Supabase query with automatic retry on clock-skew / transient gateway errors (e.g. PGRST303 "JWT issued at future")
 */
export const executeSupabaseQuery = async (buildQueryFn, maxRetries = 2, delayMs = 400) => {
  let attempt = 0;
  while (true) {
    try {
      const q = buildQueryFn();
      const res = await q;
      if (res?.error) {
        const msg = String(res.error.message || '').toLowerCase();
        if ((msg.includes('jwt issued at future') || msg.includes('pgrst303') || msg.includes('clock') || msg.includes('jwt')) && attempt < maxRetries) {
          attempt++;
          // Silent micro-wait to let local clock skew settle
          await new Promise(r => setTimeout(r, delayMs * attempt));
          continue;
        }
      }
      return res;
    } catch (err) {
      const msg = String(err.message || '').toLowerCase();
      if ((msg.includes('jwt issued at future') || msg.includes('jwt')) && attempt < maxRetries) {
        attempt++;
        await new Promise(r => setTimeout(r, delayMs * attempt));
        continue;
      }
      throw err;
    }
  }
};

/**
 * Paginate past Supabase PostgREST's 1000-row per-request hard cap cleanly using .range() batches.
 */
const fetchAllSupabasePages = async (buildQueryFn, maxTotal = null, pageSize = 1000) => {
  const allRows = [];
  let offset = 0;
  const hardCap = maxTotal && Number.isFinite(maxTotal) && maxTotal > 0 ? maxTotal : 100000;
  while (allRows.length < hardCap) {
    const remaining = hardCap - allRows.length;
    const batchSize = Math.min(pageSize, remaining);
    const { data, error } = await executeSupabaseQuery(() =>
      buildQueryFn().range(offset, offset + batchSize - 1)
    );
    if (error) return { data: null, error };
    if (!Array.isArray(data) || data.length === 0) break;
    allRows.push(...data);
    if (data.length < batchSize) break;
    offset += batchSize;
  }
  return { data: allRows, error: null };
};

/**
 * Universal Supabase Read Service
 * Enables Supabase as Primary READ Data Store with seamless Mongoose fallbacks.
 */

// ==========================================
// MAPPERS: Supabase SQL Rows -> JSON Models
// ==========================================

export const mapSupabaseSalesToBill = (row) => {
  const parsedImgs = (() => {
    if (!row.bill_image_url) return [];
    if (Array.isArray(row.bill_image_url)) return row.bill_image_url.filter(Boolean);
    const s = String(row.bill_image_url).trim();
    if (s.startsWith("[")) {
      try {
        const p = JSON.parse(s);
        if (Array.isArray(p)) return p.filter(Boolean);
      } catch (e) {}
    }
    return s ? [s] : [];
  })();

  return {
  _id: row.id,
  id: row.id,
  companyId: row.company_id,
  partyId: row.party_id,
  billNumber: row.bill_number,
  customerName: row.customer_name || "काउंटर नकद ग्राहक",
  customerMobile: row.customer_mobile || "",
  customerAddress: row.customer_address || "",
  customerGst: row.customer_gst || "",
  siteName: row.site_name || "",
  date: row.date,
  items: row.items || [],
  subTotal: Number(row.sub_total || 0),
  total: Number(row.final_amount || 0),
  finalAmount: Number(row.final_amount || 0),
  totalAmount: Number(row.final_amount || 0),
  tax: Number(row.tax_amount || 0),
  discountAmount: Number(row.discount_amount || 0),
  discountPercent: Number(row.discount_percent || 0),
  amountReceived: Number(row.amount_received || 0),
  paymentStatus: row.payment_status || "paid",
  paymentMode: row.payment_method || "cash",
  paymentMethod: row.payment_method || "cash",
  status: row.status || "complete",
  notes: row.notes || "",
  billImageUrl: parsedImgs[0] || null,
  billImageUrls: parsedImgs,
  isDeleted: Boolean(row.is_deleted),
  createdAt: row.created_at,
  updatedAt: row.updated_at
  };
};

export const mapSupabasePartyToParty = (row) => {
  const rawNotes = String(row.notes || "");
  const opTagMatch = rawNotes.match(/\[OPDATE:(\d{4}-\d{2}-\d{2})\]/) || rawNotes.match(/बकाया दिनांक:\s*(\d{4}-\d{2}-\d{2})/);
  const extractedOpDate = opTagMatch ? `${opTagMatch[1]}T12:00:00+05:30` : null;
  const vilMatch = rawNotes.match(/\[VILLAGE:([^\]]+)\]/);
  const extractedVillage = vilMatch ? vilMatch[1].trim() : "";
  const cleanNotes = rawNotes
    .replace(/\[OPDATE:\d{4}-\d{2}-\d{2}\]\s*/g, "")
    .replace(/\[VILLAGE:[^\]]+\]\s*/g, "")
    .trim();
  const opBal = Number(row.opening_balance || 0);

  return {
    _id: row.id,
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    partyType: row.party_type,
    type: row.party_type,
    mobileNumber: row.mobile_number || "",
    phone: row.mobile_number || "",
    address: row.billing_address || "",
    billingAddress: row.billing_address || "",
    village: extractedVillage,
    city: extractedVillage,
    gstNumber: row.gst_number || "",
    pan: row.pan_number || "",
    openingBalance: opBal,
    openingBalanceDate: extractedOpDate || (opBal > 0 ? row.created_at : null),
    currentBalance: Number(row.current_balance || 0),
    balance: Number(row.current_balance || 0),
    creditLimit: Number(row.credit_limit || 0),
    notes: cleanNotes,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
};

export const mapSupabasePartyTxToTx = (row) => ({
  _id: row.id,
  id: row.id,
  partyId: row.party_id,
  companyId: row.company_id,
  date: row.date,
  details: row.details || "",
  debit: Number(row.debit || 0),
  credit: Number(row.credit || 0),
  amount: Number(row.debit || row.credit || 0),
  type: row.type || "manual",
  billImageUrl: (() => {
    if (!row.bill_image_url) return null;
    const s = String(row.bill_image_url).trim();
    if (s.startsWith("[")) {
      try {
        const p = JSON.parse(s);
        if (Array.isArray(p)) return p.filter(Boolean)[0] || null;
      } catch (e) {}
    }
    return s || null;
  })(),
  billImageUrls: (() => {
    if (!row.bill_image_url) return [];
    try {
      if (row.bill_image_url.startsWith("[")) {
        const p = JSON.parse(row.bill_image_url);
        if (Array.isArray(p)) return p.filter(Boolean);
      }
    } catch (e) {}
    return [row.bill_image_url];
  })(),
  createdAt: row.created_at
});

export const mapSupabaseStaffTxToTx = (row) => ({
  _id: row.id,
  id: row.id,
  staffId: row.employee_id,
  employeeId: row.employee_id,
  companyId: row.company_id,
  date: row.date,
  type: row.type || "payment",
  status: row.status || "completed",
  debit: Number(row.debit || 0),
  credit: Number(row.credit || 0),
  amount: Number(row.debit || row.credit || 0),
  notes: row.notes || "",
  isDeleted: Boolean(row.is_deleted),
  createdAt: row.created_at
});

export const mapSupabaseProductToProduct = (row) => ({
  _id: row.id,
  id: row.id,
  companyId: row.company_id,
  name: row.name,
  category: row.category || "",
  subCategory: row.sub_category || row.group_name || "",
  costPrice: Number(row.cost_price || 0),
  purchasePrice: Number(row.cost_price || 0),
  sellingPrice: Number(row.selling_price || 0),
  price: Number(row.selling_price || 0),
  wholesalePrice: Number(row.wholesale_price || 0),
  dealerPrice: Number(row.dealer_price || 0),
  gstRate: Number(row.gst_rate || 0),
  currentStock: Number(row.current_stock || 0),
  stock: Number(row.current_stock || 0),
  unit: row.unit || "pcs",
  brand: row.brand || "",
  sku: row.sku || "",
  hsnCode: row.hsn_code || "",
  barcode: row.barcode || "",
  isActive: Boolean(row.is_active),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

export const mapSupabaseExpenseToExpense = (row) => {
  let meta = {};
  let cleanDesc = row.description || "";
  const match = cleanDesc.match(/\[VB_META:([^\]]+)\]/);
  if (match) {
    try {
      meta = JSON.parse(match[1]);
      cleanDesc = cleanDesc.replace(match[0], "").trim();
    } catch (e) {}
  }

  // Heuristic fallbacks if meta is not present
  const isExplicitOperating = /बिजनेस|दुकान|सैलरी|मजदूरी|स्टाफ|Salary|ट्रांसपोर्ट|भाड़ा|बिजली बिल|ऑपरेटिंग|operating/i.test(row.category || "") ||
                              /बिजनेस|दुकान|सैलरी|मजदूरी|स्टाफ|Salary|ट्रांसपोर्ट|भाड़ा|operating/i.test(row.title || "");
  const isDrawingsCategory = !isExplicitOperating && (
    /घर खर्च|घरेलू|personal|family|राशन|किराना|सब्जी|दवाई|अस्पताल|फीस|स्कूल|कॉलेज|कपड़े|शॉपिंग|पेट्रोल|वाहन|गाड़ी|कार|सर्विसिंग|बिजली\/पानी|drawings/i.test(row.category || "") ||
    /घर खर्च|घरेलू खर्च|राशन|किराना|सब्जी|दवाई|अस्पताल|स्कूल|कॉलेज फीस|पेट्रोल|सर्विसिंग|गाड़ी|कार|drawings/i.test(row.title || "")
  );
  const isRdSavingExpense = Boolean(meta.isAutoRdExpense) || /बचत व निवेश|rd\/sip\/fd|स्वतः rd बचत किस्त|बचत rd किस्त/i.test(`${row.title || ""} ${row.category || ""}`);
  const familyMemberMatch = !isRdSavingExpense
    ? (row.title || "").match(/-\s*(Mummy|Wife|Papa|Self|Brother|Sister|Children|Family|अन्य)/i)
    : null;
  const inferredFamilyMember = familyMemberMatch ? familyMemberMatch[1] : ((isDrawingsCategory || isRdSavingExpense) ? "Self" : "");
  const inferredExpenseType = isDrawingsCategory || Boolean(familyMemberMatch) || isRdSavingExpense ? "drawings" : "operating";

  const rawMetaMember = meta.familyMember !== undefined ? String(meta.familyMember || "").trim() : inferredFamilyMember;
  const normalizedMember = /^(खुद\s*\(self\)|self\s*\(खुद\)|खुद)$/i.test(rawMetaMember) ? "Self" : rawMetaMember;

  return {
    _id: row.id,
    id: row.id,
    companyId: row.company_id,
    title: row.title || "खर्च",
    amount: Number(row.amount || 0),
    category: row.category || "General",
    date: row.date,
    description: cleanDesc,
    status: row.status || "approved",
    expenseType: meta.expenseType || inferredExpenseType,
    familyMember: normalizedMember,
    paymentMethod: meta.paymentMethod || "cash",
    transactionFlow: meta.transactionFlow || "given",
    isAutoRdExpense: Boolean(meta.isAutoRdExpense),
    savingsId: meta.savingsId || null,
    forMonth: meta.forMonth || null,
    staffId: meta.staffId || null,
    staffTransactionId: meta.staffTransactionId || null,
    offlineLocalId: meta.offlineLocalId || "",
    isDeleted: Boolean(row.is_deleted),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
};

export const mapSupabaseEmployeeToStaff = (row) => ({
  _id: row.id,
  id: row.id,
  companyId: row.company_id,
  name: row.full_name,
  fullName: row.full_name,
  mobileNumber: row.phone_number || "",
  phone: row.phone_number || "",
  position: row.designation || "Staff",
  role: row.role || "salesman",
  wageType: row.wage_type || "daily",
  dailyRate: row.wage_type === "daily" ? Number(row.salary || 0) : 0,
  monthlySalary: row.wage_type === "monthly" ? Number(row.salary || 0) : Number(row.salary || 0) * 30,
  salary: Number(row.salary || 0),
  wageAmount: Number(row.salary || 0),
  balance: Number(row.balance || 0),
  dateOfJoining: row.joining_date,
  isActive: Boolean(row.is_active),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

export const mapSupabasePurchaseToPurchase = (row) => ({
  _id: row.id,
  id: row.id,
  companyId: row.company_id,
  partyId: row.party_id,
  purchaseNumber: row.purchase_number,
  billNumber: row.purchase_number,
  date: row.date,
  items: row.items || [],
  subTotal: Number(row.sub_total || 0),
  discount: Number(row.discount_amount || 0),
  tax: Number(row.tax_amount || 0),
  finalAmount: Number(row.final_amount || 0),
  totalAmount: Number(row.final_amount || 0),
  amountPaid: Number(row.amount_paid || 0),
  paymentStatus: row.payment_status || "paid",
  paymentMethod: row.payment_method || "cash",
  supplierName: row.supplier_name || "सप्लायर",
  billImageUrl: (() => {
    if (!row.bill_image_url) return null;
    const s = String(row.bill_image_url).trim();
    if (s.startsWith("[")) {
      try {
        const p = JSON.parse(s);
        if (Array.isArray(p)) return p.filter(Boolean)[0] || null;
      } catch (e) {}
    }
    return s || null;
  })(),
  billImageUrls: (() => {
    if (!row.bill_image_url) return [];
    try {
      if (row.bill_image_url.startsWith("[")) {
        const p = JSON.parse(row.bill_image_url);
        if (Array.isArray(p)) return p.filter(Boolean);
      }
    } catch (e) {}
    return [row.bill_image_url];
  })(),
  isDeleted: Boolean(row.is_deleted),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

// ==========================================
// READ QUERIES WITH FAILSAFE FALLBACKS
// ==========================================

/**
 * 1. Fetch Bills from Supabase
 */
export const getBillsFromSupabase = async ({ companyId, search, startDate, endDate, partyId, status, page = 1, limit = 200 }) => {
  if (!isSupabaseConfigured || !companyId) return null;
  try {
    const cUuid = mongoIdToUuid(companyId);
    const buildBaseQuery = () => {
      let q = supabase
        .from("sales")
        .select("*", { count: "exact" })
        .eq("is_deleted", false)
        .eq("company_id", cUuid)
        .order("date", { ascending: false });

      if (search) {
        q = q.or(`bill_number.ilike.%${search}%,customer_name.ilike.%${search}%,customer_mobile.ilike.%${search}%`);
      }

      if (partyId) {
        q = q.eq("party_id", mongoIdToUuid(partyId));
      }

      if (status) {
        q = q.eq("status", status);
      }

      if (startDate && endDate) {
        const parseStartIST = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? new Date(`${d}T00:00:00.000+05:30`).toISOString() : new Date(d).toISOString());
        const parseEndIST = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? new Date(`${d}T23:59:59.999+05:30`).toISOString() : new Date(d).toISOString());
        q = q.gte("date", parseStartIST(startDate)).lte("date", parseEndIST(endDate));
      }
      return q;
    };

    const limitNum = limit === "all" ? 50000 : (parseInt(limit) || 200);
    const pageNum = Math.max(1, parseInt(page) || 1);
    const from = (pageNum - 1) * limitNum;

    let allRows = [];
    let totalCount = 0;
    let offset = from;
    const targetEnd = from + limitNum - 1;
    while (offset <= targetEnd) {
      const batchEnd = Math.min(targetEnd, offset + 999);
      const { data, count, error } = await executeSupabaseQuery(() =>
        buildBaseQuery().range(offset, batchEnd)
      );
      if (error) {
        console.warn("[Supabase Read] getBills error:", error.message);
        return null;
      }
      if (offset === from) totalCount = count || 0;
      if (!Array.isArray(data) || data.length === 0) break;
      allRows.push(...data);
      if (data.length < (batchEnd - offset + 1)) break;
      offset = batchEnd + 1;
    }

    return {
      bills: allRows.map(mapSupabaseSalesToBill),
      total: totalCount || allRows.length,
      page: pageNum,
      pages: Math.ceil((totalCount || allRows.length) / limitNum) || 1
    };
  } catch (err) {
    console.warn("[Supabase Read] getBills exception:", err.message);
    return null;
  }
};

/**
 * 2. Fetch Single Bill by ID or Bill Number
 */
export const getBillByIdFromSupabase = async (idOrNumber, companyId) => {
  if (!isSupabaseConfigured || !idOrNumber) return null;
  try {
    const cUuid = companyId ? mongoIdToUuid(companyId) : null;
    let q = supabase.from("sales").select("*").eq("is_deleted", false);

    if (cUuid) q = q.eq("company_id", cUuid);

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(idOrNumber));
    if (isUuid) {
      q = q.eq("id", idOrNumber);
    } else {
      const generatedUuid = mongoIdToUuid(idOrNumber);
      q = q.or(`id.eq.${generatedUuid},bill_number.eq.${idOrNumber}`);
    }

    const { data, error } = await q.limit(1).maybeSingle();
    if (error || !data) return null;
    return mapSupabaseSalesToBill(data);
  } catch (err) {
    return null;
  }
};

/**
 * 3. Fetch Parties from Supabase
 */
export const getPartiesFromSupabase = async ({ companyId, search, partyType }) => {
  if (!isSupabaseConfigured || !companyId) return null;
  try {
    const cUuid = mongoIdToUuid(companyId);
    const buildQuery = () => {
      let q = supabase
        .from("parties")
        .select("*")
        .eq("company_id", cUuid)
        .eq("is_active", true)
        .order("name", { ascending: true });

      if (partyType && partyType !== "both") {
        q = q.or(`party_type.eq.${partyType},party_type.eq.both`);
      }

      if (search) {
        q = q.or(`name.ilike.%${search}%,mobile_number.ilike.%${search}%,billing_address.ilike.%${search}%,notes.ilike.%${search}%`);
      }
      return q;
    };

    const { data, error } = await fetchAllSupabasePages(buildQuery);
    if (error) {
      console.warn("[Supabase Read] getParties error:", error.message);
      return null;
    }

    return (data || []).map(mapSupabasePartyToParty);
  } catch (err) {
    console.warn("[Supabase Read] getParties exception:", err.message);
    return null;
  }
};

/**
 * 4. Fetch Party by ID from Supabase
 */
export const getPartyByIdFromSupabase = async (partyId, companyId) => {
  if (!isSupabaseConfigured || !partyId) return null;
  try {
    const pUuid = mongoIdToUuid(partyId);
    const cUuid = companyId ? mongoIdToUuid(companyId) : null;
    let q = supabase.from("parties").select("*").eq("id", pUuid);
    if (cUuid) q = q.eq("company_id", cUuid);

    const { data, error } = await q.limit(1).maybeSingle();
    if (error || !data) return null;
    return mapSupabasePartyToParty(data);
  } catch (err) {
    return null;
  }
};

/**
 * 5. Fetch Party Statement / Transactions from Supabase
 */
export const getPartyTransactionsFromSupabase = async ({ partyId, companyId, startDate, endDate }) => {
  if (!isSupabaseConfigured || !partyId) return null;
  try {
    const pUuid = mongoIdToUuid(partyId);
    const buildQuery = () => {
      let q = supabase
        .from("party_transactions")
        .select("*")
        .eq("party_id", pUuid)
        .order("date", { ascending: true });

      if (companyId) {
        q = q.eq("company_id", mongoIdToUuid(companyId));
      }

      if (startDate && endDate) {
        const parseStartIST = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? new Date(`${d}T00:00:00.000+05:30`).toISOString() : new Date(d).toISOString());
        const parseEndIST = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? new Date(`${d}T23:59:59.999+05:30`).toISOString() : new Date(d).toISOString());
        q = q.gte("date", parseStartIST(startDate)).lte("date", parseEndIST(endDate));
      }
      return q;
    };

    const { data, error } = await fetchAllSupabasePages(buildQuery);
    if (error) {
      console.warn("[Supabase Read] getPartyTransactions error:", error.message);
      return null;
    }

    return (data || []).map(mapSupabasePartyTxToTx);
  } catch (err) {
    console.warn("[Supabase Read] getPartyTransactions exception:", err.message);
    return null;
  }
};

/**
 * 6. Fetch Expenses from Supabase
 */
export const getExpensesFromSupabase = async ({ companyId, category, expenseType, familyMember, startDate, endDate, limit = 200 }) => {
  if (!isSupabaseConfigured || !companyId) return null;
  try {
    const cUuid = mongoIdToUuid(companyId);
    const buildQuery = () => {
      let q = supabase
        .from("expenses")
        .select("*")
        .eq("is_deleted", false)
        .eq("company_id", cUuid)
        .order("date", { ascending: false });

      if (category && category !== "all") {
        q = q.eq("category", category);
      }

      if (startDate && endDate) {
        const parseStartIST = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? new Date(`${d}T00:00:00.000+05:30`).toISOString() : new Date(d).toISOString());
        const parseEndIST = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? new Date(`${d}T23:59:59.999+05:30`).toISOString() : new Date(d).toISOString());
        q = q.gte("date", parseStartIST(startDate)).lte("date", parseEndIST(endDate));
      }
      return q;
    };

    const maxExpRows = (!limit || limit === "all") ? null : (parseInt(limit) || 200);
    const { data, error } = await fetchAllSupabasePages(buildQuery, maxExpRows);
    if (error) {
      console.warn("[Supabase Read] getExpenses error:", error.message);
      return null;
    }

    let mapped = (data || []).map(mapSupabaseExpenseToExpense);

    if (expenseType && expenseType !== "all") {
      mapped = mapped.filter(e => e.expenseType === expenseType);
    }
    if (familyMember && familyMember !== "all") {
      mapped = mapped.filter(e => e.familyMember === familyMember);
    }

    return mapped;
  } catch (err) {
    console.warn("[Supabase Read] getExpenses exception:", err.message);
    return null;
  }
};

/**
 * 7. Fetch Staff List from Supabase
 */
export const getStaffFromSupabase = async ({ companyId }) => {
  if (!isSupabaseConfigured || !companyId) return null;
  try {
    const cUuid = mongoIdToUuid(companyId);
    const { data, error } = await supabase
      .from("employees")
      .select("*")
      .eq("company_id", cUuid)
      .eq("is_active", true)
      .order("full_name", { ascending: true });

    if (error) {
      console.warn("[Supabase Read] getStaff error:", error.message);
      return null;
    }

    return (data || []).map(mapSupabaseEmployeeToStaff);
  } catch (err) {
    console.warn("[Supabase Read] getStaff exception:", err.message);
    return null;
  }
};

/**
 * 8. Fetch Purchases from Supabase
 */
export const getPurchasesFromSupabase = async ({ companyId, limit = 200 }) => {
  if (!isSupabaseConfigured || !companyId) return null;
  try {
    const cUuid = mongoIdToUuid(companyId);
    const buildQuery = () => supabase
      .from("purchases")
      .select("*")
      .eq("is_deleted", false)
      .eq("company_id", cUuid)
      .order("date", { ascending: false });

    const maxPurchRows = (!limit || limit === "all") ? null : (parseInt(limit) || 200);
    const { data, error } = await fetchAllSupabasePages(buildQuery, maxPurchRows);
    if (error) {
      console.warn("[Supabase Read] getPurchases error:", error.message);
      return null;
    }

    return (data || []).map(mapSupabasePurchaseToPurchase);
  } catch (err) {
    console.warn("[Supabase Read] getPurchases exception:", err.message);
    return null;
  }
};

/**
 * 9. Fetch Single Purchase by ID
 */
export const getPurchaseByIdFromSupabase = async (id, companyId) => {
  if (!isSupabaseConfigured || !id) return null;
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id));
    const targetUuid = isUuid ? id : mongoIdToUuid(id);
    let q = supabase.from("purchases").select("*").eq("id", targetUuid).eq("is_deleted", false);
    if (companyId) {
      q = q.eq("company_id", mongoIdToUuid(companyId));
    }
    const { data, error } = await q.maybeSingle();
    if (error || !data) return null;
    return mapSupabasePurchaseToPurchase(data);
  } catch (err) {
    return null;
  }
};

/**
 * 10. Fetch Single Expense by ID
 */
export const getExpenseByIdFromSupabase = async (id, companyId) => {
  if (!isSupabaseConfigured || !id) return null;
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id));
    const targetUuid = isUuid ? id : mongoIdToUuid(id);
    let q = supabase.from("expenses").select("*").eq("id", targetUuid).eq("is_deleted", false);
    if (companyId) {
      q = q.eq("company_id", mongoIdToUuid(companyId));
    }
    const { data, error } = await q.maybeSingle();
    if (error || !data) return null;
    return mapSupabaseExpenseToExpense(data);
  } catch (err) {
    return null;
  }
};

/**
 * 11. Fetch Single Staff by ID
 */
export const getStaffByIdFromSupabase = async (id, companyId) => {
  if (!isSupabaseConfigured || !id) return null;
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id));
    const targetUuid = isUuid ? id : mongoIdToUuid(id);
    let q = supabase.from("employees").select("*").eq("id", targetUuid);
    if (companyId) {
      q = q.eq("company_id", mongoIdToUuid(companyId));
    }
    const { data, error } = await q.maybeSingle();
    if (error || !data) return null;
    return mapSupabaseEmployeeToStaff(data);
  } catch (err) {
    return null;
  }
};

/**
 * 12. Fetch Staff Transactions (Statement) from Supabase
 */
export const getStaffTransactionsFromSupabase = async ({ staffId, companyId }) => {
  if (!isSupabaseConfigured) return null;
  try {
    let q = supabase.from("staff_transactions").select("*").eq("is_deleted", false).order("date", { ascending: false });
    if (companyId) {
      q = q.eq("company_id", mongoIdToUuid(companyId));
    }
    if (staffId) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(staffId));
      q = q.eq("employee_id", isUuid ? staffId : mongoIdToUuid(staffId));
    }
    const { data, error } = await executeSupabaseQuery(() => q);
    if (error || !data) return null;
    return data.map(mapSupabaseStaffTxToTx);
  } catch (err) {
    return null;
  }
};

/**
 * 13. Fetch Products from Supabase
 */
export const getProductsFromSupabase = async ({ companyId, category, search, limit = "all" }) => {
  if (!isSupabaseConfigured || !companyId) return null;
  try {
    const cUuid = mongoIdToUuid(companyId);
    const buildQuery = () => {
      let q = supabase
        .from("products")
        .select("*")
        .eq("company_id", cUuid)
        .eq("is_active", true)
        .order("created_at", { ascending: false });

      if (category && category !== "all") {
        q = q.eq("category", category);
      }
      if (search) {
        q = q.or(`name.ilike.%${search}%,barcode.ilike.%${search}%,brand.ilike.%${search}%`);
      }
      return q;
    };

    const maxProductRows = (!limit || limit === "all") ? null : (parseInt(limit) || null);
    const { data, error } = await fetchAllSupabasePages(buildQuery, maxProductRows);
    if (error) {
      console.warn("[Supabase Read] getProducts error:", error.message);
      return null;
    }
    return (data || []).map(mapSupabaseProductToProduct);
  } catch (err) {
    console.warn("[Supabase Read] getProducts exception:", err.message);
    return null;
  }
};

/**
 * 14. Fetch Single Product by ID
 */
export const getProductByIdFromSupabase = async (id, companyId) => {
  if (!isSupabaseConfigured || !id) return null;
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id));
    const targetUuid = isUuid ? id : mongoIdToUuid(id);
    let q = supabase.from("products").select("*").eq("id", targetUuid);
    if (companyId) {
      q = q.eq("company_id", mongoIdToUuid(companyId));
    }
    const { data, error } = await q.maybeSingle();
    if (error || !data) return null;
    return mapSupabaseProductToProduct(data);
  } catch (err) {
    return null;
  }
};

export const mapSupabaseCompanyToCompany = (row) => {
  const bTypes = Array.isArray(row.business_type)
    ? row.business_type
    : typeof row.business_type === "string" && row.business_type.trim()
      ? row.business_type.split(",").map((s) => s.trim()).filter(Boolean)
      : [row.industry_type || "general"];
  const vbMeta = row.whatsapp_settings?._vbMeta || {};
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    legalName: vbMeta.legalName || "",
    tradeName: vbMeta.tradeName || "",
    email: row.email || "",
    phone: row.phone_number || "",
    address: row.address || "",
    gstNumber: row.gst_number || "",
    panNumber: row.pan_number || "",
    upiId: row.upi_id || "",
    businessType: bTypes,
    industryType: row.industry_type || "",
    modulesEnabled: Array.isArray(vbMeta.modulesEnabled) ? vbMeta.modulesEnabled : [],
    gstType: row.gst_type || "regular",
    ownershipType: row.ownership_type || "Proprietorship",
    enableGst: row.enable_gst !== false,
    website: row.website || "",
    businessDescription: row.business_description || "",
    bankName: row.bank_name || "",
    accountName: row.account_name || "",
    accountNumber: row.account_number || "",
    ifscCode: row.ifsc_code || "",
    caName: row.ca_name || "",
    caPhone: row.ca_phone || "",
    invoiceThemeColor: row.invoice_theme_color || "#007bff",
    invoiceTemplateType: row.invoice_template_type || "classic",
    theme: row.theme || "light",
    logo: row.logo_base64 || row.logo_url || "",
    isActive: row.is_active !== false,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
};

export const getCompaniesFromSupabase = async ({ email } = {}) => {
  if (!isSupabaseConfigured) return null;
  try {
    let q = supabase.from("companies").select("*").eq("is_active", true).order("created_at", { ascending: false });
    if (email) {
      q = q.ilike("email", email);
    }
    const { data, error } = await executeSupabaseQuery(() => q);
    if (error || !data) return null;
    return data.map(mapSupabaseCompanyToCompany);
  } catch (err) {
    return null;
  }
};

export const getCompanyByIdFromSupabase = async (id) => {
  if (!isSupabaseConfigured || !id) return null;
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id));
    const targetUuid = isUuid ? id : mongoIdToUuid(id);
    const { data, error } = await supabase.from("companies").select("*").eq("id", targetUuid).maybeSingle();
    if (error || !data) return null;
    return mapSupabaseCompanyToCompany(data);
  } catch (err) {
    return null;
  }
};

export const mapSupabaseQuotationToQuotation = (row) => {
  let meta = {};
  let cleanNotes = String(row.notes || "");
  const mMatch = cleanNotes.match(/^\[VB_QMETA:([^\]]+)\]\s*(.*)$/s);
  if (mMatch) {
    try {
      meta = JSON.parse(mMatch[1]) || {};
      cleanNotes = mMatch[2] || "";
    } catch (e) {}
  }
  return {
    _id: meta.mongoId || row.id,
    id: row.id,
    companyId: row.company_id,
    partyId: row.party_id,
    quotationNumber: row.quotation_number,
    customerName: meta.customerName || "ग्राहक",
    customerPhone: meta.customerPhone || "",
    customerAddress: meta.customerAddress || "",
    quotationImages: Array.isArray(meta.quotationImages) ? meta.quotationImages : [],
    followUpStatus: meta.followUpStatus || undefined,
    followUpDate: meta.followUpDate || undefined,
    convertedBillId: meta.convertedBillId || undefined,
    date: row.date,
    items: Array.isArray(row.items) ? row.items : [],
    subTotal: Number(row.sub_total || 0),
    taxAmount: Number(row.tax_amount || 0),
    totalAmount: Number(row.total_amount || 0),
    status: row.status || "draft",
    validUntil: row.validity_date || null,
    notes: cleanNotes,
    isDeleted: Boolean(meta.isDeleted || row.status === "deleted"),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
};

export const getQuotationsFromSupabase = async ({ companyId }) => {
  if (!isSupabaseConfigured || !companyId) return null;
  try {
    const cUuid = mongoIdToUuid(companyId);
    const { data, error } = await fetchAllSupabasePages(() =>
      supabase.from("quotations").select("*").eq("company_id", cUuid).order("created_at", { ascending: false })
    );
    if (error || !data) return null;
    return data.map(mapSupabaseQuotationToQuotation).filter((q) => !q.isDeleted);
  } catch (err) {
    return null;
  }
};

export const getQuotationByIdFromSupabase = async (id, companyId) => {
  if (!isSupabaseConfigured || !id) return null;
  try {
    const qUuid = mongoIdToUuid(id);
    let q = supabase.from("quotations").select("*").eq("id", qUuid);
    if (companyId) {
      q = q.eq("company_id", mongoIdToUuid(companyId));
    }
    const { data, error } = await q.maybeSingle();
    if (error || !data) return null;
    const mapped = mapSupabaseQuotationToQuotation(data);
    return mapped.isDeleted ? null : mapped;
  } catch (err) {
    return null;
  }
};

export default {
  getBillsFromSupabase,
  getBillByIdFromSupabase,
  getPartiesFromSupabase,
  getPartyByIdFromSupabase,
  getPartyTransactionsFromSupabase,
  getExpensesFromSupabase,
  getExpenseByIdFromSupabase,
  getStaffFromSupabase,
  getStaffByIdFromSupabase,
  getStaffTransactionsFromSupabase,
  getPurchasesFromSupabase,
  getPurchaseByIdFromSupabase,
  getProductsFromSupabase,
  getProductByIdFromSupabase,
  getCompaniesFromSupabase,
  getCompanyByIdFromSupabase,
  getQuotationsFromSupabase,
  getQuotationByIdFromSupabase
};
