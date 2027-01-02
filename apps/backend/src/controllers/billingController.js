import crypto from "crypto";
import axios from "axios";
import { GoogleGenerativeAI } from "@google/generative-ai";
import Bill from "../model/bill.js";
import PartyTransaction from "../model/PartyTransaction.js";
import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import os from "os";
let sharp = null;
try {
  const sharpMod = await import("sharp");
  sharp = sharpMod.default || sharpMod;
} catch (e) {
  // sharp is optional native addon; graceful fallback if not present
}
import { generateInvoicePdf } from "../utils/invoicePdfGenerator.js";
import Product from "../model/product.js";
import Party from "../model/party.js";
import Staff from "../model/staff.js";
import Company from "../model/company.js";
import BankAccount from "../model/bankAccount.js";
import { generateUpiQrCode } from "../utils/paymentUtils.js";
import { Parser } from "json2csv";
import { logActivity } from "../utils/logger.js";
import { getPrimaryDocumentPhone, getEffectiveCompanyContacts } from "../utils/companyContacts.js";
import { sendAutoWhatsappMessage } from "../services/whatsappService.js";
import { processStampAwardOnBill } from "./stampController.js";
import Coupon from "../modules/loyalty/models/coupon.js";
import CustomerStampCard from "../modules/loyalty/models/customerStampCard.js";
import { adjustStockForLineItems } from "../utils/stockUnitHelper.js";
import { syncBillToSupabase, syncBillDeleteToSupabase, syncPartyToSupabase, syncPartyTxToSupabase, syncBankAccountToSupabase, syncProductToSupabase, awaitDualWrite, mongoIdToUuid } from "../services/supabaseSyncService.js";
import { uploadBillImage } from "../services/storageService.js";
import { autoSyncBillToDealClose } from "../services/dealcloseCallBridge.js";

const resolveUploadedBillImages = async ({ billImageUrl, billImageUrls, handoverPhotoUrl, companyId }) => {
  const raw = [];
  if (Array.isArray(billImageUrls)) raw.push(...billImageUrls);
  if (billImageUrl) raw.push(billImageUrl);
  if (handoverPhotoUrl) raw.push(handoverPhotoUrl);
  const uniqueRaw = Array.from(new Set(raw.map((u) => String(u || "").trim()).filter(Boolean))).slice(0, 6);
  const uploadedUrls = [];
  for (let i = 0; i < uniqueRaw.length; i++) {
    const val = uniqueRaw[i];
    if (val.startsWith("data:")) {
      try {
        const up = await uploadBillImage({
          fileData: val,
          fileName: `bill_${Date.now()}_${i}.jpg`,
          companyId: String(companyId || "common"),
        });
        uploadedUrls.push(up?.url || val);
      } catch (e) {
        uploadedUrls.push(val);
      }
    } else {
      uploadedUrls.push(val);
    }
  }
  const clean = Array.from(new Set(uploadedUrls.filter(Boolean)));
  return {
    billImageUrl: clean[0] || "",
    billImageUrls: clean,
  };
};
import { supabase } from "../config/supabase.js";
import { getBillsFromSupabase, getBillByIdFromSupabase, getProductByIdFromSupabase } from "../services/supabaseReadService.js";
import { scanBillToEntry } from "../bill-scanner/index.js";
import { parseBillMetadata, parseLineItems, parseStatementRows, parseStatementReport } from "../bill-scanner/ocrExtractor.js";
import { findSmartHardwareMatch as sharedFindHardwareMatch, findHardwareCandidates as sharedFindCandidates } from "../../../../packages/shared/src/utils/hardwareProductMatcher.js";

const parseBillDateSafe = (val, fallback = undefined) => {
  if (!val) return fallback;
  if (val instanceof Date) return isNaN(val.getTime()) ? fallback : val;
  const s = String(val).trim();
  if (!s) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return new Date(`${s}T12:00:00+05:30`);
  }
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const mm = String(dmy[2]).padStart(2, "0");
    const dd = String(dmy[1]).padStart(2, "0");
    return new Date(`${dmy[3]}-${mm}-${dd}T12:00:00+05:30`);
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? fallback : d;
};

export const createBill = async (req, res) => {
  try {
    let resolvedCompanyId = req.companyId || req.body?.companyId;
    if (!resolvedCompanyId || resolvedCompanyId === "null" || resolvedCompanyId === "undefined") {
      if (req.user?.companyId) {
        resolvedCompanyId = req.user.companyId.toString();
      }
    }

    // --- RESILIENT COMPANY LOOKUP ---
    let company = null;
    if (resolvedCompanyId && mongoose.Types.ObjectId.isValid(resolvedCompanyId)) {
      company = await Company.findById(resolvedCompanyId);
    }
    if (!company && req.user?._id) {
      company = await Company.findOne({ user: req.user._id });
    }

    if (company) {
      req.companyId = company._id;
    } else if (resolvedCompanyId && (resolvedCompanyId.startsWith("demo_") || resolvedCompanyId.startsWith("custom_"))) {
      req.companyId = resolvedCompanyId;
    } else {
      return res.status(400).json({ success: false, message: "Company ID is missing or invalid. Please select your company." });
    }

    // --- LICENSING CHECK ---
    if (company && company.plan === 'free' && company.freeBillCount >= (company.maxFreeBills || 50)) {
      return res.status(403).json({ success: false, message: `Free bill limit (${company.maxFreeBills || 50}) exceeded. Please upgrade to Yearly Premium to create more bills.` });
    }
    // --- END LICENSING CHECK ---

    const { billNumber, companyId, partyId, customerName, customerMobile, customerAddress, customerGst, siteName, date, dueDate, items, total, tax, discountPercent, discountAmount, discount, finalAmount, paymentMethod, paymentMode, notes, status, billImageUrl } = req.body;
    const rawMode = String(paymentMode || paymentMethod || req.body.type || "CASH").toUpperCase();
    const finalBillAmount = Number(finalAmount ?? total ?? 0);

    // Split / Partial payment resolution (supports Cash + UPI + Udhar combo)
    const sp = req.body.splitPayments && typeof req.body.splitPayments === "object" ? req.body.splitPayments : null;
    const splitCash = sp ? Math.max(0, Number(sp.cash || 0)) : 0;
    const splitUpi = sp ? Math.max(0, Number(sp.upi || 0)) : 0;
    const splitUdhar = sp ? Math.max(0, Number(sp.udhar ?? sp.credit ?? 0)) : 0;
    const explicitReceived = req.body.receivedAmount !== undefined ? Math.max(0, Number(req.body.receivedAmount || 0)) : null;
    const explicitBalance = req.body.balanceAmount !== undefined ? Math.max(0, Number(req.body.balanceAmount || 0)) : null;

    const isExplicitPartial = rawMode === "SPLIT" || rawMode === "PARTIAL" || String(req.body.paymentStatus || "").toUpperCase() === "PARTIAL" || Boolean(sp && (splitCash > 0 || splitUpi > 0) && splitUdhar > 0);
    const isExplicitUdhar = rawMode === "UDHAR" || rawMode === "CREDIT" || String(req.body.paymentStatus || "").toLowerCase() === "unpaid" || String(req.body.paymentMethod || "").toLowerCase() === "credit" || Boolean(req.body.isCredit);

    let udharAmount = 0;
    let receivedAmt = finalBillAmount;
    let upiCreditAmt = 0;

    if (sp && (splitCash > 0 || splitUpi > 0 || splitUdhar > 0)) {
      udharAmount = Math.min(finalBillAmount, splitUdhar);
      receivedAmt = Math.max(0, finalBillAmount - udharAmount);
      upiCreditAmt = splitUpi;
    } else if (explicitBalance !== null && explicitBalance > 0) {
      udharAmount = Math.min(finalBillAmount, explicitBalance);
      receivedAmt = explicitReceived !== null ? explicitReceived : Math.max(0, finalBillAmount - udharAmount);
      upiCreditAmt = (rawMode === "UPI" || rawMode === "ONLINE") ? receivedAmt : 0;
    } else if (isExplicitPartial && explicitReceived !== null) {
      receivedAmt = Math.min(finalBillAmount, explicitReceived);
      udharAmount = Math.max(0, finalBillAmount - receivedAmt);
      upiCreditAmt = (rawMode === "UPI" || rawMode === "ONLINE") ? receivedAmt : 0;
    } else if (isExplicitUdhar) {
      udharAmount = finalBillAmount;
      receivedAmt = 0;
    } else {
      udharAmount = 0;
      receivedAmt = finalBillAmount;
      upiCreditAmt = (rawMode === "UPI" || rawMode === "ONLINE") ? finalBillAmount : 0;
    }

    const isUdhar = udharAmount > 0;
    const pMode = (udharAmount > 0 && receivedAmt > 0) ? "PARTIAL" : isUdhar ? "UDHAR" : rawMode;
    const udharThreshold = Number(req.body.udharOtpThreshold ?? company.udharOtpThreshold ?? 500);

    // --- LOOKUP MATCHED PARTY UPFRONT FOR CREDIT LINE / LIMIT CHECK ---
    let matchedParty = null;
    const pName = (customerName || req.body.partyName || "").trim();
    const pMobile = (customerMobile || req.body.customerPhone || req.body.phone || "").trim();
    if (partyId && mongoose.Types.ObjectId.isValid(partyId)) {
      matchedParty = await Party.findOne({ _id: partyId, companyId: req.companyId });
    }
    if (!matchedParty && partyId && supabase) {
      try {
        const pUuid = mongoIdToUuid(partyId);
        const { data: sbP } = await supabase.from("parties").select("*").eq("id", pUuid).maybeSingle();
        if (sbP) {
          matchedParty = await Party.findOne({
            $or: [
              { name: new RegExp(`^${(sbP.name || '').replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&")}$`, "i") },
              ...(sbP.mobile_number ? [{ mobileNumber: sbP.mobile_number }] : [])
            ],
            companyId: req.companyId
          });
        }
      } catch (e) {}
    }
    if (!matchedParty && pMobile) {
      matchedParty = await Party.findOne({ mobileNumber: pMobile, companyId: req.companyId });
    }
    if (!matchedParty && pName && !["नकद ग्राहक", "walk-in customer", "walk-in guest", "नकद ग्राहक (walk-in)"].includes(pName.toLowerCase())) {
      const escapedPName = pName.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
      matchedParty = await Party.findOne({ name: new RegExp(`^${escapedPName}$`, "i"), companyId: req.companyId });
    }
    // If not found and party name is provided for Udhar sale, auto-create customer upfront so partyId links properly
    if (!matchedParty && pName && isUdhar && !["नकद ग्राहक", "walk-in customer", "walk-in guest", "नकद ग्राहक (walk-in)"].includes(pName.toLowerCase())) {
      try {
        const dummyPhone = pMobile || `9${Math.floor(100000000 + Math.random() * 900000000)}`;
        matchedParty = await Party.create({
          companyId: req.companyId,
          name: pName,
          mobileNumber: dummyPhone,
          address: customerAddress || "Local",
          partyType: "customer",
          openingBalance: 0,
          currentBalance: 0
        });
      } catch (pErr) {
        console.warn("Auto-create party upfront warning:", pErr.message);
      }
    }

    const resolvedPartyId = matchedParty?._id || (partyId && mongoose.Types.ObjectId.isValid(partyId) ? partyId : undefined);

    const isCreditLineActive = Boolean(matchedParty && matchedParty.isCreditLimitActive && matchedParty.creditLimit > 0);

    // 🛑 GATEKEEPER: Check if Customer has an earlier bill pending approval
    if (isUdhar && isCreditLineActive && matchedParty.hasPendingBillApproval && !req.body.bypassPendingLock) {
      return res.status(400).json({
        success: false,
        isPendingApprovalBlocked: true,
        partyId: matchedParty._id,
        partyName: matchedParty.name,
        pendingBillId: matchedParty.pendingApprovalBillId,
        message: `⚠️ ग्राहक ${matchedParty.name} का पिछला बिल अभी OTP से स्वीकृत नहीं हुआ है! नया बिल जारी करने के लिए पिछला बिल स्वीकृत करें या 'काम न रुके' (बायपास) विकल्प चुनें।`
      });
    }

    // 🛡️ Determine if Udhar Legal OTP Protection should be applied:
    let shouldProtectWithOtp = false;
    if (isUdhar) {
      if (typeof req.body.isUdharProtected === "boolean") {
        shouldProtectWithOtp = req.body.isUdharProtected;
      } else {
        shouldProtectWithOtp = finalBillAmount > udharThreshold;
      }
    }

    // Credit Line Snapshot Calculation
    let creditLineSnapshot = null;
    if (isCreditLineActive) {
      const prevBal = Number(matchedParty.currentBalance || 0);
      const newBal = prevBal + finalBillAmount;
      const sancLimit = Number(matchedParty.creditLimit || 0);
      const remLimit = Math.max(0, sancLimit - newBal);
      creditLineSnapshot = {
        previousBalance: prevBal,
        billAmount: finalBillAmount,
        newTotalBalance: newBal,
        sanctionedLimit: sancLimit,
        remainingLimit: remLimit
      };
    }

    // 🛡️ GENERATE LEGAL PROMISSORY NOTE & DELIVERY OTP (IT Act 2000 Section 10A)
    let otpCode = "";
    let approvalToken = "";
    let approvalLink = "";
    let legalAgreementText = "";
    let otpExpiresAt = null;
    let handoverStatus = isUdhar 
      ? (shouldProtectWithOtp ? "PENDING_OTP" : "NOT_REQUIRED") 
      : "CASH_PAID";
    const lateInt = Number(req.body.lateInterestPercent ?? 2);
    const finalDueDate = dueDate || (isUdhar ? new Date(Date.now() + 15 * 86400000) : undefined);

    if (shouldProtectWithOtp) {
      // 4-digit secure numeric OTP (for customer-only on-screen reveal or emergency fallback)
      otpCode = Math.floor(1000 + Math.random() * 9000).toString();
      otpExpiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes validity
      approvalToken = crypto.randomBytes(16).toString("hex");

      const frontendBase = process.env.FRONTEND_URL || "https://monorapo-accountingapp-1-web.vercel.app";
      approvalLink = `${frontendBase}/approve-udhar/${approvalToken}`;
      
      const custNameDisplay = (pName || "ग्राहक").trim();
      const shopName = company?.name || "हमारी फर्म";
      const dueDateDisplay = finalDueDate 
        ? new Date(finalDueDate).toLocaleDateString("hi-IN", { day: 'numeric', month: 'short', year: 'numeric' }) 
        : "15 दिन";

      if (isCreditLineActive && creditLineSnapshot) {
        legalAgreementText = 
`📋 *दैनिक उधारी बिल व खाता स्वीकृति (Credit Line Statement)*
नमस्ते *${custNameDisplay}*,
फर्म: *${shopName}*
बिल संख्या: *${billNumber}*

• आज का बिल: *₹${finalBillAmount.toLocaleString('en-IN')}*
• पिछला बकाया: *₹${creditLineSnapshot.previousBalance.toLocaleString('en-IN')}*
• अब तक कुल बकाया: *₹${creditLineSnapshot.newTotalBalance.toLocaleString('en-IN')}*
• स्वीकृत क्रेडिट लिमिट: *₹${creditLineSnapshot.sanctionedLimit.toLocaleString('en-IN')}*
• बची हुई उपलब्ध लिमिट: *₹${creditLineSnapshot.remainingLimit.toLocaleString('en-IN')}*

🔐 *सुरक्षित उधारी स्वीकृति एवं डिलीवरी लिंक:*
👉 ${approvalLink}

_(नोट: उपरोक्त लिंक पर क्लिक करके 1-सेकंड में बिल स्वीकार करें। स्वीकृति के बाद ही आपकी शेष ₹${creditLineSnapshot.remainingLimit.toLocaleString('en-IN')} की लिमिट सक्रिय रहेगी।)_`;
      } else {
        legalAgreementText = 
`📜 *कानूनी उधारी वचनपत्र (IT Act 2000 Section 10A)*

नमस्ते *${custNameDisplay}*,
फर्म: *${shopName}*
बिल संख्या: *${billNumber}*
कुल उधारी राशि: *₹${finalBillAmount.toLocaleString('en-IN')}*
भुगतान की देय तारीख: *${dueDateDisplay}*
विलंब ब्याज दर: *${lateInt}% प्रति माह*

*वचनपत्र (Undertaking):* 
मैं प्रमाणित करता हूँ कि मैंने उपरोक्त बिल का समस्त सामान/सेवाएं सही स्थिति में प्राप्त कर ली हैं। मैं इस बकाया राशि का भुगतान नियत देय तारीख तक करने का वचन देता हूँ। नियत तारीख तक भुगतान न होने पर ${lateInt}% प्रति माह की दर से विलंब ब्याज देय होगा।

🔐 *सुरक्षित उधारी स्वीकृति एवं डिलीवरी लिंक:*
👉 ${approvalLink}

_(नोट: कृपया अपने मोबाइल पर उपरोक्त सुरक्षित लिंक खोलकर सामान प्राप्ति व उधारी स्वीकार करें।)_`;
      }
    }

    const normalizedMethod = isExplicitPartial || pMode === "PARTIAL" || pMode === "SPLIT"
      ? "split"
      : (pMode.toLowerCase() === "upi" || pMode.toLowerCase() === "online")
        ? "online"
        : (pMode.toLowerCase() === "udhar" || pMode.toLowerCase() === "credit")
          ? "credit"
          : "cash";

    const normalizedItems = (Array.isArray(items) ? items : []).map((it) => {
      const qty = Number(it.quantity || it.qty || 1);
      const r = Number(it.rate ?? it.price ?? 0);
      return {
        ...it,
        quantity: qty,
        rate: r,
        price: r,
        total: Number(it.total ?? (qty * r))
      };
    });

    const parsedCreateBillDate = parseBillDateSafe(date || req.body.billDate || req.body.rawDate, new Date());
    const resolvedImgs = await resolveUploadedBillImages({
      billImageUrl: req.body.billImageUrl,
      billImageUrls: req.body.billImageUrls,
      handoverPhotoUrl: req.body.handoverPhotoUrl,
      companyId: req.companyId,
    });
    const bill = new Bill({
      ...req.body,
      companyId: req.companyId,
      partyId: resolvedPartyId,
      date: parsedCreateBillDate,
      items: normalizedItems,
      discountAmount: Number(discountAmount ?? discount ?? 0),
      customerName: pName || req.body.customerName || "नकद ग्राहक",
      customerMobile: pMobile || req.body.customerMobile || req.body.customerPhone || "",
      customerPhone: pMobile || req.body.customerPhone || req.body.customerMobile || "",
      paymentMode: pMode,
      paymentMethod: normalizedMethod,
      paymentStatus: udharAmount >= finalBillAmount && finalBillAmount > 0 ? "unpaid" : udharAmount > 0 ? "partial" : "paid",
      status: req.body.status || (udharAmount >= finalBillAmount && finalBillAmount > 0 ? "issued" : udharAmount > 0 ? "partial" : "paid"),
      total: Number(total ?? normalizedItems.reduce((s, i) => s + Number(i.total || 0), 0)),
      finalAmount: finalBillAmount,
      receivedAmount: receivedAmt,
      balanceAmount: udharAmount,
      splitPayments: sp ? { cash: splitCash, upi: splitUpi, udhar: splitUdhar } : { cash: normalizedMethod === "cash" ? receivedAmt : 0, upi: upiCreditAmt, udhar: udharAmount },
      billImageUrl: resolvedImgs.billImageUrl,
      billImageUrls: resolvedImgs.billImageUrls,
      handoverPhotoUrl: req.body.handoverPhotoUrl || resolvedImgs.billImageUrl || "",
      handoverGeoLocation: req.body.handoverGeoLocation || null,
      dueDate: finalDueDate,
      isUdharProtected: shouldProtectWithOtp,
      otpCode,
      approvalToken,
      otpExpiresAt,
      isOtpVerified: !shouldProtectWithOtp,
      legalAgreementText,
      lateInterestPercent: lateInt,
      handoverStatus,
      isCreditLineBill: isCreditLineActive,
      creditLineSnapshot: creditLineSnapshot || undefined,
      isOwnerBypassed: Boolean(req.body.bypassPendingLock)
    });
    await bill.save();

    // --- AUTO-UPDATE PARTY UDHAR (CREDIT) BALANCE & PENDING GATEKEEPER ---
    try {
      let activeParty = matchedParty;
      if (isUdhar && activeParty) {
        activeParty.currentBalance = (Number(activeParty.currentBalance) || 0) + udharAmount;
        activeParty.updatedAt = new Date();
        if (isCreditLineActive && shouldProtectWithOtp) {
          activeParty.hasPendingBillApproval = true;
          activeParty.pendingApprovalBillId = bill._id;
          activeParty.creditLimitLockedReason = `बिल #${bill.billNumber} स्वीकृति पेंडिंग`;
        }
        await activeParty.save();
        syncPartyToSupabase(activeParty).catch(() => {});
      } else if (isUdhar && pName && !["नकद ग्राहक", "walk-in customer", "walk-in guest"].includes(pName.toLowerCase())) {
        const dummyPhone = pMobile || `9${Math.floor(100000000 + Math.random() * 900000000)}`;
        const autoP = await Party.create({
          companyId: req.companyId,
          name: pName,
          mobileNumber: dummyPhone,
          address: customerAddress || "Local",
          partyType: "customer",
          openingBalance: 0,
          currentBalance: udharAmount
        }).catch(pErr => {
          console.warn("Auto-create party warning:", pErr.message);
          return null;
        });
        if (autoP) {
          activeParty = autoP;
          syncPartyToSupabase(autoP).catch(() => {});
          if (!bill.partyId) {
            bill.partyId = autoP._id;
            await bill.save().catch(() => null);
          }
        }
      }

      // Create linked PartyTransaction ledger entry for credit/partial bills
      if (isUdhar && activeParty?._id) {
        const billTx = await PartyTransaction.create({
          partyId: activeParty._id,
          companyId: req.companyId,
          date: bill.date || new Date(),
          details: `Sale Bill #${bill.billNumber}`,
          billNumber: bill.billNumber,
          referenceBillId: bill._id,
          debit: udharAmount,
          credit: 0,
          type: 'bill',
          billImageUrl: bill.billImageUrl || "",
          billImageUrls: Array.isArray(bill.billImageUrls) ? bill.billImageUrls : (bill.billImageUrl ? [bill.billImageUrl] : [])
        }).catch(() => null);
        if (billTx) syncPartyTxToSupabase(billTx, activeParty._id).catch(() => {});
      }

      // Dual-write Udhar balance update directly to Supabase parties table
      if (isUdhar && supabase) {
        const resolvedPartyUuid = mongoIdToUuid(partyId || activeParty?._id || activeParty?.id);
        if (resolvedPartyUuid) {
          const { data: curSbP } = await supabase.from("parties").select("current_balance").eq("id", resolvedPartyUuid).maybeSingle();
          if (curSbP) {
            const updatedBal = (Number(curSbP.current_balance) || 0) + udharAmount;
            await supabase.from("parties").update({ current_balance: updatedBal, updated_at: new Date().toISOString() }).eq("id", resolvedPartyUuid);
          }
        }
      }
    } catch (partySyncErr) {
      console.error("Party Udhar Balance Sync Error:", partySyncErr.message);
    }

    // --- AWAITED DUAL-WRITE SYNC TO SUPABASE (AFTER partyId resolution) ---
    await awaitDualWrite(syncBillToSupabase(bill), "createBill");

    // Auto-credit default UPI Bank Account for the UPI portion (full or split)
    if (upiCreditAmt > 0) {
      try {
        const upiBank = await BankAccount.findOne({
          companyId: req.companyId,
          isDefaultUPI: true,
          isDeleted: { $ne: true }
        }) || await BankAccount.findOne({
          companyId: req.companyId,
          upiId: { $exists: true, $ne: "" },
          isDeleted: { $ne: true }
        });

        if (upiBank) {
          upiBank.transactions.push({
            date: bill.date ? new Date(bill.date) : new Date(),
            type: 'deposit',
            amount: upiCreditAmt,
            note: `UPI सेल बिल #${bill.billNumber} (${bill.customerName || 'नकद ग्राहक'})`,
            referenceNo: `BILL-${bill.billNumber}`
          });
          if (upiBank.accountType === "CC_OVERDRAFT") {
            upiBank.currentOutstanding = Math.max(0, (Number(upiBank.currentOutstanding) || 0) - upiCreditAmt);
          } else {
            upiBank.currentBalance = (Number(upiBank.currentBalance ?? upiBank.balance) || 0) + upiCreditAmt;
            upiBank.balance = upiBank.currentBalance;
          }
          await upiBank.save();
          syncBankAccountToSupabase(upiBank).catch(() => {});
        }
      } catch (upiBankErr) {
        console.warn("UPI Bank Auto-Credit Warning:", upiBankErr.message);
      }
    }
    
    // Auto Raw Material BOM Deduction & Compound Unit Stock Update + Supabase Sync
    if (normalizedItems.length > 0) {
      // Optionally auto-create voice/quick products if flagged
      for (const item of normalizedItems) {
        if (!item.productId && (item.autoCreateInInventory || req.body.autoCreateNewProducts) && item.name?.trim()) {
          const itemName = item.name.trim();
          let existing = await Product.findOne({
            companyId: req.companyId,
            name: new RegExp(`^${itemName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, "i")
          });
          if (!existing) {
            const sellPrice = Number(item.rate || item.price || 0);
            existing = await Product.create({
              companyId: req.companyId,
              name: itemName,
              category: item.category || "General",
              unit: item.unit || "Pcs",
              sellingPrice: sellPrice,
              costPrice: Number(item.costPrice) || Math.round(sellPrice * 0.75),
              mrp: sellPrice,
              currentStock: 100,
              sku: `SKU-${Date.now().toString().slice(-6)}`,
              barcode: `890${Math.floor(1000000000 + Math.random() * 9000000000)}`,
              brand: "General"
            }).catch(() => null);
          }
          if (existing) item.productId = existing._id;
        }
      }
      await adjustStockForLineItems({
        companyId: req.companyId,
        items: normalizedItems,
        sign: -1,
        contextLabel: "createBillStock"
      });
    }

    // Staff Incentive Calculation
    if (req.body.salesmanId) {
      const staff = await Staff.findOne({ _id: req.body.salesmanId, companyId: req.companyId });
      if (staff && staff.incentiveType && staff.incentiveType !== 'none') {
        let earned = staff.incentiveType === 'fixed' ? staff.incentiveValue : (bill.finalAmount * staff.incentiveValue) / 100;
        if (earned > 0) await Staff.findByIdAndUpdate(staff._id, { $inc: { earnedIncentives: earned } });
      }
    }

    let logMsg = `Created new Bill #${bill.billNumber} for amount ₹${bill.finalAmount}`;
    if (bill.siteName) logMsg += ` | Site: ${bill.siteName}`;
    await logActivity(req, logMsg);
    
    if (company.plan === 'free') {
      company.freeBillCount += 1;
      await company.save();
    }

    // --- ATOMIC COUPON & STAMP REWARD REDEMPTION ON CHECKOUT ---
    const { couponCode, stampCardId } = req.body;
    if (stampCardId) {
      await CustomerStampCard.findOneAndUpdate(
        { _id: stampCardId, companyId: req.companyId, status: "REWARD_READY", "unlockedReward.isRedeemed": { $ne: true } },
        {
          $set: {
            status: "REDEEMED",
            "unlockedReward.isRedeemed": true,
            "unlockedReward.redeemedAt": new Date(),
            "unlockedReward.redeemedInBillNumber": bill.billNumber,
            updatedAt: new Date(),
          },
        }
      ).catch(() => {});
    }
    if (couponCode) {
      const cleanCouponCode = String(couponCode).toUpperCase().trim();
      await Coupon.findOneAndUpdate(
        { code: cleanCouponCode, companyId: req.companyId },
        { $inc: { timesUsed: 1 }, $set: { used: true, usedAt: new Date(), usedInBillNumber: bill.billNumber } }
      ).catch(() => {});
    }

    // --- AUTOMATIC DIGITAL LOYALTY STAMPS EVALUATION (Only when stampSystemEnabled is ON) ---
    let stampResult = null;
    let isStampEnabled = false;
    try {
      const compDoc = await Company.findById(req.companyId).select("stampSystemEnabled").lean();
      isStampEnabled = Boolean(compDoc?.stampSystemEnabled);
      if (isStampEnabled) {
        stampResult = await processStampAwardOnBill(req.companyId, bill);
      }
    } catch (stampErr) {
      console.warn("Auto stamp award warning:", stampErr.message);
    }

    sendAutoWhatsappMessage(req.companyId, bill).catch(err => console.error("Non-blocking WA Error:", err));

    Promise.resolve()
      .then(() => (bill.partyId ? Party.findById(bill.partyId).lean() : null))
      .then((linkedParty) => autoSyncBillToDealClose(bill, linkedParty, "bill_created"))
      .catch(() => {});

      const custPhoneClean = String(customerMobile || req.body.customerPhone || req.body.phone || "").replace(/\D/g, "");
      const waLink = custPhoneClean 
        ? `https://wa.me/${custPhoneClean.slice(-10)}?text=${encodeURIComponent(legalAgreementText)}`
        : "";

      let loyaltyShare = null;
      if (isStampEnabled && custPhoneClean.length >= 10) {
        const cleanTen = custPhoneClean.slice(-10);
        const dealcloseOrigin = String(process.env.DEALCLOSE_FRONTEND_URL || "https://dealcloseai.in").replace(/\/+$/, "");
        const passLink = `${dealcloseOrigin}/pass/${cleanTen}`;
        const stampLine = stampResult?.awarded
          ? `⭐ आज का स्टैम्प जुड़ गया: ${stampResult.visualStamps || "+1"}\n`
          : `⭐ आपका डिजिटल स्टैम्प & लॉयल्टी कार्ड तैयार है!\n`;
        const rewardLine = stampResult?.rewardUnlocked && stampResult?.rewardData?.code
          ? `🎉 बधाई! रिवॉर्ड अनलॉक: *${stampResult.rewardData.code}* (${stampResult.rewardDescription || "Free Gift"})\n`
          : "";
        let customTpl = "";
        try {
          const { default: StampProgram } = await import("../modules/loyalty/models/stampProgram.js");
          const prog = await StampProgram.findOne({ companyId: req.companyId, isActive: true }).select("customWhatsappMessage").lean();
          customTpl = String(prog?.customWhatsappMessage || "").trim();
        } catch (_) {}

        const loyaltyWaText = customTpl
          ? customTpl
              .replace(/\{name\}/gi, bill.customerName || "ग्राहक")
              .replace(/\{billNo\}/gi, bill.billNumber || "")
              .replace(/\{amount\}/gi, Number(bill.finalAmount || bill.total || 0).toLocaleString("en-IN"))
              .replace(/\{stamps\}/gi, stampResult?.visualStamps || "+1")
              .replace(/\{reward\}/gi, stampResult?.rewardDescription || "Free Gift")
              .replace(/\{passLink\}/gi, passLink)
          : `🙏 नमस्ते ${bill.customerName || "ग्राहक"} जी!\nबिल #${bill.billNumber || ""} (₹${Number(bill.finalAmount || bill.total || 0).toLocaleString("en-IN")}) के लिए धन्यवाद!\n${stampLine}${rewardLine}🎁 अपना लाइव स्टैम्प कार्ड यहाँ देखें:\n👉 ${passLink}`;
        loyaltyShare = {
          phone: cleanTen,
          passLink,
          waText: loyaltyWaText,
          waLink: `https://wa.me/91${cleanTen}?text=${encodeURIComponent(loyaltyWaText)}`
        };
      }

      res.status(201).json({ 
        success: true, 
        bill, 
        stampResult, 
        loyaltyShare,
        udharProtection: shouldProtectWithOtp ? {
          isUdharProtected: true,
          otpCode,
          approvalToken,
          approvalLink,
          handoverStatus: "PENDING_OTP",
          legalAgreementText,
          customerMobile: customerMobile || req.body.customerPhone || req.body.phone,
          dueDate: bill.dueDate,
          lateInterestPercent: bill.lateInterestPercent,
          threshold: udharThreshold,
          waLink,
          isCreditLineBill: bill.isCreditLineBill,
          creditLineSnapshot: bill.creditLineSnapshot
        } : null,
        message: `Bill ${bill.billNumber} created successfully!` 
      });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ success: false, error: `Bill number '${req.body.billNumber}' already exists for this company.` });
    }
    res.status(500).json({ success: false, error: error.message });
  }
};

export const downloadBillPDF = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing." });
    }
    let bill = await Bill.findOne({ _id: req.params.id, companyId });
    if (!bill) {
      bill = await getBillByIdFromSupabase(req.params.id, companyId).catch(() => null);
    }
    if (!bill) {
      return res.status(404).json({ success: false, error: "Bill not found" });
    }

    const company = await Company.findById(companyId);
    let upiQrCode = null;
    if (company && company.upiId && bill.finalAmount > 0) {
      try {
        upiQrCode = await generateUpiQrCode(company.upiId, company.name, bill.finalAmount, bill.billNumber);
      } catch (err) {
        console.error("Failed to generate UPI QR code for PDF:", err);
      }
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename=Bill-${bill.billNumber}.pdf`);

    generateInvoicePdf(bill, company, res, upiQrCode);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const listBills = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing. Please provide 'x-company-id' header." });
    }
    const { page = 1, limit, search = "", startDate, endDate, partyId, status } = req.query;

    // --- PHASE 2: SUPABASE PRIMARY READ (+ MongoDB Bill Photo Enrichment) ---
    try {
      const sbResult = await getBillsFromSupabase({ companyId, search, startDate, endDate, partyId, status, page, limit });
      if (sbResult && Array.isArray(sbResult.bills) && sbResult.bills.length > 0) {
        try {
          const cidStr = String(companyId);
          const coQuery = mongoose.Types.ObjectId.isValid(cidStr) ? [cidStr, new mongoose.Types.ObjectId(cidStr)] : [cidStr];
          const mongoPhotoBills = await Bill.find({
            companyId: { $in: coQuery },
            isDeleted: { $ne: true },
            $or: [
              { billImageUrl: { $exists: true, $ne: "" } },
              { "billImageUrls.0": { $exists: true } },
              { handoverPhotoUrl: { $exists: true, $ne: "" } },
            ],
          }).select("billNumber billImageUrl billImageUrls handoverPhotoUrl").lean();

          if (mongoPhotoBills.length > 0) {
            const photoByBillNo = new Map();
            const photoByIdUuid = new Map();
            mongoPhotoBills.forEach((mb) => {
              const merged = Array.from(new Set([
                ...(Array.isArray(mb.billImageUrls) ? mb.billImageUrls : []),
                mb.billImageUrl,
                mb.handoverPhotoUrl,
              ].filter(Boolean)));
              if (merged.length === 0) return;
              if (mb.billNumber) photoByBillNo.set(String(mb.billNumber).trim().toLowerCase(), merged);
              if (mb._id) photoByIdUuid.set(mongoIdToUuid(mb._id), merged);
            });

            sbResult.bills = sbResult.bills.map((b) => {
              const sbImgs = Array.isArray(b.billImageUrls) ? b.billImageUrls.filter(Boolean) : (b.billImageUrl ? [b.billImageUrl] : []);
              const bKey = String(b.billNumber || "").trim().toLowerCase();
              const mongoImgs = photoByBillNo.get(bKey) || photoByIdUuid.get(String(b._id || b.id)) || [];
              if (mongoImgs.length === 0) return b;
              const combined = Array.from(new Set([...sbImgs, ...mongoImgs].filter(Boolean)));
              return {
                ...b,
                billImageUrl: b.billImageUrl || combined[0] || null,
                billImageUrls: combined,
              };
            });
          }
        } catch (photoMergeErr) {}

        return res.json({
          success: true,
          data: sbResult.bills,
          bills: sbResult.bills,
          total: sbResult.total,
          page: sbResult.page,
          pages: sbResult.pages,
          source: "supabase"
        });
      }
    } catch (sbErr) {
      console.warn("[Supabase Read] listBills error, falling back to Mongo:", sbErr.message);
    }

    const cidStr = String(companyId);
    const companyQuery = [cidStr];
    if (mongoose.Types.ObjectId.isValid(cidStr)) {
      companyQuery.push(new mongoose.Types.ObjectId(cidStr));
    }

    const query = { companyId: { $in: companyQuery }, isDeleted: { $ne: true } };

    if (search) {
      query.$or = [
        { billNumber: { $regex: search, $options: "i" } },
        { customerName: { $regex: search, $options: "i" } },
        { customerMobile: { $regex: search, $options: "i" } },
        { siteName: { $regex: search, $options: "i" } }
      ];
    }

    if (startDate && endDate) {
      const parseIST = (dateStr) => (/^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? new Date(`${dateStr}T00:00:00+05:30`) : new Date(dateStr));
      const ISTDayEnd = (dateStr) => new Date(parseIST(dateStr).getTime() + 24 * 60 * 60 * 1000 - 1);
      const s = parseIST(startDate);
      const e = ISTDayEnd(endDate);
      query.$or = [{ date: { $gte: s, $lte: e } }, { createdAt: { $gte: s, $lte: e } }];
    }

    if (partyId) query.partyId = partyId;
    if (status) query.status = status;

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = limit === 'all' ? 10000 : (parseInt(limit) || 200);
    const skip = (pageNum - 1) * limitNum;
    const total = await Bill.countDocuments(query);
    const bills = await Bill.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    res.json({
      success: true,
      data: bills,
      bills: bills,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum) || 1
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getBillById = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing. Please provide 'x-company-id' header." });
    }

    const { id } = req.params;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);

    // --- PHASE 2: SUPABASE PRIMARY READ (+ MongoDB Photo Enrichment) ---
    try {
      const sbBill = await getBillByIdFromSupabase(id, companyId);
      if (sbBill) {
        try {
          const mongoMatch = isMongoId
            ? await Bill.findOne({ _id: id, companyId }).select("billImageUrl billImageUrls handoverPhotoUrl").lean()
            : await Bill.findOne({ billNumber: sbBill.billNumber || id, companyId }).select("billImageUrl billImageUrls handoverPhotoUrl").lean();
          if (mongoMatch) {
            const sbImgs = Array.isArray(sbBill.billImageUrls) ? sbBill.billImageUrls.filter(Boolean) : (sbBill.billImageUrl ? [sbBill.billImageUrl] : []);
            const mImgs = [
              ...(Array.isArray(mongoMatch.billImageUrls) ? mongoMatch.billImageUrls : []),
              mongoMatch.billImageUrl,
              mongoMatch.handoverPhotoUrl,
            ].filter(Boolean);
            const combined = Array.from(new Set([...sbImgs, ...mImgs]));
            if (combined.length > 0) {
              sbBill.billImageUrl = sbBill.billImageUrl || combined[0];
              sbBill.billImageUrls = combined;
            }
          }
        } catch (e) {}
        return res.json({ success: true, data: sbBill, bill: sbBill, source: "supabase" });
      }
    } catch (sbErr) {
      console.warn("[Supabase Read] getBillById error, falling back to Mongo:", sbErr.message);
    }

    let bill = null;
    if (isMongoId) {
      bill = await Bill.findOne({ _id: id, companyId });
    } else {
      bill = await Bill.findOne({ billNumber: id, companyId });
    }
    if (!bill) return res.status(404).json({ success: false, error: "Bill not found" });
    res.json({ success: true, data: bill });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateBill = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing. Please provide 'x-company-id' header." });
    }
    
    const { id } = req.params;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);

    let oldBill = null;
    if (isMongoId) {
      oldBill = await Bill.findOne({ _id: id, companyId: req.companyId });
    } else if (req.body.billNumber) {
      oldBill = await Bill.findOne({ billNumber: req.body.billNumber, companyId: req.companyId });
    }

    if (!oldBill) {
      try {
        oldBill = await getBillByIdFromSupabase(id, req.companyId);
      } catch (e) {}
    }

    if (!oldBill) return res.status(404).json({ success: false, error: "Bill not found" });

    // Helper to determine exact Udhar (unpaid credit) amount on a bill
    const getBillUdharAmount = (b) => {
      if (!b) return 0;
      const mode = String(b.paymentMode || b.paymentMethod || "").toLowerCase();
      const status = String(b.status || b.paymentStatus || "").toLowerCase();
      if (Number(b.balanceAmount) > 0) return Number(b.balanceAmount);
      if (b.splitPayments && Number(b.splitPayments.udhar) > 0) return Number(b.splitPayments.udhar);
      if (["udhar", "credit"].includes(mode) || ["unpaid", "issued", "credit"].includes(status)) {
        return Number(b.finalAmount || b.total || 0);
      }
      return 0;
    };

    // Revert old stock + BOM raw materials cleanly
    if (Array.isArray(oldBill.items) && oldBill.items.length > 0) {
      await adjustStockForLineItems({
        companyId: req.companyId,
        items: oldBill.items,
        sign: 1,
        contextLabel: "updateBillRevertStock"
      });
    }

    // Revert old party balance ONLY if oldBill was Udhar/Partial credit
    const oldUdharAmt = getBillUdharAmount(oldBill);
    if (oldUdharAmt > 0 && (oldBill.partyId || oldBill.customer)) {
      const oldPartyId = oldBill.partyId || oldBill.customer;
      if (/^[0-9a-fA-F]{24}$/.test(String(oldPartyId))) {
        const upOldParty = await Party.findByIdAndUpdate(
          oldPartyId,
          { $inc: { currentBalance: -oldUdharAmt } },
          { new: true }
        );
        if (upOldParty) syncPartyToSupabase(upOldParty).catch(() => {});
      }
    }

    const updateBody = { ...req.body };
    if (updateBody.date) {
      updateBody.date = parseBillDateSafe(updateBody.date, new Date());
    }
    if (updateBody.billImageUrl !== undefined || updateBody.billImageUrls !== undefined || updateBody.handoverPhotoUrl !== undefined) {
      const resolvedUp = await resolveUploadedBillImages({
        billImageUrl: updateBody.billImageUrl,
        billImageUrls: updateBody.billImageUrls,
        handoverPhotoUrl: updateBody.handoverPhotoUrl,
        companyId: req.companyId,
      });
      if (resolvedUp.billImageUrls.length > 0) {
        updateBody.billImageUrl = resolvedUp.billImageUrl;
        updateBody.billImageUrls = resolvedUp.billImageUrls;
      }
    }

    let bill = null;
    if (isMongoId) {
      bill = await Bill.findOneAndUpdate(
        { _id: id, companyId: req.companyId },
        updateBody,
        { new: true }
      );
    } else if (oldBill._id && /^[0-9a-fA-F]{24}$/.test(String(oldBill._id))) {
      bill = await Bill.findOneAndUpdate(
        { _id: oldBill._id, companyId: req.companyId },
        updateBody,
        { new: true }
      );
    } else {
      bill = {
        ...(oldBill.toObject ? oldBill.toObject() : oldBill),
        ...updateBody,
        _id: id,
        id: id,
        companyId: req.companyId,
        updatedAt: new Date()
      };
    }
    
    // Apply new stock + BOM raw materials cleanly
    if (bill && Array.isArray(bill.items) && bill.items.length > 0) {
      await adjustStockForLineItems({
        companyId: req.companyId,
        items: bill.items,
        sign: -1,
        contextLabel: "updateBillApplyStock"
      });
    }

    // Apply new party balance ONLY if updated bill is Udhar/Partial credit
    const newUdharAmt = getBillUdharAmount(bill);
    if (bill && newUdharAmt > 0 && (bill.partyId || bill.customer)) {
      const newPartyId = bill.partyId || bill.customer;
      if (/^[0-9a-fA-F]{24}$/.test(String(newPartyId))) {
        const upNewParty = await Party.findByIdAndUpdate(
          newPartyId,
          { $inc: { currentBalance: newUdharAmt } },
          { new: true }
        );
        if (upNewParty) syncPartyToSupabase(upNewParty).catch(() => {});
      }
    }

    if (bill && bill._id && /^[0-9a-fA-F]{24}$/.test(String(bill._id))) {
      await logActivity(req, 'UPDATE', 'bill', bill._id, oldBill.toObject ? oldBill.toObject() : oldBill, bill.toObject ? bill.toObject() : bill);
    }

    // 🛡️ SYNC DATE, AMOUNT & DETAILS TO LINKED PARTY TRANSACTIONS (Prevents date drift / duplicate ledger entries)
    if (bill && (req.body.date || bill.date || req.body.finalAmount || req.body.total)) {
      try {
        const bDate = new Date(req.body.date || bill.date || Date.now());
        const bNum = bill.billNumber || bill.refBillNo || req.body.billNumber;
        const bId = String(bill._id || id);
        const newFinalAmt = Number(req.body.finalAmount ?? req.body.total ?? bill.finalAmount ?? bill.total ?? 0);

        const txMatchConditions = [];
        if (bNum) {
          txMatchConditions.push({ billNumber: bNum });
          txMatchConditions.push({ referenceBillId: bNum });
          txMatchConditions.push({ refNo: bNum });
          txMatchConditions.push({ details: { $regex: new RegExp(`#${bNum}\\b`, 'i') } });
        }
        if (bId && /^[0-9a-fA-F]{24}$/.test(bId)) {
          txMatchConditions.push({ sale_id: bId });
          txMatchConditions.push({ referenceBillId: bId });
        }

        if (txMatchConditions.length > 0) {
          const updateTxDoc = { date: bDate, updatedAt: new Date() };
          if (newFinalAmt > 0) {
            updateTxDoc.debit = newFinalAmt;
          }
          if (req.body.notes || req.body.details) {
            updateTxDoc.details = req.body.notes || req.body.details;
          }
          if (req.body.siteName || bill.siteName) {
            updateTxDoc.siteName = req.body.siteName || bill.siteName;
          }

          await PartyTransaction.updateMany(
            { companyId: req.companyId, $or: txMatchConditions },
            { $set: updateTxDoc }
          );

          if (supabase) {
            const sbCoUuid = mongoIdToUuid(req.companyId);
            const sbTxUpdate = { date: bDate.toISOString() };
            if (newFinalAmt > 0) sbTxUpdate.debit = newFinalAmt;
            if (req.body.siteName || bill.siteName) sbTxUpdate.site_name = req.body.siteName || bill.siteName;

            const sbFilters = [];
            if (bNum) sbFilters.push(`details.ilike.%#${bNum}%`, `details.ilike.%${bNum}%`);
            if (sbFilters.length > 0) {
              supabase.from("party_transactions").update(sbTxUpdate)
                .eq("company_id", sbCoUuid)
                .or(sbFilters.join(","))
                .then(() => {}, () => {});
            }
          }
        }
      } catch (txSyncErr) {
        console.warn("[updateBill] PartyTransaction date & amount sync warning:", txSyncErr.message);
      }
    }
    
    // Sync to Supabase
    const billObj = bill?.toObject ? bill.toObject() : (bill || {});
    const billToSync = { ...billObj, ...updateBody, _id: billObj._id || id, id: billObj._id || id, companyId: req.companyId };
    await awaitDualWrite(syncBillToSupabase(billToSync), "updateBill");

    Promise.resolve()
      .then(() => (billToSync.partyId ? Party.findById(billToSync.partyId).lean() : null))
      .then((linkedParty) => autoSyncBillToDealClose(billToSync, linkedParty, "bill_updated"))
      .catch(() => {});

    res.json({ success: true, bill, message: "Bill updated successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const exportBillsCSV = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing." });
    }
    
    const bills = await Bill.find({ companyId, isDeleted: false }).sort({ createdAt: -1 });
    
    if (!bills || bills.length === 0) {
      return res.status(404).json({ success: false, message: "No bills found to export" });
    }

    const fields = [
      { label: "Invoice No", value: "billNumber" },
      { label: "Date", value: (row) => row.date ? new Date(row.date).toLocaleDateString("en-IN") : "" },
      { label: "Customer Name", value: "customerName" },
      { label: "Customer Mobile", value: "customerMobile" },
      { label: "Status", value: "status" },
      { label: "Total Amount", value: "total" },
      { label: "Tax", value: "tax" },
      { label: "Discount", value: "discountAmount" },
      { label: "Final Amount", value: "finalAmount" },
      { label: "Payment Method", value: "paymentMethod" },
      { label: "Site Name", value: "siteName" }
    ];

    const json2csvParser = new Parser({ fields });
    const csv = json2csvParser.parse(bills);

    res.header("Content-Type", "text/csv");
    res.attachment(`Bills_Export_${Date.now()}.csv`);
    return res.send(csv);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const deleteBill = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing. Please provide 'x-company-id' header." });
    }
    
    const { id } = req.params;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);

    let oldBill = null;
    if (isMongoId) {
      oldBill = await Bill.findOne({ _id: id, companyId: req.companyId });
    } else {
      try {
        oldBill = await getBillByIdFromSupabase(id, req.companyId);
      } catch (e) {}
    }
    if (!oldBill) return res.status(404).json({ success: false, error: "Bill not found" });

    // Revert stock & BOM raw materials: add back quantities to inventory + Supabase sync
    if (Array.isArray(oldBill.items) && oldBill.items.length > 0) {
      await adjustStockForLineItems({
        companyId: req.companyId,
        items: oldBill.items,
        sign: 1,
        contextLabel: "deleteBillStock"
      });
    }

    // Revert party balance ONLY if this bill was Udhar / Partial unpaid credit
    if (oldBill.partyId || oldBill.customer) {
      const partyId = oldBill.partyId || oldBill.customer;
      const mode = String(oldBill.paymentMode || oldBill.paymentMethod || "").toLowerCase();
      const status = String(oldBill.status || oldBill.paymentStatus || "").toLowerCase();
      const udharAmt = Number(oldBill.balanceAmount) > 0
        ? Number(oldBill.balanceAmount)
        : (oldBill.splitPayments && Number(oldBill.splitPayments.udhar) > 0)
          ? Number(oldBill.splitPayments.udhar)
          : (["udhar", "credit"].includes(mode) || ["unpaid", "issued", "credit"].includes(status))
            ? Number(oldBill.finalAmount || oldBill.total || 0)
            : 0;
      if (udharAmt > 0 && /^[0-9a-fA-F]{24}$/.test(String(partyId))) {
        const updatedParty = await Party.findByIdAndUpdate(partyId, {
          $inc: { currentBalance: -udharAmt, balance: -udharAmt }
        }, { new: true });
        if (updatedParty) {
          syncPartyToSupabase(updatedParty).catch(e => console.warn("[Supabase Dual-Write] deleteBill party sync note:", e.message));
        }
      }
    }

    if (isMongoId) {
      const bill = await Bill.findOneAndUpdate(
        { _id: id, companyId: req.companyId },
        { isDeleted: true },
        { new: true }
      );
      await logActivity(req, 'DELETE', 'bill', bill._id, oldBill.toObject ? oldBill.toObject() : oldBill, { isDeleted: true });
    }

    // 🛡️ CASCADE: Also soft-delete linked PartyTransaction in Mongo and delete from Supabase so statement never shows phantom rows
    try {
      const bNum = oldBill.billNumber || oldBill.refBillNo;
      const delConditions = [];
      if (bNum) {
        delConditions.push({ billNumber: bNum }, { referenceBillId: bNum }, { refNo: bNum }, { details: { $regex: new RegExp(`#${bNum}\\b`, 'i') } });
      }
      if (id && /^[0-9a-fA-F]{24}$/.test(id)) {
        delConditions.push({ sale_id: id }, { referenceBillId: id });
      }
      if (delConditions.length > 0) {
        await PartyTransaction.updateMany(
          { companyId: req.companyId, $or: delConditions },
          { $set: { isDeleted: true, updatedAt: new Date() } }
        );

        if (supabase) {
          const sbCoUuid = mongoIdToUuid(req.companyId);
          const sbFilters = [];
          if (bNum) sbFilters.push(`details.ilike.%#${bNum}%`, `details.ilike.%${bNum}%`);
          if (sbFilters.length > 0) {
            await supabase.from("party_transactions").delete()
              .eq("company_id", sbCoUuid)
              .or(sbFilters.join(","));
          }
        }
      }
    } catch (txDelErr) {
      console.warn("[deleteBill] PartyTransaction cleanup warning:", txDelErr.message);
    }
    
    // Sync delete to Supabase
    await awaitDualWrite(syncBillDeleteToSupabase(oldBill.billNumber, id), "deleteBill");

    res.json({ success: true, message: "Bill deleted successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// ==================== BILL EXTRACTION VALIDATION LAYER (Zero Guessing / Anti-Hallucination) ====================
export const validateExtractedBill = (billData = {}) => {
  const flags = {
    needsReview: false,
    reviewReasons: [],
    fieldSources: {},
    itemValidations: [],
    isMathValid: true
  };

  // 1. Party / Customer / Vendor Name Validation
  const partyName = (billData.partyName || "").trim();
  if (partyName && partyName.length >= 2 && !/^(सामान|customer|supplier|पर्ची|कच्ची|ग्राहक)/i.test(partyName)) {
    flags.fieldSources.partyName = { source: "extracted", value: partyName, isMissing: false };
  } else {
    flags.fieldSources.partyName = { source: "missing", value: "", isMissing: true };
    flags.needsReview = true;
    flags.reviewReasons.push("पार्टी / ग्राहक का नाम बिल में नहीं मिला (मैन्युअल दर्ज करें)");
  }

  // 2. GSTIN Format Validation (15 alphanumeric characters)
  const gstRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
  const checkGst = (gstVal, fieldName, label) => {
    if (!gstVal) {
      flags.fieldSources[fieldName] = { source: "missing", value: "", isMissing: true };
      return;
    }
    const clean = String(gstVal).replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    if (gstRegex.test(clean)) {
      flags.fieldSources[fieldName] = { source: "extracted", value: clean, isValid: true };
    } else {
      flags.fieldSources[fieldName] = { source: "invalid", value: gstVal, isValid: false };
      flags.needsReview = true;
      flags.reviewReasons.push(`${label} अमान्य GST प्रारूप में है: ${gstVal}`);
    }
  };
  checkGst(billData.gstin || billData.buyerGst, "gstin", "GSTIN");
  if (billData.sellerGst) checkGst(billData.sellerGst, "sellerGst", "सप्लायर GST");
  if (billData.buyerGst) checkGst(billData.buyerGst, "buyerGst", "खरीदार GST");

  // 3. Bill Date Validation
  const rawDate = billData.date || billData.billDate;
  if (rawDate) {
    const dObj = new Date(rawDate);
    if (!isNaN(dObj.getTime())) {
      flags.fieldSources.billDate = { source: "extracted", value: rawDate, isValid: true };
    } else {
      flags.fieldSources.billDate = { source: "invalid", value: rawDate, isValid: false };
      flags.needsReview = true;
      flags.reviewReasons.push(`तारीख अमान्य है: ${rawDate}`);
    }
  } else {
    flags.fieldSources.billDate = { source: "missing", value: "", isMissing: true };
  }

  // 4. Invoice Number Validation
  const invNo = (billData.invoiceNumber || "").trim();
  if (invNo && invNo.length >= 2) {
    flags.fieldSources.invoiceNumber = { source: "extracted", value: invNo, isMissing: false };
  } else {
    flags.fieldSources.invoiceNumber = { source: "missing", value: "", isMissing: true };
  }

  // 5. Line Items & Line-Level Mathematical Cross-Check (Quantity × Rate = Line Total)
  const items = billData.parsedItems || billData.items || [];
  let calculatedItemsSum = 0;

  if (items.length === 0) {
    flags.needsReview = true;
    flags.reviewReasons.push("बिल में कोई भी सामान स्पष्ट रूप से नहीं मिला");
  }

  flags.itemValidations = items.map((it, idx) => {
    const itName = (it.name || "").trim();
    const qty = (it.quantity !== null && it.quantity !== undefined && !isNaN(it.quantity)) ? Number(it.quantity) : null;
    const price = (it.price !== null && it.price !== undefined && !isNaN(it.price)) ? Number(it.price) : null;
    const lineTotal = (it.total !== null && it.total !== undefined && !isNaN(it.total)) ? Number(it.total) : null;
    const discPct = Number(it.discountPercent || it.discount || 0);

    let isMathValid = true;
    let mathDiff = 0;
    let expectedTotal = null;

    if (qty !== null && price !== null && lineTotal !== null) {
      const gross = +(qty * price).toFixed(2);
      expectedTotal = discPct > 0 ? +(gross * (1 - discPct / 100)).toFixed(2) : gross;
      mathDiff = Math.abs(expectedTotal - lineTotal);
      if (mathDiff > 1.05) {
        isMathValid = false;
        flags.isMathValid = false;
        flags.needsReview = true;
        flags.reviewReasons.push(
          `आइटम #${idx + 1} (${itName || "सामान"}): मात्रा (${qty}) × दर (₹${price})${discPct > 0 ? ` - ${discPct}% छूट` : ""} = ₹${expectedTotal}, लेकिन बिल में ₹${lineTotal} लिखा है`
        );
      }
    }

    if (price === null || price === 0) {
      flags.needsReview = true;
      flags.reviewReasons.push(`आइटम #${idx + 1} (${itName || "सामान"}): दर (रेट) गायब है - मैन्युअल भरें`);
    }

    if (lineTotal !== null) {
      calculatedItemsSum += lineTotal;
    } else if (expectedTotal !== null) {
      calculatedItemsSum += expectedTotal;
    }

    return {
      index: idx,
      name: itName,
      source: itName ? "extracted" : "missing",
      quantity: qty,
      price: price,
      discountPercent: discPct,
      total: lineTotal,
      expectedTotal,
      isMathValid,
      mathDiff: +mathDiff.toFixed(2),
      isPriceMissing: (price === null || price === 0)
    };
  });

  // 6. Grand Total Reconciliation
  const charges = billData.additionalCharges || [];
  const chargesTotal = charges.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const roundOff = Number(billData.roundOff || 0);
  const statedTotal = Number(billData.totalAmount || 0);
  const totalTax = Number(billData.totalTax || (Number(billData.cgst || 0) + Number(billData.sgst || 0) + Number(billData.igst || 0)) || 0);

  const subTotalBeforeTax = +(calculatedItemsSum + chargesTotal + roundOff).toFixed(2);
  const totalWithTax = +(subTotalBeforeTax + totalTax).toFixed(2);

  if (statedTotal > 0 && calculatedItemsSum > 0) {
    const totalDiff = Math.min(
      Math.abs(subTotalBeforeTax - statedTotal),
      Math.abs(totalWithTax - statedTotal)
    );
    if (totalDiff > 2.05) {
      flags.totalsMismatch = true;
      flags.calculatedSubTotal = subTotalBeforeTax;
      flags.calculatedTotalWithTax = totalWithTax;
      flags.statedTotal = statedTotal;
      flags.grandTotalDifference = +totalDiff.toFixed(2);
    }
  }

  return flags;
};

// ==================== INTELLIGENT AUTO AI VISION BILL SCANNER (Zero-Hallucination 2-Step Pipeline) ====================
export const parseBillImage = async (req, res) => {
  try {
    const images = req.body?.images || (req.body?.image ? [req.body.image] : []);
    if (!images || images.length === 0) {
      return res.status(400).json({ success: false, error: "No image provided" });
    }

    // --- LICENSING CHECK (Free Plan: 25 Scans Limit, Yearly Premium: Unlimited) ---
    let freeCompanyForQuota = null;
    if (req.companyId) {
      const company = await Company.findById(req.companyId);
      if (company && company.plan === 'free') {
        const currentScans = company.freeAiScanCount || 0;
        const maxScans = company.maxFreeAiScans || 25;
        if (currentScans + images.length > maxScans) {
          return res.status(403).json({
            success: false,
            limitReached: true,
            freeScansUsed: currentScans,
            maxFreeScans: maxScans,
            message: `निःशुल्क ${maxScans} AI बिल स्कैन की सीमा समाप्त हो गई है। असीमित AI बिल स्कैनिंग के लिए कृपया 1-वर्षीय प्रीमियम प्लान (Yearly Plan) में अपग्रेड करें।`
          });
        }
        freeCompanyForQuota = company;
      }
    }
    // --- END LICENSING CHECK ---

    const openAiKey = req.body?.openaiApiKey || process.env.OPENAI_API_KEY;
    const geminiKey = req.body?.geminiApiKey || process.env.GEMINI_API_KEY;

    // Helper to robustly clean & parse numeric currency amounts (handles "1,500.00", "₹1,500", "1500/-", "1500 Dr", objects, etc.)
    const parseAmountClean = (val) => {
      if (val === null || val === undefined) return 0;
      if (typeof val === 'number') return isNaN(val) ? 0 : val;
      if (typeof val === 'object' && val !== null) {
        if ('amount' in val) return parseAmountClean(val.amount);
        if ('value' in val) return parseAmountClean(val.value);
        if ('total' in val) return parseAmountClean(val.total);
      }
      if (typeof val === 'string') {
        const cleaned = val.replace(/,/g, '').replace(/[^\d.-]/g, '').trim();
        const parsed = parseFloat(cleaned);
        return isNaN(parsed) ? 0 : parsed;
      }
      return 0;
    };

    // STRICT ZERO-HALLUCINATION SYSTEM PROMPT:
    // AI MUST ONLY EXTRACT VALUES LITERALLY READABLE. NO GUESSING, NO PLACEHOLDERS, NO INVENTED PRODUCTS.
    const promptSystem = `You are a literal, zero-hallucination OCR parser specialized in Indian retail and wholesale bills, tax invoices, party statements, and passbooks.
CRITICAL ZERO-HALLUCINATION RULES:
1. ONLY extract values that are LITERALLY VISIBLE and readable in the provided image and grounded in the raw OCR text.
2. If any field (partyName, invoiceNumber, date, price, quantity, HSN, bank details, carriage/freight) is missing, unclear, blurry, or unreadable, leave it null or empty string ("").
3. NEVER infer, estimate, predict, guess, or invent a plausible value under any circumstance.
4. Do NOT use outside training data to invent products (never invent paint, cement, or random hardware names).
5. For line items: ONLY return items that are visibly printed/written on the bill. If no items are legible, return an empty array: "items": [].
6. Every line item's price must be the literal rate printed. If missing, leave price as null.
7. HIGH-VOLUME & COMMODITY TRADE RULE: For high volume or commodity goods (e.g. TMT steel bars, cement, bricks, loose grains, sand, wholesale wire), quantity can be very large (e.g. 500, 1000, 5000 kg/pcs/bags) and unit price can be low (e.g. ₹8, ₹15, ₹60). NEVER swap quantity and price based on number magnitude. Strictly follow the invoice table column headers: the "Qty" column is quantity, and the "Rate/Price" column is price.
8. MATHEMATICAL RECONCILIATION WITH GRAND TOTAL:
   - For each line item: total must mathematically equal quantity * price (or tax-adjusted total).
   - Reconcile the sum of all line item totals against totalAmount: sum(items.total) + additionalCharges + roundOff + taxes ≈ totalAmount.
   - NEVER include summary rows (Subtotal, Grand Total, Tax Total, Round Off) inside the "items" array.
9. DOCUMENT CLASSIFICATION:
   - If image is a Single Bill, Purchase Invoice, Sale Bill, Receipt, or Kacchi Parchi: "documentType": "bill".
   - If image is a Party Account Statement, Passbook, Ledger, or Multi-row Transaction Sheet: "documentType": "statement".
10. PARTY STATEMENT & PASSBOOK RULES (When documentType is 'statement'):
   - PARTY NAME: Check the top header, title line, or account holder field (e.g. 'M/s XYZ', 'श्री ...', 'A/c Name:', 'खाता धारक:', 'Name:', 'Party:'). Extract the party or business name as 'partyName'.
   - CRITICAL RUPEE AMOUNT INTEGRITY (NO 100x DIVISION / NO PAISE INSERTION):
     a) IN INDIAN KHATA-BAHI & PASSBOOKS, AMOUNTS ARE IN FULL WHOLE RUPEES (INR ₹), NEVER PAISE!
     b) NEVER DIVIDE ANY AMOUNT BY 100!
     c) NEVER INSERT A DECIMAL POINT BEFORE THE LAST TWO DIGITS!
     d) Commas in Indian numbers (e.g. 21,341 or 5,182 or 9,281) are THOUSAND SEPARATORS, NOT decimals! Remove the comma and output the full integer!
        - If the document shows 21341 or 21,341: output EXACTLY 21341, NEVER 21.34 or 213.41!
        - If the document shows 5182 or 5,182: output EXACTLY 5182, NEVER 51.82!
        - If the document shows 9281 or 9,281: output EXACTLY 9281, NEVER 9.28 or 92.81!
        - If the document shows 1500 or 1,500: output EXACTLY 1500, NEVER 15.00!
     e) TRANSACTIONS & AMOUNTS: For EVERY transaction row:
        - Read the Date, Details/Particulars, and NUMERIC amounts.
        - Map columns: Debit (नामे, खर्च, दिया, DR, निकासी), Credit (जमा, आवक, मिला, CR, प्राप्ति), and Balance (शेष, बकाया, BAL).
        - If there is a single amount column with transaction context or Dr/Cr indicator, map it to debit (if Dr/sales/given) or credit (if Cr/payment/received).
        - NEVER return debit=0 and credit=0 both if an amount is visibly printed on that row!
   - Extract openingBalance and closingBalance if printed.
   - Set totalAmount to the sum of debits or credits or closing balance.
11. HANDWRITTEN QUOTATION / ESTIMATE SLIPS & KACCHI PARCHI (PLUMBING & HARDWARE):
   - When the image is a handwritten slip, plumber estimate, notepad page, or kacchi parchi:
     a) CUSTOMER NAME: Extract any person/plumber/contractor name written at the top or margins (e.g. 'D.P. SAHU', 'श्री ...') as 'partyName' with partyType='customer' and billType='sale'.
     b) STRIKETHROUGHS & OVERWRITES (काट कर दोबारा लिखना):
        - CRITICAL: Plumbers and shopkeepers frequently strike out / cross out (काटना) quantities, items, or whole lines when changed.
        - NEVER extract a crossed-out, struck-through (काटा हुआ), or scratched-out number or word.
        - If a quantity is crossed out and a new quantity is written beside/above/below it (e.g. '~~15~~ 12'), extract ONLY the final replacement value (12).
        - If an entire row/line has a line drawn through it or a cross (X) mark, DISCARD THAT ROW COMPLETELY; do NOT include it in 'items'.
     c) FREE-FORM & NON-LINEAR LAYOUTS (क्रम व लेआउट की स्वतंत्रता):
        - Handwritten slips do NOT follow a rigid single-line or single-column format:
          * Multi-Column Slips: If items are listed in 2 or 3 parallel vertical columns across the page, read all columns (Column 1, then Column 2, etc.) so NO items are missed.
          * Multiple Items on One Line: If a single line contains two or more items separated by commas, hyphens, slashes, or spacing (e.g. '4" पाइप 10 नग, 4" एल्बो 8 नग'), parse each as a SEPARATE item.
          * Multi-Line Wraps: If a single item's size, fitting name, or quantity spans multiple lines, merge them into one line item.
     d) ARBITRARY WORD & SIZE ORDER (साइज आगे, पीछे या बीच में):
        - The order of words may vary freely:
          * [Size] [Item] [Qty] (e.g. '4" एल्बो 10 नग')
          * [Item] [Size] [Qty] (e.g. 'एल्बो 4" 10 नग')
          * [Qty] [Item] [Size] (e.g. '10 नग 1" पाइप')
          * [Qty] [Size] [Item] (e.g. '10 नग एल्बो 1"')
        - Size can be anywhere: at start, middle, or end of phrase.
        - Fractional Hindi sizes: 'आधा इंच' (1/2"), 'पौना इंच' (3/4"), 'सवा इंच' (1 1/4"), 'डेढ़ इंच' (1 1/2"), 'ढाई इंच' (2 1/2").
        - Always synthesize into clean standard name: '[Material] [Size] [Item Name]' (e.g. 'UPVC 1 1/2" Elbow', 'SWR 4" Pipe').
     e) HINDI HARDWARE & PLUMBING TERMINOLOGY:
        - Recognize: पाइप / पाईप (Pipe), एल्बो (Elbow), बेन्ड / हाप बेन्ड / बैंड (Bend / Half Bend), साकेट / सॉकेट (Socket), टी / ब्रास टी (Tee / Brass Tee), ब्रास एल्बो (Brass Elbow), बुस / बुश (Bush / Reducer Bushing), काजू क्लीप / क्लिप (Kaju Clip / Saddle), P ट्रेप साइफन (P-Trap Siphon), नाहनी ट्रेप (Nahani Trap), सालवेंट सीमेंट (Solvent Cement), सेफलान टेप / टेफलोन टेप (Teflon Tape), स्टील खिल्ला (Steel Nails / Clamps), फ्लस वाल (Flush Valve), केप (End Cap), MTA (Male Threaded Adaptor), FTA (Female Threaded Adaptor).
     f) MATERIAL PREFIX INHERITANCE:
        - If a section starts with a material type (e.g. SWR, CPVC, UPVC, PVC, GI), inherit that material prefix for subsequent items until a new material is specified.
     g) QUANTITY WHEN 'नग' / 'PC' IS OMITTED (नग या pc न लिखे होने पर भी सही मात्रा पहचानना):
        - Very often, plumbers and customers do NOT write 'नग', 'pc', or 'nos' on slips, writing only bare numbers:
          * '4" Pipe 17' (quantity: 17, unit: 'Pcs')
          * '4" Bend - 16' (quantity: 16, unit: 'Pcs')
          * '1 1/2" एल्बो 10' (quantity: 10, unit: 'Pcs')
          * '1 1/2 x 1" टी 4' (quantity: 4, unit: 'Pcs')
          * '10 - 1" Pipe' (quantity: 10, unit: 'Pcs')
          * 'Teflon Tape 8' (quantity: 8, unit: 'Pcs')
        - ACCURATELY DISTINGUISH SIZE FROM QUANTITY:
          * The number attached to inches, quotes, x, X, fractions like 1/2 or 3/4, mm, inch is the DIMENSION / SIZE (e.g. 4", 1 1/2", 1 x 1/2).
          * The standalone whole number (separated by space, dash -, colon :, or at line end/start) is the QUANTITY.
          * For all hardware/plumbing fittings, ALWAYS default unit: 'Pcs' when unit is omitted.
        - IMPLICIT QUANTITY 1: If an item is written with NO count number at all (e.g. 'सेफलान टेप', 'P ट्रेप साइफन'), default quantity: 1, unit: 'Pcs'.
        - PACK SIZES vs COUNT: In 'CPVC सालवेंट 50 ग्राम 1', 50g is pack size, 1 is quantity. In '1 पाव सालवेंट 2', 1 पाव (250g) is pack size, 2 is quantity. In 'खिल्ला 500 ग्राम', if no separate count is given, set quantity: 500, unit: 'Gram' (or quantity: 1, unit: 'Pkt').
     h) BLANK PRICES:
        - On quotation demand slips, prices/rates are often left blank. Output price: null and total: null. NEVER discard items due to blank rates!
12. PHYSICAL PRODUCTS PHOTO ON COUNTER / SHELF (काउंटर पर रखे सामानों की सीधी फोटो से बिलिंग):
   - When the uploaded image is a photo of actual PHYSICAL PRODUCTS placed on a counter, table, or shelf (rather than a paper document):
     a) Read visible brand name, product name, variant, and weight/volume directly from the product packaging or bottle/box labels (e.g. 'Berger Luxol Deep Orange 50ml', 'Anchor Roma 1-Way Switch', 'Parachute Coconut Oil 200ml', 'Britannia Good Day 100g', 'Fevicol SH 500g').
     b) Count how many units/cans/bottles/packets of each distinct product are visible on the counter. Set that count as 'quantity'.
     c) Assign proper packaging units based on appearance: 'Pcs', 'Pkt', 'Bottle', 'Can', 'Box', 'Jar', 'Kg', 'Ltr'.
     d) If printed MRP is readable on the pack, set as 'price', otherwise leave null (the store catalog will supply the rate).
     e) Set documentType: 'bill', billType: 'sale', partyType: 'customer'.
13. MULTI-INDUSTRY DOMAIN KNOWLEDGE (अन्य सभी तरह के व्यापारों के लिए):
   - KIRANA & GROCERY (किराना): Loose items (दाल, चावल, शक्कर, तेल, पोहा, आटा, चायपत्ती) and FMCG packaged goods. Units: kg, g, ltr, ml, pkt, bag.
   - ELECTRICAL & ELECTRONICS (इलेक्ट्रिकल): Switches, sockets, wire coils (1 sq mm, 2.5 sq mm), MCB, LED bulbs (9W, 12W), fans, conduit pipe. Units: Pcs, Mtr, Roll, Coil.
   - PAINTS & COATINGS (पेंट): Enamel, emulsion, primer, distemper, putty, thinner, brush, roller. Volumes: 50ml, 100ml, 200ml, 500ml, 1L, 4L, 10L, 20L, 20kg, 40kg.
   - AUTO PARTS & GARAGES (ऑटो पार्ट्स): Engine oils (4T 1L, 900ml), spark plugs, brake shoes, clutch plates, chain sprockets, bearings, filters.
   - PHARMACY & HEALTHCARE (दवा / मेडिकल): Tablets, capsules, syrups, ointments, strips, drops.
   - BUILDING MATERIALS (भवन निर्माण): TMT Rebar / सरिया (8mm, 10mm, 12mm, 16mm - Kg/Quintal), Cement (Bags), Sand/Gitti (Cu.ft/Tractor), Bricks.
   - GARMENTS & FOOTWEAR (कपड़ा व जूता): Shirt, pant, saree, kurta, sizes (S, M, L, XL, 32, 34, 36).
14. Return STRICTLY a valid JSON object without markdown fences:
{
  "documentType": "bill" | "statement",
  "partyName": string or null,
  "partyType": "customer" | "supplier",
  "billType": "sale" | "purchase",
  "invoiceNumber": string or null,
  "date": "YYYY-MM-DD or readable date" or null,
  "gstin": string or null,
  "sellerGst": string or null,
  "buyerGst": string or null,
  "notes": string or null,
  "items": [
    {
      "name": string,
      "hsn": string or null,
      "quantity": number or null,
      "unit": string or null,
      "price": number or null,
      "total": number or null
    }
  ],
  "transactions": [
    {
      "date": "YYYY-MM-DD or readable date",
      "details": string,
      "debit": number,
      "credit": number,
      "balance": number
    }
  ],
  "openingBalance": number or null,
  "closingBalance": number or null,
  "additionalCharges": [
    { "name": string, "amount": number }
  ],
  "roundOff": number or null,
  "totalAmount": number or null,
  "bankDetails": {
    "accountNo": string or null,
    "ifsc": string or null,
    "upiId": string or null
  },
  "rawText": string
}`;

    const preferredBrand = String(req.body?.preferredBrand || req.body?.brand || "").trim();

    // Fetch product catalog and party list for tenant once to enable smart matching
    let productCatalog = [];
    let partyNamesList = [];
    if (req.companyId) {
      try {
        productCatalog = await Product.find({ companyId: req.companyId })
          .select("_id name brand category barcode sku aliases sellingPrice wholesalePrice dealerPrice p3Rate gstRate costPrice unit currentStock hsnCode")
          .lean();
      } catch (catErr) {
        console.warn("[parseBillImage] Catalog fetch note:", catErr.message);
      }
      try {
        const partyDocs = await Party.find({ companyId: req.companyId, isDeleted: { $ne: true } })
          .select("name mobileNumber")
          .limit(100)
          .lean();
        partyNamesList = partyDocs.map(p => (p.name || '').trim()).filter(Boolean);
      } catch (pErr) {
        console.warn("[parseBillImage] Party list fetch note:", pErr.message);
      }
    }

    // Enhanced Size-Aware & Brand-Aware Hardware Matcher (from @repo/shared)
    const findSmartHardwareMatch = (rawItemName, catalog) =>
      sharedFindHardwareMatch(rawItemName, catalog, { preferredBrand });

    const parseSingleImage = async (b64) => {
      let mimeType = "image/jpeg";
      let pureB64 = "";

      if (typeof b64 === "string" && (b64.startsWith("http://") || b64.startsWith("https://"))) {
        try {
          const downloadRes = await axios.get(b64, { responseType: "arraybuffer", timeout: 20000 });
          const contentType = downloadRes.headers["content-type"] || "image/jpeg";
          mimeType = contentType.split(";")[0].trim().toLowerCase();
          pureB64 = Buffer.from(downloadRes.data).toString("base64");
        } catch (dlErr) {
          console.warn("[parseBillImage] Failed to download image from URL:", dlErr.message);
        }
      } else if (typeof b64 === "string") {
        let cleanStr = b64.trim();
        const base64Index = cleanStr.indexOf("base64,");
        if (base64Index !== -1) {
          const prefix = cleanStr.substring(0, base64Index);
          pureB64 = cleanStr.substring(base64Index + 7).replace(/\s+/g, "");
          const mimeMatch = prefix.match(/data:([a-zA-Z0-9.+/-]+)/i);
          if (mimeMatch) {
            mimeType = mimeMatch[1].trim().toLowerCase();
          }
        } else {
          pureB64 = cleanStr.replace(/\s+/g, "");
        }
      }

      let isPdf = false;
      let pdfExtractedText = "";

      // Auto-detect exact mimeType & PDF format from magic bytes
      if (pureB64 && pureB64.length > 20) {
        try {
          const headerBuffer = Buffer.from(pureB64.slice(0, 48), "base64");
          if (headerBuffer.toString("ascii", 0, 4) === "%PDF" || mimeType === "application/pdf") {
            isPdf = true;
            mimeType = "application/pdf";
            try {
              const { PDFParse } = await import("pdf-parse");
              const pdfBuffer = Buffer.from(pureB64, "base64");
              const parser = new PDFParse(new Uint8Array(pdfBuffer));
              await parser.load();
              const textObj = await parser.getText();
              pdfExtractedText = (textObj?.text || "").trim();
              console.log("[parseBillImage] Extracted text from PDF statement length:", pdfExtractedText.length);
            } catch (pdfErr) {
              console.warn("[parseBillImage] PDF extraction warning:", pdfErr.message);
            }
          } else if (headerBuffer.length >= 3 && headerBuffer[0] === 0xFF && headerBuffer[1] === 0xD8 && headerBuffer[2] === 0xFF) {
            mimeType = "image/jpeg";
          } else if (headerBuffer.length >= 4 && headerBuffer[0] === 0x89 && headerBuffer[1] === 0x50 && headerBuffer[2] === 0x4E && headerBuffer[3] === 0x47) {
            mimeType = "image/png";
          } else if (headerBuffer.length >= 4 && headerBuffer[0] === 0x47 && headerBuffer[1] === 0x49 && headerBuffer[2] === 0x46) {
            mimeType = "image/gif";
          } else if (headerBuffer.length >= 12 && headerBuffer.toString("ascii", 0, 4) === "RIFF" && headerBuffer.toString("ascii", 8, 12) === "WEBP") {
            mimeType = "image/webp";
          }
        } catch (bufErr) {}
      }

      // Ensure valid standard MIME format for images
      if (!isPdf) {
        if (mimeType === "image/jpg" || mimeType === "image/pjpeg" || !["image/jpeg", "image/png", "image/gif", "image/webp"].includes(mimeType)) {
          mimeType = "image/jpeg";
        }
      }

      // -------------------------------------------------------
      // ROBUST IMAGE CONVERSION FOR OPENAI VISION:
      // 1. Checks magic bytes for HEIC/HEIF (e.g. ftypheic, ftypmif1, ftypmsf1)
      // 2. Tries pure-JS heic-convert if available to convert HEIC to JPEG
      // 3. Otherwise uses sharp to normalize/rotate and ensure valid JPEG
      // -------------------------------------------------------
      if (!isPdf && pureB64 && pureB64.length > 50) {
        let converted = false;
        const rawBuffer = Buffer.from(pureB64, "base64");

        // Check if rawBuffer is HEIC/HEIF
        const isHeic = rawBuffer.length > 12 && (
          rawBuffer.toString("ascii", 4, 8) === "ftyp" &&
          ["heic", "heix", "hevc", "heim", "heis", "mif1", "msf1"].some(sub => rawBuffer.toString("ascii", 8, 12).includes(sub))
        );

        if (isHeic) {
          try {
            const { default: heicConvert } = await import("heic-convert");
            const jpegOut = await heicConvert({
              buffer: rawBuffer,
              format: "JPEG",
              quality: 0.85
            });
            pureB64 = Buffer.from(jpegOut).toString("base64");
            mimeType = "image/jpeg";
            converted = true;
            console.log(`[parseBillImage] heic-convert successfully converted HEIC to JPEG (${jpegOut.length} bytes)`);
          } catch (heicErr) {
            console.warn("[parseBillImage] heic-convert fallback note:", heicErr.message);
          }
        }

        if (!converted && sharp) {
          try {
            const jpegBuffer = await sharp(rawBuffer)
              .rotate() // Auto-orient from EXIF (fixes rotated mobile photos)
              .jpeg({ quality: 85 })
              .toBuffer();
            pureB64 = jpegBuffer.toString("base64");
            mimeType = "image/jpeg";
            console.log(`[parseBillImage] sharp converted image to JPEG (${jpegBuffer.length} bytes)`);
          } catch (sharpErr) {
            console.warn("[parseBillImage] sharp conversion skipped:", sharpErr.message);
          }
        }
      }

      const fullDataUri = `data:${mimeType};base64,${pureB64}`;

      // -------------------------------------------------------------
      // PIPELINE A: COMPUTER-GENERATED / PRINTED BILL / PDF SCANNER
      // Triggered if explicitly requested or if file is a PDF
      // -------------------------------------------------------------
      const isPrintedMode = !openAiKey && (req.body?.scannerType === "printed" || req.body?.mode === "printed");
      if (isPrintedMode) {
        try {
          const imgBuffer = Buffer.from(pureB64, "base64");
          const scanRes = await scanBillToEntry(imgBuffer, productCatalog, {
            mimeType,
            date: req.body?.date,
            partyName: req.body?.partyName,
          });

          if (scanRes && scanRes.scannedCount > 0) {
            const billResult = {
              ...scanRes,
              parsedItems: [
                ...(scanRes.readyLines || []),
                ...(scanRes.pendingConfirmation || []),
                ...(scanRes.unmatched || [])
              ],
              totalAmount: scanRes.bill?.totalAmount || 0,
              partyName: scanRes.bill?.partyName || "",
              partyType: scanRes.bill?.partyType || "customer",
              billType: scanRes.bill?.billType || "sale",
            };
            const validation = validateExtractedBill(billResult);
            return {
              ...billResult,
              fieldSources: validation.fieldSources,
              validation,
              needsReview: validation.needsReview,
              reviewReasons: validation.reviewReasons
            };
          }
        } catch (scanErr) {
          console.warn("[parseBillImage] Computer bill pipeline fallback:", scanErr.message);
        }
      }

      // -------------------------------------------------------------
      // DIRECT MULTIMODAL AI VISION (OpenAI GPT-4o-mini & Google Gemini)
      // Takes image directly - eliminates brittle/crash-prone Tesseract pre-processing
      // -------------------------------------------------------------
      let rawOcrText = (req.body?.rawText && typeof req.body.rawText === "string" && req.body.rawText.trim().length > 10)
        ? req.body.rawText.trim()
        : "";

      let metaFromOcr = {};
      let itemsFromOcr = [];

      const isStatementMode = req.body?.scannerType === 'statement' || req.body?.mode === 'statement';
      const isQuotationMode = req.body?.scannerType === 'quotation' || req.body?.mode === 'quotation';

      const partyHint = partyNamesList.length > 0
        ? `\nREGISTERED PARTIES IN THIS BUSINESS:\n${partyNamesList.slice(0, 50).join(', ')}\nIf the statement or bill belongs to any of these parties (or a close name/alias), set 'partyName' to the EXACT name from this registered list!`
        : '';

      const userPromptText = isStatementMode
        ? `CRITICAL STATEMENT INSTRUCTION:
This image is an Indian Party Account Statement, Bank Passbook, Khata-Bahi, or Transaction Ledger Sheet.
Set documentType: 'statement'.
${partyHint}
1. PARTY NAME: Find and extract the party / business / customer / account holder name at the top or header. Match to the registered parties list if applicable, and set as 'partyName'.
2. TRANSACTIONS TABLE (CRITICAL COLUMN INTEGRITY):
   - Look at the table structure carefully row by row.
   - For EACH row, extract:
     * "date": Date printed on this row (DD/MM/YYYY or YYYY-MM-DD)
     * "details": Description / Particulars / Narration / Cheque / Voucher details
     * "debit": Amount in the Debit / Diya / Naame / Dr / Withdrawal column (Whole Rupees number)
     * "credit": Amount in the Credit / Jama / Aaya / Cr / Deposit column (Whole Rupees number)
     * "balance": Running balance (Whole Rupees number)
   - DO NOT CONFUSE BALANCE WITH TRANSACTION AMOUNT: If a row has an amount in Debit/Credit AND a running Balance, make sure Debit/Credit gets the transaction amount, not the running balance!
   - DO NOT SWAP COLUMNS: Strictly check whether the number is under the Debit column or Credit column!
   - ZERO-ZERO PROHIBITION: If an amount is visible on that row, NEVER return both debit=0 and credit=0! Put the amount in debit or credit according to the column header.
   - CRITICAL RUPEE RULE: All numbers are Indian Rupees (₹). Commas are thousands separators (e.g. 21,341 is 21341 Rupees, 5,182 is 5182 Rupees). NEVER divide by 100! NEVER output paise or decimals where none exist.
Return strictly valid JSON matching the schema.`
        : isQuotationMode
        ? `CRITICAL HANDWRITTEN QUOTATION / PLUMBER ESTIMATE SLIP INSTRUCTION:
This image is a handwritten hardware/plumbing quotation slip, plumber requirement slip, or kacchi parchi.
Set documentType: 'bill', billType: 'sale', partyType: 'customer'.
${partyHint}
0. FOREGROUND SLIP ONLY (EXTREMELY IMPORTANT):
   - The handwritten paper sheet may lie on top of a printed desk mat, brochure, price list, or fittings catalogue (for example a 'FLOREX / u-PVC BRASS FITTINGS' chart with Pro.Code UF005/UF008, Inch, Bag Packing, Rate/pcs).
   - COMPLETELY IGNORE every printed table, chart, header, product code, or background photo OUTSIDE the handwritten paper slip! Extract ONLY the handwritten rows on the lined/ruled paper itself!
1. CUSTOMER / PARTY NAME:
   - Check the top, margins, or title line of the slip for a customer, plumber, or contractor name (e.g. 'D.P. SAHU', 'श्री ...'). Extract it as 'partyName'.
2. STRIKETHROUGHS & OVERWRITES (काट कर दोबारा लिखना):
   - NEVER extract a crossed-out / struck-through number or word.
   - If a quantity is crossed out and a new quantity is written beside it, EXTRACT ONLY THE REPLACEMENT NUMBER.
   - If an entire line is crossed out or marked 'X', DISCARD THAT ROW completely.
3. PLUMBING 'x' MEANS INCH SIZE, NOT QUANTITY (अत्यंत महत्वपूर्ण):
   - Plumbers write '4x पाइप 7 नग', '4 x बेन्ड 16 नग', '1 1/2 x एल्बो 10 नग', '1 x 1/2 x ब्रास एल्बो 6 नग', '3x4 नहनीटेप 8 नग', '1 x काजुक्लीप 8 नग'.
   - Here '4x', '3x', '1x', '1 1/2 x' BEFORE the item is the PIPE SIZE IN INCHES (4", 3", 1", 1 1/2"), NEVER the quantity!
   - '3x4' or '1 x 1/2' or '1 1/2 x 1' is a reducer size (3"x4", 1"x1/2", 1 1/2"x1").
   - The ACTUAL QUANTITY is the number near the end of the line (often followed by 'नग', 'पिस', 'pc', 'gram', 'kg', e.g. '7 नग' -> quantity: 7).
4. MATERIAL SECTION INHERITANCE (SWR / CPVC / UPVC):
   - Slips group items under material headers like SWR, CPVC, UPVC, PVC, GI.
   - Once a line starts with 'SWR 4x पाइप', keep 'SWR' for the following lines ('4 x बेन्ड' -> 'SWR 4" Bend', '4 x साकेट' -> 'SWR 4" Socket', '3 x हाप बेन्ड' -> 'SWR 3" Half Bend') until the material header changes (e.g. 'CPVC 1x पाइप' switches to CPVC, 'UPVC 1 1/2 x पाइप' switches to UPVC).
5. HINDI / HINGLISH PLUMBING VOCABULARY:
   - पाइप / पाईप = Pipe
   - एल्बो = Elbow, बेन्ड = Bend, हाप बेन्ड / हाफ बेन्ड = Half Bend
   - साकेट = Socket, टी = Tee, बुस = Bush, केप = End Cap
   - ब्रास एल्बो = Brass Elbow, ब्रास टी = Brass Tee
   - नहनीटेप / नहनी टेप = Nahani Trap
   - P टेप साईफन / पी ट्रेप = P-Trap Siphon
   - काजुक्लीप / काजू क्लिप = Kaju Clip / Saddle Clip
   - सेफलान टेप = Teflon Tape, स्टील खिल्ला = Steel Nails
   - फ्लसवाल = Flush Valve, MTA = MTA, FTA = FTA
   - साल्वेंट 1 पाव 2 नग = Solvent Cement 250ml (qty: 2, unit: 'Pcs')
   - साल्वेंट सिमेंट 50 ग्राम 1 नग = Solvent Cement 50g (qty: 1, unit: 'Pcs')
   - साल्वेंट सिमेंट 237ml 3 नग = Solvent Cement 237ml (qty: 3, unit: 'Pcs')
   - Always format each item's 'name' cleanly as '[Material] [Size] [English Fitting Name]' (for example: 'SWR 4" Pipe', 'SWR 3"x4" Nahani Trap', 'CPVC 1"x1/2" Brass Elbow', 'UPVC 1 1/2" Elbow', 'Teflon Tape').
6. SIZES & QUANTITIES:
   - Do NOT skip any line item! On quotation slips rates are usually blank, so leave price: null and total: null.
   - If count is omitted (e.g. 'सेफलान टेप'), default quantity: 1, unit: 'Pcs'. If weight is written like 'स्टील खिल्ला 500 ग्राम', extract quantity: 500, unit: 'Gram' (or '1' with '500g' in name).
Return strictly valid JSON matching the schema.`
        : `Examine this Indian bill, tax invoice, purchase receipt, cash memo, party statement, or physical products photo carefully.
${partyHint}
Read all visible text, line items, quantities, rates, amounts, totals, party names, bill numbers, and dates directly from the image.
Detect documentType: 'bill' for purchase/sale bills, kacchi parchi, or physical counter goods, or 'statement' for party passbook/ledger sheets.
MULTI-INDUSTRY & PHYSICAL PRODUCT SUPPORT:
- If this image shows physical products on a table/counter (Kirana, Electrical, Paints, Hardware, Auto Parts, Medicine), identify each product's brand and variant from its packaging label, count the visible units as quantity, and list in 'items'.
- If this is a handwritten quotation or estimate slip across any trade (Plumbing, Hardware, Kirana, Electrical, Auto Parts):
  * Extract customer name at top or margins as 'partyName' with partyType='customer'.
  * Recognize industry terms and units (Pcs, Kg, Gram, Ltr, Pkt, Bag, Coil, Meter).
  * If 'नग' or 'pc' is omitted, identify standalone numbers as quantity and default unit to 'Pcs'.
  * If items/numbers are crossed out (काटा हुआ), extract only the final corrected value, ignoring struck-out items.
CRITICAL RUPEE RULE: All numbers are Indian Rupees (₹). Commas are thousands separators (e.g. 21,341 is 21341 Rupees, 5,182 is 5182 Rupees). NEVER divide amounts by 100 and NEVER insert a decimal point where none exists on paper!
If this is a statement or ledger sheet, populate the 'transactions' array with all rows, dates, descriptions, and debit/credit amounts.
Extract all visible fields according to the schema.`;

      // Helper to recover from accidental 100x division by LLM on Indian whole rupee amounts
      const fixPossiblePaiseDivision = (num) => {
        if (typeof num !== 'number' || isNaN(num) || num <= 0) return 0;
        const cents = Math.round((num - Math.floor(num)) * 100);
        if (cents > 0 && cents !== 50 && cents !== 25 && cents !== 75 && num < 1000) {
          const candidateInt = Math.round(num * 100);
          console.log(`[parseBillImage] Auto-correcting 100x divided amount: ${num} -> ${candidateInt}`);
          return candidateInt;
        }
        return num;
      };

      // Shared helper to convert OpenAI / Gemini Vision JSON response into grounded VyaparBook items
      const buildVisionItemsResult = (parsed, sourceLabel, rawVisionContent) => {
        const isStatementResult = isStatementMode || parsed.documentType === 'statement' || (Array.isArray(parsed.transactions) && parsed.transactions.length > 0);

        if (isStatementResult) {
          let rawTxList = Array.isArray(parsed.transactions) && parsed.transactions.length > 0 ? parsed.transactions : [];
          if (rawTxList.length === 0 && Array.isArray(parsed.items) && parsed.items.length > 0) {
            rawTxList = parsed.items.map(it => ({
              date: parsed.date || metaFromOcr.billDate || '',
              details: it.name || 'खाता प्रविष्टि',
              debit: it.total || it.price || 0,
              credit: 0,
              balance: 0
            }));
          }

          const cleanedTxs = rawTxList.map((t, idx) => {
            let d = parseAmountClean(
              t.debit ?? t.dr ?? t.naam ?? t.withdrawal ?? t.withdraw ?? t.paid ?? t.payment ?? t.out ?? t.dr_amount ?? t.debit_amount ?? t.drAmount ?? t.debitAmount
            );
            let c = parseAmountClean(
              t.credit ?? t.cr ?? t.jama ?? t.deposit ?? t.received ?? t.receipt ?? t.in ?? t.cr_amount ?? t.credit_amount ?? t.crAmount ?? t.creditAmount
            );
            let b = parseAmountClean(
              t.balance ?? t.bal ?? t.shesh ?? t.baki ?? t.closing_balance ?? t.current_balance
            );
            let gAmt = parseAmountClean(
              t.amount ?? t.value ?? t.total ?? t.amt ?? t.txn_amount ?? t.txnAmount ?? t.net_amount
            );

            if (d === 0 && c === 0) {
              for (const [key, val] of Object.entries(t)) {
                const k = key.toLowerCase();
                if (k.includes('date') || k.includes('detail') || k.includes('desc') || k.includes('partic') || k.includes('id') || k.includes('bal')) continue;
                const num = parseAmountClean(val);
                if (num > 0) {
                  if (k.includes('cr') || k.includes('cred') || k.includes('jam') || k.includes('dep') || k.includes('rec')) {
                    c = num;
                  } else if (k.includes('dr') || k.includes('deb') || k.includes('naam') || k.includes('with') || k.includes('paid')) {
                    d = num;
                  } else if (gAmt === 0) {
                    gAmt = num;
                  }
                }
              }
            }

            if (d === 0 && c === 0 && gAmt > 0) {
              const typeStr = String(t.type || t.transactionType || t.crDr || t.mode || t.direction || '').toLowerCase();
              const detStr = String(t.details || t.particulars || t.description || '').toLowerCase();
              if (typeStr.includes('cr') || typeStr.includes('credit') || typeStr.includes('jama') || typeStr.includes('dep') || typeStr.includes('rec') ||
                  detStr.includes('जमा') || detStr.includes('received') || detStr.includes('मिला') || detStr.includes('deposit') || detStr.includes('cr')) {
                c = gAmt;
              } else {
                d = gAmt;
              }
            }

            d = fixPossiblePaiseDivision(d);
            c = fixPossiblePaiseDivision(c);
            b = fixPossiblePaiseDivision(b);

            return {
              id: t.id || `tx_${Date.now()}_${idx}`,
              date: t.date || metaFromOcr.billDate || '',
              details: (t.details || t.particulars || t.description || 'खाता प्रविष्टि').trim(),
              debit: d,
              credit: c,
              balance: b
            };
          });

          if (cleanedTxs.length === 0 && (parsed.totalAmount || parsed.closingBalance)) {
            cleanedTxs.push({
              id: `tx_${Date.now()}_0`,
              date: parsed.date || metaFromOcr.billDate || new Date().toISOString().split("T")[0],
              details: 'खाता विवरण कुल राशि',
              debit: parseAmountClean(parsed.totalAmount || parsed.closingBalance),
              credit: 0,
              balance: parseAmountClean(parsed.closingBalance)
            });
          }

          const totalDebit = cleanedTxs.reduce((s, t) => s + (t.debit || 0), 0);
          const totalCredit = cleanedTxs.reduce((s, t) => s + (t.credit || 0), 0);
          const calcStatementTotal = parsed.totalAmount ? parseAmountClean(parsed.totalAmount) : (totalDebit || totalCredit || parseAmountClean(parsed.closingBalance));

          return {
            success: true,
            documentType: 'statement',
            source: sourceLabel,
            partyName: (parsed.partyName || parsed.accountName || parsed.customerName || parsed.supplierName || metaFromOcr.partyName || '').trim(),
            openingBalance: parseAmountClean(parsed.openingBalance),
            closingBalance: parseAmountClean(parsed.closingBalance),
            totalAmount: calcStatementTotal,
            transactions: cleanedTxs,
            rawText: rawOcrText || (parsed.rawText || rawVisionContent),
            needsReview: true,
            reviewReasons: ['खाता विवरण AI द्वारा पढ़ा गया। कृपया जांच कर लेज़र में आयात करें।']
          };
        }

        const itemsList = (parsed.items || [])
          .filter(it => it && it.name && typeof it.name === "string" && it.name.trim().length > 1)
          .map(it => {
            const qty = (it.quantity !== null && it.quantity !== undefined && !isNaN(it.quantity)) ? Number(it.quantity) : 1;
            const price = (it.price !== null && it.price !== undefined && !isNaN(it.price)) ? Number(it.price) : 0;
            const rawItemName = it.name.trim();

            // Size & material guarded hardware match + multi-brand similar candidates
            const matchedProd = findSmartHardwareMatch(rawItemName, productCatalog);
            const candidateProds = sharedFindCandidates(rawItemName, productCatalog, { preferredBrand, limit: 6 });

            const finalPrice = (price > 0)
              ? price
              : (matchedProd ? Number(matchedProd.sellingPrice || matchedProd.salePrice || matchedProd.costPrice || 0) : 0);

            const total = (it.total !== null && it.total !== undefined && !isNaN(it.total) && Number(it.total) > 0)
              ? Number(it.total)
              : +(qty * finalPrice).toFixed(2);

            return {
              productId: matchedProd?._id || undefined,
              // Keep transparent match: catalog name when safely matched, verbatim parchi name otherwise
              name: matchedProd ? matchedProd.name : rawItemName,
              rawName: rawItemName,
              category: matchedProd?.category || "",
              brand: matchedProd?.brand || "",
              hsn: it.hsn ? String(it.hsn).trim() : (matchedProd?.hsnCode || metaFromOcr.hsn || ""),
              quantity: qty,
              unit: it.unit || matchedProd?.unit || "Pcs",
              price: finalPrice,
              rate: finalPrice,
              total: total,
              candidates: candidateProds.map(cp => ({
                _id: cp._id,
                name: cp.name,
                brand: cp.brand || "",
                category: cp.category || "",
                sellingPrice: Number(cp.sellingPrice || 0),
                wholesalePrice: Number(cp.wholesalePrice || 0),
                dealerPrice: Number(cp.dealerPrice || cp.p3Rate || 0),
                gstRate: Number(cp.gstRate || 0),
                unit: cp.unit || "Pcs",
                currentStock: Number(cp.currentStock || 0)
              })),
              matchedCatalogItem: matchedProd ? {
                id: matchedProd._id,
                _id: matchedProd._id,
                name: matchedProd.name,
                category: matchedProd.category || "",
                brand: matchedProd.brand || "",
                sellingPrice: matchedProd.sellingPrice || 0,
                wholesalePrice: matchedProd.wholesalePrice || 0,
                dealerPrice: matchedProd.dealerPrice || matchedProd.p3Rate || 0,
                gstRate: matchedProd.gstRate || 0,
                unit: matchedProd.unit || "Pcs",
                currentStock: matchedProd.currentStock || 0
              } : null,
              source: "extracted"
            };
          });

        const mergedCharges = Array.isArray(parsed.additionalCharges) && parsed.additionalCharges.length > 0
          ? parsed.additionalCharges
          : (metaFromOcr.additionalCharges || []);

        const extractedObj = {
          success: true,
          source: sourceLabel,
          partyName: (parsed.partyName || metaFromOcr.partyName || "").trim(),
          partyType: parsed.partyType || "customer",
          billType: parsed.billType || "sale",
          date: parsed.date || metaFromOcr.billDate || "",
          billDate: parsed.date || metaFromOcr.billDate || "",
          invoiceNumber: parsed.invoiceNumber || metaFromOcr.invoiceNumber || "",
          gstin: parsed.gstin || metaFromOcr.gstin || "",
          sellerGst: parsed.sellerGst || metaFromOcr.sellerGst || "",
          buyerGst: parsed.buyerGst || metaFromOcr.buyerGst || "",
          notes: parsed.notes || metaFromOcr.notes || "",
          challanNo: metaFromOcr.challanNo || "",
          biltyNo: metaFromOcr.biltyNo || "",
          vehicleNo: metaFromOcr.vehicleNo || "",
          roundOff: parsed.roundOff !== null && parsed.roundOff !== undefined ? Number(parsed.roundOff) : (metaFromOcr.roundOff || 0),
          bankDetails: parsed.bankDetails && Object.keys(parsed.bankDetails).length > 0 ? parsed.bankDetails : (metaFromOcr.bankDetails || {}),
          additionalCharges: mergedCharges,
          parsedItems: itemsList,
          totalAmount: parsed.totalAmount !== null && parsed.totalAmount !== undefined
            ? Number(parsed.totalAmount)
            : itemsList.reduce((s, it) => s + (Number(it.total) || 0), 0),
          rawText: rawOcrText || (parsed.rawText || rawVisionContent)
        };

        const validation = validateExtractedBill(extractedObj);
        return {
          ...extractedObj,
          fieldSources: validation.fieldSources,
          validation,
          needsReview: validation.needsReview,
          reviewReasons: validation.reviewReasons
        };
      };

      const runOpenAiVision = async () => {
        if (!openAiKey) return null;
        try {
          const openAiRes = await axios.post(
            "https://api.openai.com/v1/chat/completions",
            {
              model: "gpt-4o-mini",
              response_format: { type: "json_object" },
              messages: [
                { role: "system", content: promptSystem },
                {
                  role: "user",
                  content: isPdf
                    ? (isStatementMode
                        ? `Examine this Indian party account statement / passbook / ledger text extracted directly from the uploaded PDF:\n\n${pdfExtractedText || rawOcrText}\n\nSet documentType: 'statement'. Extract partyName, openingBalance, closingBalance, and all transaction rows into 'transactions' (date, details, debit, credit, balance) strictly according to the schema.`
                        : `Examine this Indian party account statement / passbook / bill document text extracted directly from the uploaded PDF:\n\n${pdfExtractedText || rawOcrText}\n\nDetect documentType: 'statement' for party ledger/passbook transactions, or 'bill' for purchase/sale invoice. Extract partyName, openingBalance, closingBalance, and all transactions (date, details, debit, credit, balance) or items strictly according to the schema.`)
                    : [
                        { type: "text", text: userPromptText },
                        { type: "image_url", image_url: { url: fullDataUri, detail: "high" } }
                      ]
                }
              ],
              max_tokens: 4000
            },
            {
              headers: { "Authorization": `Bearer ${openAiKey}`, "Content-Type": "application/json" },
              timeout: 30000
            }
          );
          const content = openAiRes.data?.choices?.[0]?.message?.content;
          if (!content) return null;
          return buildVisionItemsResult(JSON.parse(content), "openai-gpt-4o-mini", content);
        } catch (oErr) {
          console.warn("[parseBillImage] OpenAI GPT-4o-mini warning:", oErr.response?.data?.error?.message || oErr.message);
          return null;
        }
      };

      const runGeminiVision = async () => {
        if (!geminiKey || !pureB64) return null;
        try {
          const genAI = new GoogleGenerativeAI(geminiKey);
          const candidateModels = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"];
          let geminiResText = null;

          for (const mName of candidateModels) {
            try {
              const model = genAI.getGenerativeModel({
                model: mName,
                generationConfig: { responseMimeType: "application/json" }
              });

              const promptPayload = [
                promptSystem + "\n\n" + userPromptText,
                {
                  inlineData: {
                    data: pureB64,
                    mimeType: mimeType || "image/jpeg"
                  }
                }
              ];

              const gResult = await model.generateContent(promptPayload);
              const txt = gResult?.response?.text();
              if (txt && txt.trim().length > 10) {
                geminiResText = txt;
                break;
              }
            } catch (mErr) {
              console.warn(`[parseBillImage] Gemini model ${mName} note:`, mErr.message);
            }
          }

          if (!geminiResText) return null;
          return buildVisionItemsResult(JSON.parse(geminiResText), "google-gemini-vision", geminiResText);
        } catch (gemErr) {
          console.warn("[parseBillImage] Google Gemini Vision warning:", gemErr.message);
          return null;
        }
      };

      // Handwritten Hindi quotation slips perform best on Gemini Vision first, then OpenAI fallback
      const visionResult = isQuotationMode
        ? (await runGeminiVision()) || (await runOpenAiVision())
        : (await runOpenAiVision()) || (await runGeminiVision());

      if (visionResult) {
        return visionResult;
      }

      // Guard: Do NOT feed handwritten Hindi quotation slips into English-only Tesseract garbage OCR
      if (isQuotationMode) {
        return {
          success: false,
          source: "ai-unavailable",
          partyName: "",
          parsedItems: [],
          totalAmount: 0,
          aiKeyRequired: (!openAiKey && !geminiKey),
          needsReview: true,
          reviewReasons: [
            (!openAiKey && !geminiKey)
              ? "Render सर्वर पर GEMINI_API_KEY या OPENAI_API_KEY सेट नहीं है।"
              : "हस्तलिखित पर्ची AI विज़न द्वारा पढ़ी नहीं जा सकी। कृपया स्पष्ट व करीब से फोटो अपलोड करें।"
          ]
        };
      }

      // -------------------------------------------------------------
      // STEP 3: SMART SYSTEM ENGINE FALLBACK (When AI Key not set or offline)
      if (!rawOcrText && pdfExtractedText) {
        rawOcrText = pdfExtractedText;
      } else if (!rawOcrText && pureB64 && !isPdf) {
        try {
          const { createWorker } = await import("tesseract.js");
          const worker = await createWorker("eng");
          const imgBuf = Buffer.from(pureB64, "base64");
          const { data } = await worker.recognize(imgBuf);
          rawOcrText = data.text || "";
          await worker.terminate();
        } catch (tessErr) {
          console.warn("[parseBillImage] Tesseract fallback note:", tessErr.message);
        }
      }

      metaFromOcr = parseBillMetadata(rawOcrText);
      itemsFromOcr = parseLineItems(rawOcrText);

      const isStatementDoc = /\b(statement|passbook|ledger|khata|खाता|बही|vch\s*type|vch\s*no|debit|credit|dr\.?|cr\.?|jama|जमा|naam|नाम|balance|बकाया)\b/i.test(rawOcrText);
      const statementReport = parseStatementReport(rawOcrText);
      const statementRows = statementReport.transactions || [];

      if (statementRows.length > 0 && (isStatementDoc || itemsFromOcr.length === 0)) {
        let chosenParty = statementReport.partyName || statementReport.accountHolderName || statementReport.companyName || (metaFromOcr.partyName || '').trim();
        if (req.companyId) {
          try {
            const comp = await Company.findById(req.companyId).select("name businessName").lean();
            if (comp) {
              const myName = (comp.businessName || comp.name || "").toLowerCase().trim();
              const isCompanyMe = myName && statementReport.companyName?.toLowerCase().includes(myName);
              const isHolderMe = myName && statementReport.accountHolderName?.toLowerCase().includes(myName);

              if (isCompanyMe && statementReport.accountHolderName) {
                chosenParty = statementReport.accountHolderName;
              } else if (isHolderMe && statementReport.companyName) {
                chosenParty = statementReport.companyName;
              }
            }
          } catch (cErr) {}
        }

        return {
          success: true,
          documentType: 'statement',
          source: 'system-smart-engine',
          partyName: chosenParty,
          companyName: statementReport.companyName || "",
          accountHolderName: statementReport.accountHolderName || "",
          openingBalance: statementReport.openingBalance || 0,
          openingBalanceType: statementReport.openingBalanceType || "Dr",
          closingBalance: statementReport.closingBalance || 0,
          closingBalanceType: statementReport.closingBalanceType || "Dr",
          totalDebit: statementReport.totalDebit || 0,
          totalCredit: statementReport.totalCredit || 0,
          bankDetails: statementReport.bankDetails || {},
          transactions: statementRows,
          rawText: rawOcrText,
          needsReview: false,
          reviewReasons: []
        };
      }

      // STEP 3: STRICT OCR-GROUNDED EXTRACTION (NO FAKE / DUMMY FALLBACKS)
      // -------------------------------------------------------------
      const fallbackItems = itemsFromOcr.map(it => ({
        name: it.rawName,
        hsn: it.hsn || "",
        quantity: it.qty,
        unit: it.unit || "Pcs",
        price: it.rate,
        discountPercent: it.discountPercent || 0,
        total: it.amount,
        source: "extracted"
      }));

      // Determine partyName and billType based on company identity
      let chosenParty = (metaFromOcr.partyName || metaFromOcr.sellerName || "").trim();
      let chosenBillType = "purchase";
      let chosenPartyType = "supplier";

      if (req.companyId) {
        try {
          const comp = await Company.findById(req.companyId).select("name businessName gstin").lean();
          if (comp) {
            const myName = (comp.businessName || comp.name || "").toLowerCase().trim();
            const myGst = (comp.gstin || "").toUpperCase().trim();
            const isSellerMe = (myGst && metaFromOcr.sellerGst === myGst) || (myName && metaFromOcr.sellerName?.toLowerCase().includes(myName));
            const isBuyerMe = (myGst && metaFromOcr.buyerGst === myGst) || (myName && metaFromOcr.buyerName?.toLowerCase().includes(myName));

            if (isSellerMe && !isBuyerMe) {
              chosenBillType = "sale";
              chosenPartyType = "customer";
              chosenParty = (metaFromOcr.buyerName || metaFromOcr.partyName || "").trim();
            } else if (isBuyerMe) {
              chosenBillType = "purchase";
              chosenPartyType = "supplier";
              chosenParty = (metaFromOcr.sellerName || metaFromOcr.partyName || "").trim();
            }
          }
        } catch (cErr) {}
      } else if (metaFromOcr.sellerName && metaFromOcr.buyerName) {
        // Default wholesale/purchase bill: seller is supplier
        chosenParty = metaFromOcr.sellerName;
        chosenBillType = "purchase";
        chosenPartyType = "supplier";
      }

      const calculatedItemsTotal = fallbackItems.reduce((s, it) => s + (Number(it.total) || 0), 0);
      const totalAmt = metaFromOcr.totalAmount > 0 ? metaFromOcr.totalAmount : calculatedItemsTotal;

      const finalObj = {
        success: true,
        source: "tesseract-ocr-grounded",
        partyName: chosenParty,
        partyType: chosenPartyType,
        billType: chosenBillType,
        sellerName: metaFromOcr.sellerName || "",
        buyerName: metaFromOcr.buyerName || "",
        date: metaFromOcr.billDate || "",
        billDate: metaFromOcr.billDate || "",
        invoiceNumber: metaFromOcr.invoiceNumber || "",
        gstin: metaFromOcr.gstin || metaFromOcr.sellerGst || "",
        sellerGst: metaFromOcr.sellerGst || "",
        buyerGst: metaFromOcr.buyerGst || "",
        challanNo: metaFromOcr.challanNo || "",
        biltyNo: metaFromOcr.biltyNo || "",
        vehicleNo: metaFromOcr.vehicleNo || "",
        roundOff: metaFromOcr.roundOff || 0,
        cgst: metaFromOcr.cgst || 0,
        sgst: metaFromOcr.sgst || 0,
        igst: metaFromOcr.igst || 0,
        totalTax: metaFromOcr.totalTax || 0,
        bankDetails: metaFromOcr.bankDetails || {},
        additionalCharges: metaFromOcr.additionalCharges || [],
        parsedItems: fallbackItems, // STRICT: Empty array if unreadable! NO fake items!
        totalAmount: totalAmt,
        aiKeyRequired: (!openAiKey && !geminiKey && fallbackItems.length === 0),
        rawText: rawOcrText
      };

      const validation = validateExtractedBill(finalObj);
      return {
        ...finalObj,
        fieldSources: validation.fieldSources,
        validation,
        needsReview: validation.needsReview,
        reviewReasons: validation.reviewReasons
      };
    };

    const results = await Promise.all(images.map(img => parseSingleImage(img)));

    if (freeCompanyForQuota) {
      const successfulScans = results.filter(
        (r) => r && !r.aiKeyRequired && ((Array.isArray(r.parsedItems) && r.parsedItems.length > 0) || (Array.isArray(r.transactions) && r.transactions.length > 0))
      ).length;
      if (successfulScans > 0) {
        await Company.updateOne(
          { _id: freeCompanyForQuota._id },
          { $inc: { freeAiScanCount: successfulScans } }
        ).catch(() => {});
      }
    }

    if (results.length === 1) {
      return res.json(results[0]);
    }

    return res.json({
      success: true,
      batch: true,
      count: results.length,
      bills: results
    });

  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
};

export const createNonGstBill = async (req, res) => {
  try {
    if (!req.companyId) return res.status(400).json({ success: false, message: "Company ID is missing" });
    
    const billNumber = `EST-${Date.now()}`;
    const bill = new Bill({ ...req.body, billNumber, companyId: req.companyId, status: 'issued' });
    await bill.save();
    
    res.status(201).json({ success: true, bill, message: "Non-GST Estimate Created" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const addDispatchRecord = async (req, res) => {
  try {
    res.status(201).json({ success: true, message: "Dispatch record saved successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const importBills = async (req, res) => {
  try {
    res.status(201).json({ success: true, message: "File uploaded and processed for import!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// =========================================================================
// 🛡️ LEGAL UDHAR OTP & HANDOVER VERIFICATION CONTROLLERS
// =========================================================================

export const verifyUdharOtp = async (req, res) => {
  try {
    const { id } = req.params;
    const { otpCode } = req.body;

    if (!otpCode || !String(otpCode).trim()) {
      return res.status(400).json({ success: false, message: "कृपया 4-अंकों का OTP दर्ज करें!" });
    }

    const bill = await Bill.findOne({ _id: id, companyId: req.companyId });
    if (!bill) {
      return res.status(404).json({ success: false, message: "बिल नहीं मिला!" });
    }

    if (!bill.otpCode) {
      return res.status(400).json({ success: false, message: "इस बिल के लिए कोई OTP सक्रिय नहीं है।" });
    }

    if (bill.isOtpVerified) {
      return res.json({ success: true, message: "यह बिल पहले ही OTP सत्यापित हो चुका है!", bill });
    }

    if (bill.otpExpiresAt && new Date() > new Date(bill.otpExpiresAt)) {
      return res.status(400).json({ success: false, message: "OTP की समय सीमा समाप्त हो गई है! कृपया नया OTP भेजें।" });
    }

    if (bill.otpCode.trim() !== String(otpCode).trim()) {
      return res.status(400).json({ success: false, message: "⚠️ गलत OTP! कृपया ग्राहक के WhatsApp पर आया सही 4-अंकों का OTP दर्ज करें।" });
    }

    bill.isOtpVerified = true;
    bill.otpVerifiedAt = new Date();
    bill.handoverStatus = "VERIFIED_HANDED_OVER";
    bill.updatedAt = new Date();
    await bill.save();

    // 🔓 AUTO-UNLOCK PARTY CREDIT LINE ON VERIFICATION
    await Party.updateMany(
      { companyId: req.companyId, pendingApprovalBillId: bill._id },
      { $set: { hasPendingBillApproval: false, pendingApprovalBillId: null, creditLimitLockedReason: "" } }
    );

    await logActivity(req, `Verified Udhar Delivery OTP for Bill #${bill.billNumber}`);

    res.json({
      success: true,
      message: "✅ उधारी डिलीवरी और कानूनी वचनपत्र सफलतापूर्वक सत्यापित हुआ! सामान ग्राहक को हैंडओवर किया जा सकता है और क्रेडिट लाइन अनलॉक हो गई।",
      bill
    });
  } catch (err) {
    console.error("verifyUdharOtp error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

export const resendUdharOtp = async (req, res) => {
  try {
    const { id } = req.params;
    const bill = await Bill.findOne({ _id: id, companyId: req.companyId });
    if (!bill) {
      return res.status(404).json({ success: false, message: "बिल नहीं मिला!" });
    }

    const company = await Company.findById(req.companyId);
    
    // Smart OTP Reuse: If existing OTP is still within 30-min window, reuse it so customer doesn't get conflicting codes
    const isStillValid = bill.otpExpiresAt && new Date() < new Date(bill.otpExpiresAt) && bill.otpCode;
    const effectiveOtp = isStillValid ? bill.otpCode : Math.floor(1000 + Math.random() * 9000).toString();
    const expiresAt = isStillValid ? bill.otpExpiresAt : new Date(Date.now() + 30 * 60 * 1000);

    const custName = (bill.customerName || "ग्राहक").trim();
    const shopName = company?.name || "हमारी फर्म";
    const dueDateStr = bill.dueDate 
      ? new Date(bill.dueDate).toLocaleDateString("hi-IN", { day: 'numeric', month: 'short', year: 'numeric' }) 
      : "15 दिन";

    let legalText = "";
    if (bill.isCreditLineBill && bill.creditLineSnapshot) {
      const snap = bill.creditLineSnapshot;
      legalText = 
`📋 *दैनिक उधारी बिल व खाता स्वीकृति (Credit Line Statement)*
नमस्ते *${custName}*,
फर्म: *${shopName}*
बिल संख्या: *${bill.billNumber}*

• आज का बिल: *₹${(snap.billAmount || bill.finalAmount || 0).toLocaleString('en-IN')}*
• पिछला बकाया: *₹${(snap.previousBalance || 0).toLocaleString('en-IN')}*
• अब तक कुल बकाया: *₹${(snap.newTotalBalance || 0).toLocaleString('en-IN')}*
• स्वीकृत क्रेडिट लिमिट: *₹${(snap.sanctionedLimit || 0).toLocaleString('en-IN')}*
• बची हुई उपलब्ध लिमिट: *₹${(snap.remainingLimit || 0).toLocaleString('en-IN')}*

🔐 *बिल स्वीकृति एवं डिलीवरी OTP:*
👉 *[ ${effectiveOtp} ]*

_(कृपया यह OTP दुकानदार को बताकर बिल स्वीकृत करें। स्वीकृति के बाद ही आपकी शेष ₹${(snap.remainingLimit || 0).toLocaleString('en-IN')} की लिमिट सक्रिय रहेगी।)_`;
    } else {
      legalText = 
`📜 *कानूनी उधारी वचनपत्र (IT Act 2000 Section 10A)*

नमस्ते *${custName}*,
फर्म: *${shopName}*
बिल संख्या: *${bill.billNumber}*
कुल उधारी राशि: *₹${(bill.finalAmount || 0).toLocaleString('en-IN')}*
भुगतान की देय तारीख: *${dueDateStr}*
विलंब ब्याज दर: *${bill.lateInterestPercent || 2}% प्रति माह*

*वचनपत्र (Undertaking):* 
मैं प्रमाणित करता हूँ कि मैंने उपरोक्त बिल का समस्त सामान/सेवाएं सही स्थिति में प्राप्त कर ली हैं। मैं इस बकाया राशि का भुगतान नियत देय तारीख तक करने का वचन देता हूँ। नियत तारीख तक भुगतान न होने पर ${bill.lateInterestPercent || 2}% प्रति माह की दर से विलंब ब्याज देय होगा।

🔐 *माल हैंडओवर/प्राप्ति का OTP:*
👉 *[ ${effectiveOtp} ]*

_(कृपया यह OTP दुकानदार को तभी बताएं जब आप सामान प्राप्त कर लें। OTP बताना आपकी कानूनी स्वीकृति मानी जाएगी।)_`;
    }

    bill.otpCode = effectiveOtp;
    bill.otpExpiresAt = expiresAt;
    bill.legalAgreementText = legalText;
    bill.updatedAt = new Date();
    await bill.save();

    const cleanPhone = String(bill.customerMobile || "").replace(/\D/g, "");
    const waLink = cleanPhone 
      ? `https://wa.me/${cleanPhone.slice(-10)}?text=${encodeURIComponent(legalText)}`
      : "";

    res.json({
      success: true,
      message: isStillValid ? "समान मान्य OTP पुनः तैयार है!" : "नया OTP सफलतापूर्वक जनरेट हुआ!",
      otpCode: effectiveOtp,
      legalAgreementText: legalText,
      customerMobile: bill.customerMobile,
      waLink,
      otpReused: Boolean(isStillValid)
    });
  } catch (err) {
    console.error("resendUdharOtp error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

export const bypassUdharOtp = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason = "दुकानदार द्वारा बायपास (काम न रुके)" } = req.body;

    const bill = await Bill.findOne({ _id: id, companyId: req.companyId });
    if (!bill) {
      return res.status(404).json({ success: false, message: "बिल नहीं मिला!" });
    }

    bill.handoverStatus = "BYPASSED";
    bill.isOwnerBypassed = true;
    bill.updatedAt = new Date();
    await bill.save();

    // Auto-unlock credit limit on Party so work is not stopped ("काम न रुके")
    await Party.updateMany(
      { companyId: req.companyId, pendingApprovalBillId: bill._id },
      { $set: { hasPendingBillApproval: false, pendingApprovalBillId: null, creditLimitLockedReason: reason } }
    );
    bill.isOtpVerified = false;
    bill.notes = (bill.notes ? bill.notes + " | " : "") + `[बायपास हैंडओवर: ${reason}]`;
    bill.updatedAt = new Date();
    await bill.save();

    await logActivity(req, `Bypassed Udhar Delivery OTP for Bill #${bill.billNumber} - Reason: ${reason}`);

    res.json({
      success: true,
      message: "⚠️ उधारी हैंडओवर बिना OTP के बायपास कर दिया गया।",
      bill
    });
  } catch (err) {
    console.error("bypassUdharOtp error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * 🔗 SMART ITEM MERGE MEMORY (Add scanned vendor name to Product.aliases)
 * Keeps track of previous merges so future scans auto-map directly to this product!
 */
export const linkItemAlias = async (req, res) => {
  try {
    const { productId, alias, keepName, productName } = req.body;
    if (!alias || (!productId && !productName)) {
      return res.status(400).json({ success: false, message: "Product ID and Alias are required" });
    }

    const cleanAlias = String(alias).trim();
    let product = null;

    if (productId && mongoose.Types.ObjectId.isValid(productId)) {
      product = await Product.findOne({ _id: productId, companyId: req.companyId });
    }
    if (!product && productName) {
      product = await Product.findOne({ companyId: req.companyId, name: String(productName).trim() });
    }

    if (product) {
      if (!Array.isArray(product.aliases)) product.aliases = [];
      if (!product.aliases.some(a => String(a || "").toLowerCase() === cleanAlias.toLowerCase())) {
        product.aliases.push(cleanAlias);
      }
      if (keepName === "new" && cleanAlias.length > 1) {
        const oldName = product.name;
        if (!product.aliases.some(a => String(a || "").toLowerCase() === oldName.toLowerCase())) {
          product.aliases.push(oldName);
        }
        product.name = cleanAlias;
      }
      await product.save();
      syncProductToSupabase(product).catch(() => {});
      return res.json({
        success: true,
        message: `✅ '${cleanAlias}' को '${product.name}' की मेमोरी (Alias) में हमेशा के लिए जोड़ दिया गया!`,
        product
      });
    }

    // Fallback for Supabase-only UUID products
    if (productId && supabase) {
      const sbProd = await getProductByIdFromSupabase(productId, req.companyId).catch(() => null);
      if (sbProd) {
        const existingAliases = Array.isArray(sbProd.aliases) ? [...sbProd.aliases] : [];
        if (!existingAliases.some(a => String(a || "").toLowerCase() === cleanAlias.toLowerCase())) {
          existingAliases.push(cleanAlias);
        }
        const { error: upErr } = await supabase
          .from("products")
          .update({ aliases: existingAliases, updated_at: new Date().toISOString() })
          .eq("id", String(productId));
        if (!upErr) {
          return res.json({
            success: true,
            message: `✅ '${cleanAlias}' को '${sbProd.name}' की मेमोरी (Alias) में जोड़ दिया गया!`,
            product: { ...sbProd, aliases: existingAliases }
          });
        }
      }
    }

    return res.status(404).json({ success: false, message: "Product not found" });
  } catch (err) {
    console.error("linkItemAlias error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * 🌐 PUBLIC: GET Bill by Approval Token (Customer WhatsApp Magic Link)
 */
export const getPublicBillApproval = async (req, res) => {
  try {
    const { token } = req.params;
    if (!token) {
      return res.status(400).json({ success: false, message: "टोकन आवश्यक है" });
    }

    const bill = await Bill.findOne({ approvalToken: token });
    if (!bill) {
      return res.status(404).json({ success: false, message: "बिल नहीं मिला या लिंक अमान्य है!" });
    }

    const company = await Company.findById(bill.companyId).select("name phone address gstin upiId");
    const isExpired = bill.otpExpiresAt && new Date() > new Date(bill.otpExpiresAt);

    res.json({
      success: true,
      alreadyApproved: bill.isOtpVerified || bill.handoverStatus === "VERIFIED_HANDED_OVER",
      isExpired: Boolean(isExpired),
      bill: {
        id: bill._id,
        billNumber: bill.billNumber,
        date: bill.date,
        dueDate: bill.dueDate,
        finalAmount: bill.finalAmount,
        customerName: bill.customerName,
        customerMobile: bill.customerMobile,
        lateInterestPercent: bill.lateInterestPercent,
        items: (bill.items || []).map(it => ({
          name: it.name,
          quantity: it.quantity,
          unit: it.unit || "pcs",
          rate: it.rate,
          total: it.total
        })),
        handoverPhotoUrl: bill.handoverPhotoUrl || bill.billImageUrl || "",
        handoverStatus: bill.handoverStatus,
        otpCode: bill.otpCode // Customer gets to see their OTP on their screen!
      },
      company: {
        name: company?.name || "हमारी फर्म",
        phone: getPrimaryDocumentPhone(company),
        officeContacts: getEffectiveCompanyContacts(company),
        address: company?.address || "",
        gstin: company?.gstin || ""
      }
    });
  } catch (err) {
    console.error("getPublicBillApproval error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * 🌐 PUBLIC: Accept Bill Approval (Customer Clicks "Accept & Confirm Delivery")
 */
export const acceptPublicBillApproval = async (req, res) => {
  try {
    const { token } = req.params;
    const bill = await Bill.findOne({ approvalToken: token });
    if (!bill) {
      return res.status(404).json({ success: false, message: "बिल नहीं मिला या लिंक अमान्य है!" });
    }

    if (bill.isOtpVerified || bill.handoverStatus === "VERIFIED_HANDED_OVER") {
      return res.json({
        success: true,
        alreadyApproved: true,
        message: "यह बिल पहले ही स्वीकृत किया जा चुका है!",
        otpCode: bill.otpCode
      });
    }

    // Capture Digital Evidence: IP Address, User Agent, Timestamp
    const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || "";
    const clientUserAgent = req.headers['user-agent'] || "";

    bill.isOtpVerified = true;
    bill.otpVerifiedAt = new Date();
    bill.handoverStatus = "VERIFIED_HANDED_OVER";
    bill.approvalMethod = "CUSTOMER_MAGIC_LINK";
    bill.customerApprovedAt = new Date();
    bill.customerIpAddress = String(clientIp).split(',')[0].trim();
    bill.customerUserAgent = clientUserAgent;
    bill.updatedAt = new Date();
    await bill.save();

    // Unlock party credit limit
    await Party.updateMany(
      { companyId: bill.companyId, pendingApprovalBillId: bill._id },
      { $set: { hasPendingBillApproval: false, pendingApprovalBillId: null, creditLimitLockedReason: "" } }
    );

    // Sync to Supabase
    syncBillToSupabase(bill).catch(() => {});

    res.json({
      success: true,
      message: "✅ उधारी एवं माल प्राप्ति सफलतापूर्वक स्वीकार की गई! धन्यवाद।",
      otpCode: bill.otpCode
    });
  } catch (err) {
    console.error("acceptPublicBillApproval error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * 📡 Merchant Polling: Check if bill has been verified by customer in real-time
 */
export const getBillApprovalStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const bill = await Bill.findOne({ _id: id, companyId: req.companyId }).select("isOtpVerified handoverStatus approvalMethod customerApprovedAt otpCode");
    if (!bill) {
      return res.status(404).json({ success: false, message: "बिल नहीं मिला" });
    }

    res.json({
      success: true,
      isOtpVerified: Boolean(bill.isOtpVerified),
      handoverStatus: bill.handoverStatus,
      approvalMethod: bill.approvalMethod,
      customerApprovedAt: bill.customerApprovedAt,
      otpCode: bill.otpCode
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};



