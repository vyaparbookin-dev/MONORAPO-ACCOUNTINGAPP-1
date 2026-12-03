import Bill from "../model/bill.js";
import Purchase from "../model/purchase.js";
import Company from "../model/company.js";

const MODULE_KEYWORDS = {
  restaurant: ["restaurant", "cafe", "food", "dine", "dhaba", "bakery", "sweet", "canteen"],
  hardware: ["hardwareelectrical", "hardware", "electrical", "paint", "sanitary", "plywood", "building", "steel", "tile", "marble", "cement", "tmt", "pipe", "plumbing"],
  gamezone: ["gamezone", "arcade", "gaming", "bowling", "vr", "trampoline"],
  supermarket: ["supermarket", "grocery", "kirana", "fmcg", "provisions", "retail"],
  electronics: ["electronics", "mobile", "computer", "appliance", "cctv"],
  garments: ["garments", "fashion", "textile", "cloth", "footwear", "shoe", "apparel", "boutique", "saree", "readymade"],
  banquet: ["banquet", "events", "hotel", "wedding", "party hall", "resort"],
  pharma: ["pharma", "healthcare", "medical", "chemist", "medicine", "drug"],
  service: ["salon", "spa", "beauty", "parlour", "service", "consultant"],
  general: ["general", "trading", "wholesale", "distribution", "core", "multi-industry"],
};

const getCompanyModuleList = (company) => {
  const direct = Array.isArray(company?.modulesEnabled)
    ? company.modulesEnabled
    : Array.isArray(company?.activeModules)
      ? company.activeModules
      : Array.isArray(company?.linkedModules)
        ? company.linkedModules
        : [];
  const normalized = direct.map((m) => String(m || "").trim().toLowerCase()).filter(Boolean);
  if (normalized.length > 0) return [...new Set(normalized)];

  const rawText = [
    typeof company?.industryType === "string" ? company.industryType : company?.industryType?.name || "",
    Array.isArray(company?.businessType) ? company.businessType.join(" ") : company?.businessType || "",
    company?.businessDescription || "",
  ].join(" ").toLowerCase();

  return Object.entries(MODULE_KEYWORDS)
    .filter(([, aliases]) => aliases.some((a) => rawText.includes(a)))
    .map(([id]) => id);
};

const buildISTMonthRange = (month, year) => {
  const m = Number(month);
  const y = Number(year);
  const mm = String(m).padStart(2, "0");
  const lastDay = new Date(y, m, 0).getDate();
  const dd = String(lastDay).padStart(2, "0");
  return {
    $gte: new Date(`${y}-${mm}-01T00:00:00.000+05:30`),
    $lte: new Date(`${y}-${mm}-${dd}T23:59:59.999+05:30`),
  };
};

const getStateCodeFromGstin = (gstin) => {
  const clean = String(gstin || "").trim();
  return /^\d{2}/.test(clean) ? clean.slice(0, 2) : "";
};

export const getGstReport = async (req, res) => {
  try {
    const { companyId } = req;
    const { month, year } = req.query;

    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });

    let company = null;
    try {
      if (/^[0-9a-fA-F]{24}$/.test(String(companyId))) {
        company = await Company.findById(companyId).lean();
      }
    } catch {}
    const companyStateCode = getStateCodeFromGstin(company?.gstNumber);
    const gstType = String(company?.gstType || "regular").toLowerCase();
    const mods = getCompanyModuleList(company);
    const isPureNoItcRestaurant =
      mods.includes("restaurant") &&
      !mods.includes("gamezone") &&
      !mods.includes("banquet") &&
      !mods.includes("hardware") &&
      !mods.includes("supermarket") &&
      !mods.includes("electronics") &&
      !mods.includes("garments") &&
      !mods.includes("general");

    const filterDate = {};
    const parsedMonth = Number(month);
    const parsedYear = Number(year);
    if (parsedMonth >= 1 && parsedMonth <= 12 && parsedYear >= 2000) {
      filterDate.date = buildISTMonthRange(parsedMonth, parsedYear);
    } else if (parsedYear >= 2000 && String(month || "").toLowerCase() === "all") {
      filterDate.date = {
        $gte: new Date(`${parsedYear}-01-01T00:00:00.000+05:30`),
        $lte: new Date(`${parsedYear}-12-31T23:59:59.999+05:30`),
      };
    }

    // 1. Fetch Sales (GSTR-1 Outward Supplies)
    const sales = await Bill.find({
      companyId,
      ...filterDate,
      isDeleted: { $ne: true },
      status: { $ne: "cancelled" },
    }).populate("partyId", "gstNumber state");

    const gstr1 = {
      b2b: [],
      b2c: [],
      totalTaxable: 0,
      totalGst: 0,
      totalCgst: 0,
      totalSgst: 0,
      totalIgst: 0,
    };

    sales.forEach((bill) => {
      const partyGstin = (bill.partyId?.gstNumber || bill.customerGst || "").trim();
      const isB2B = Boolean(partyGstin);
      const gst = Number(bill.tax || 0);
      const finalAmt = Number(bill.finalAmount ?? bill.total ?? 0);
      // Taxable value excludes tax, freight and labor unless explicitly summed in bill.total
      const taxable = bill.total > 0
        ? Math.max(0, Number(bill.total) - Number(bill.discountAmount || 0))
        : Math.max(0, finalAmt - gst);

      const buyerState = getStateCodeFromGstin(partyGstin);
      const isInterState = Boolean(companyStateCode && buyerState && companyStateCode !== buyerState);
      const cgst = isInterState ? 0 : +(gst / 2).toFixed(2);
      const sgst = isInterState ? 0 : +(gst / 2).toFixed(2);
      const igst = isInterState ? +gst.toFixed(2) : 0;

      gstr1.totalTaxable += taxable;
      gstr1.totalGst += gst;
      gstr1.totalCgst += cgst;
      gstr1.totalSgst += sgst;
      gstr1.totalIgst += igst;

      const record = {
        invoiceNo: bill.billNumber,
        date: bill.date || bill.createdAt,
        customer: bill.customerName,
        gstin: isB2B ? partyGstin : "N/A",
        taxableValue: +taxable.toFixed(2),
        cgst,
        sgst,
        igst,
        gstAmount: +gst.toFixed(2),
        totalValue: +finalAmt.toFixed(2),
      };

      if (isB2B) gstr1.b2b.push(record);
      else gstr1.b2c.push(record);
    });

    // 2. Fetch Purchases (GSTR-2 Inward Supplies & ITC Eligibility)
    const purchases = await Purchase.find({
      companyId,
      ...filterDate,
      isDeleted: { $ne: true },
    }).populate("partyId", "name gstNumber");

    const gstr2 = {
      b2b: [],
      totalTaxable: 0,
      totalGst: 0,
      eligibleItc: 0,
      blockedItc: 0,
      totalCgst: 0,
      totalSgst: 0,
      totalIgst: 0,
    };

    purchases.forEach((pur) => {
      const supplierGstin = (pur.partyId?.gstNumber || "").trim();
      const taxable = Number(pur.totalAmount ?? 0);
      // Prefer explicit pur.tax; fall back only if vendorFreight wasn't what increased finalAmount
      const explicitTax = Number(pur.tax || 0);
      const nonTaxAdditions = Number(pur.vendorFreight || 0);
      const gst = explicitTax > 0
        ? explicitTax
        : Math.max(0, Number(pur.finalAmount || 0) - taxable - nonTaxAdditions);

      const sellerState = getStateCodeFromGstin(supplierGstin);
      const isInterState = Boolean(companyStateCode && sellerState && companyStateCode !== sellerState);
      const cgst = isInterState ? 0 : +(gst / 2).toFixed(2);
      const sgst = isInterState ? 0 : +(gst / 2).toFixed(2);
      const igst = isInterState ? +gst.toFixed(2) : 0;

      // Determine ITC Eligibility under CGST Act (Composition, Unregistered, Restaurant 5% No-ITC Sec 17(5)/Notif 11/2017)
      let itcStatus = "ELIGIBLE";
      let blockReason = "";
      if (gstType === "composition") {
        itcStatus = "BLOCKED";
        blockReason = "Composition Dealer (No ITC allowed)";
      } else if (!supplierGstin || supplierGstin === "N/A") {
        itcStatus = "BLOCKED";
        blockReason = "Unregistered Supplier (No B2B Tax Invoice)";
      } else if (pur.itcEligible === false || String(pur.vertical || "").toLowerCase() === "restaurant" || isPureNoItcRestaurant) {
        itcStatus = "BLOCKED";
        blockReason = "Restaurant 5% (No-ITC Scheme) / Blocked u/s 17(5)";
      }

      gstr2.totalTaxable += taxable;
      gstr2.totalGst += gst;
      gstr2.totalCgst += cgst;
      gstr2.totalSgst += sgst;
      gstr2.totalIgst += igst;
      if (itcStatus === "ELIGIBLE") {
        gstr2.eligibleItc += gst;
      } else {
        gstr2.blockedItc += gst;
      }

      gstr2.b2b.push({
        invoiceNo: pur.purchaseNumber,
        date: pur.date || pur.createdAt,
        supplier: pur.supplierName || pur.partyId?.name || "Supplier",
        gstin: supplierGstin || "N/A",
        taxableValue: +taxable.toFixed(2),
        cgst,
        sgst,
        igst,
        gstAmount: +gst.toFixed(2),
        totalValue: Number(pur.finalAmount || 0),
        itcStatus,
        blockReason,
      });
    });

    // 3. GSTR-3B Summary (Section 49(4) Common Electronic Credit Ledger pool utilization)
    const rawNet = +(gstr1.totalGst - gstr2.eligibleItc).toFixed(2);
    const gstr3b = {
      outwardTaxable: +gstr1.totalTaxable.toFixed(2),
      outwardGst: +gstr1.totalGst.toFixed(2),
      outwardCgst: +gstr1.totalCgst.toFixed(2),
      outwardSgst: +gstr1.totalSgst.toFixed(2),
      outwardIgst: +gstr1.totalIgst.toFixed(2),
      inwardTaxable: +gstr2.totalTaxable.toFixed(2),
      inwardGst: +gstr2.totalGst.toFixed(2),
      eligibleItc: +gstr2.eligibleItc.toFixed(2),
      blockedItc: +gstr2.blockedItc.toFixed(2),
      netGstPayable: rawNet,
      cashPayable: Math.max(0, rawNet),
      itcCarryForward: rawNet < 0 ? Math.abs(rawNet) : 0,
      hasMixedRestaurantAndTaxable: mods.includes("restaurant") && mods.some((m) => ["gamezone", "hardware", "banquet", "supermarket", "electronics", "garments", "general"].includes(m)),
    };

    res.status(200).json({ success: true, data: { gstr1, gstr2, gstr3b } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const verifyGstin = async (req, res) => {
  try {
    const { gstin } = req.body;
    res.status(200).json({
      success: true,
      gstin: String(gstin || "").toUpperCase(),
      message: "GST Verification API is ready. Requires Sandbox/ClearTax API Key to fetch real data.",
      mockStatus: "Active",
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
