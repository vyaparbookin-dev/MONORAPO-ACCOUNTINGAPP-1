import mongoose from 'mongoose';
import Quotation from '../model/quotation.js';
import Bill from '../model/bill.js';
import Party from '../model/party.js';
import PartyTransaction from '../model/PartyTransaction.js';
import BankAccount from '../model/bankAccount.js';
import Company from '../model/company.js';
import { adjustStockForLineItems } from '../utils/stockUnitHelper.js';
import { sendDirectWhatsAppMessage } from '../services/whatsappQrService.js';
import {
  syncBillToSupabase,
  syncQuotationToSupabase,
  syncQuotationDeleteToSupabase,
  syncPartyToSupabase,
  syncPartyTxToSupabase,
  awaitDualWrite
} from '../services/supabaseSyncService.js';
import { getQuotationsFromSupabase, getQuotationByIdFromSupabase } from '../services/supabaseReadService.js';
import { formatCompanyContactsWhatsApp, getCompanyBrandInfo } from '../utils/companyContacts.js';
import { uploadBillImage } from '../services/storageService.js';
import { dispatchLiveCallToDealClose, autoSyncQuotationToDealClose, autoSyncBillToDealClose } from '../services/dealcloseCallBridge.js';

const resolveUploadedQuotationImages = async (rawImages, companyId) => {
  if (!Array.isArray(rawImages)) return [];
  const unique = Array.from(new Set(rawImages.map((u) => String(u || '').trim()).filter(Boolean))).slice(0, 6);
  const out = [];
  for (let i = 0; i < unique.length; i++) {
    const val = unique[i];
    if (val.startsWith('data:')) {
      try {
        const up = await uploadBillImage({
          fileData: val,
          fileName: `quotation_${Date.now()}_${i}.jpg`,
          companyId: String(companyId || 'common'),
        });
        out.push(up?.url || val);
      } catch (e) {
        out.push(val);
      }
    } else {
      out.push(val);
    }
  }
  return Array.from(new Set(out.filter(Boolean)));
};

// Helper to generate next quotation number
const getNextQuotationNumber = async (companyId) => {
  const lastQuotation = await Quotation.findOne({ companyId }).sort({ createdAt: -1 });
  if (lastQuotation && lastQuotation.quotationNumber) {
    const parts = lastQuotation.quotationNumber.split('-');
    const lastNum = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(lastNum)) {
      return `QUO-${lastNum + 1}`;
    }
  }
  return 'QUO-1001';
};

// Helper to generate next bill number
const getNextBillNumber = async (companyId) => {
  const count = await Bill.countDocuments({ companyId });
  const yearMonth = new Date().toISOString().slice(0, 7).replace('-', '');
  return `INV-${yearMonth}-${String(count + 1).padStart(4, '0')}`;
};

export const createQuotation = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) return res.status(400).json({ success: false, message: "Company ID is missing" });

    const quotationNumber = req.body.quotationNumber || (await getNextQuotationNumber(companyId));

    const payload = { ...req.body, companyId, quotationNumber };
    if (!payload.partyId || String(payload.partyId).trim() === '') {
      delete payload.partyId;
    }
    if (!payload.customerName || !String(payload.customerName).trim()) {
      payload.customerName = payload.partyName || 'अनाम / नकद ग्राहक';
    } else {
      payload.customerName = String(payload.customerName).trim();
    }
    if (Array.isArray(payload.quotationImages) && payload.quotationImages.length > 0) {
      payload.quotationImages = await resolveUploadedQuotationImages(payload.quotationImages, companyId);
    }

    const quotation = new Quotation(payload);

    await quotation.save();
    await awaitDualWrite(syncQuotationToSupabase(quotation), 'createQuotation');
    autoSyncQuotationToDealClose(quotation, 'quotation_created');
    res.status(201).json({ success: true, message: "Quotation created successfully", data: quotation });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getQuotations = async (req, res) => {
  try {
    const { companyId } = req;
    const sbQuotations = await getQuotationsFromSupabase({ companyId });
    if (Array.isArray(sbQuotations) && sbQuotations.length > 0) {
      return res.status(200).json({ success: true, data: sbQuotations, source: 'supabase' });
    }

    const quotations = await Quotation.find({ companyId, isDeleted: false })
      .populate('partyId', 'name mobileNumber address')
      .populate('convertedBillId', 'billNumber invoiceNumber total finalAmount')
      .sort({ createdAt: -1 });

    // Backfill existing Mongo quotations into Supabase in background
    if (Array.isArray(quotations) && quotations.length > 0) {
      Promise.allSettled(quotations.slice(0, 50).map((q) => syncQuotationToSupabase(q))).catch(() => {});
    }

    res.status(200).json({ success: true, data: quotations });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getQuotationById = async (req, res) => {
  try {
    const sbQ = await getQuotationByIdFromSupabase(req.params.id, req.companyId);
    if (sbQ) {
      return res.status(200).json({ success: true, data: sbQ, source: 'supabase' });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ success: false, message: "Quotation not found" });
    }

    const quotation = await Quotation.findOne({ _id: req.params.id, companyId: req.companyId })
      .populate('convertedBillId', 'billNumber invoiceNumber total finalAmount');
    if (!quotation) return res.status(404).json({ success: false, message: "Quotation not found" });
    syncQuotationToSupabase(quotation).catch(() => {});
    res.status(200).json({ success: true, data: quotation });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateQuotation = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ success: false, message: "Quotation not found" });
    }
    const updateData = { ...req.body };
    if (!updateData.partyId || String(updateData.partyId).trim() === '') {
      updateData.partyId = null;
    }
    if (updateData.customerName !== undefined && !String(updateData.customerName || '').trim()) {
      updateData.customerName = 'अनाम / नकद ग्राहक';
    }
    if (Array.isArray(updateData.quotationImages)) {
      updateData.quotationImages = await resolveUploadedQuotationImages(updateData.quotationImages, req.companyId);
    }
    const quotation = await Quotation.findOneAndUpdate(
      { _id: req.params.id, companyId: req.companyId, isDeleted: false },
      updateData,
      { new: true }
    );
    if (!quotation) return res.status(404).json({ success: false, message: "Quotation not found" });
    await awaitDualWrite(syncQuotationToSupabase(quotation), 'updateQuotation');
    autoSyncQuotationToDealClose(quotation, 'quotation_updated');
    res.status(200).json({ success: true, message: "Quotation updated successfully", data: quotation });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateQuotationStatus = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ success: false, message: "Quotation not found" });
    }
    const { status, convertedBillId } = req.body;
    const updateFields = { status };
    if (convertedBillId) {
      updateFields.convertedBillId = convertedBillId;
    }
    const quotation = await Quotation.findOneAndUpdate(
      { _id: req.params.id, companyId: req.companyId },
      updateFields,
      { new: true }
    );
    if (!quotation) return res.status(404).json({ success: false, message: "Quotation not found" });
    await awaitDualWrite(syncQuotationToSupabase(quotation), 'updateQuotationStatus');
    autoSyncQuotationToDealClose(quotation, 'quotation_updated');
    res.status(200).json({ success: true, message: `Status updated to ${status}`, data: quotation });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const deleteQuotation = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      await awaitDualWrite(syncQuotationDeleteToSupabase(req.params.id), 'deleteQuotation').catch(() => {});
      return res.status(200).json({ success: true, message: "Local/Supabase quotation deleted" });
    }
    const quotation = await Quotation.findOneAndUpdate(
      { _id: req.params.id, companyId: req.companyId },
      { isDeleted: true },
      { new: true }
    );
    await awaitDualWrite(syncQuotationDeleteToSupabase(req.params.id), 'deleteQuotation');
    if (!quotation) return res.status(404).json({ success: false, message: "Quotation not found" });
    res.status(200).json({ success: true, message: "Quotation deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * 🧾 Convert Quotation to Sale Bill
 */
export const convertQuotationToBill = async (req, res) => {
  try {
    const quotation = await Quotation.findOne({ _id: req.params.id, companyId: req.companyId, isDeleted: false });
    if (!quotation) return res.status(404).json({ success: false, message: "Quotation not found" });

    const newBillNo = req.body.billNumber || (await getNextBillNumber(req.companyId));
    const pMode = req.body.paymentMode || "CREDIT";
    const isUdhar = pMode === "UDHAR" || pMode === "CREDIT";

    const bill = new Bill({
      companyId: req.companyId,
      billNumber: newBillNo,
      partyId: quotation.partyId || undefined,
      customerName: quotation.customerName || "ग्राहक",
      customerMobile: quotation.customerPhone || "",
      customerPhone: quotation.customerPhone || "",
      customerAddress: quotation.customerAddress || "",
      items: (quotation.items || []).map((it) => ({
        productId: it.productId || undefined,
        name: it.name,
        quantity: it.quantity || 1,
        rate: it.rate || 0,
        price: it.rate || 0,
        unit: it.unit || "pcs",
        total: it.total || ((it.quantity || 1) * (it.rate || 0))
      })),
      total: quotation.totalAmount,
      finalAmount: quotation.totalAmount,
      receivedAmount: isUdhar ? 0 : quotation.totalAmount,
      balanceAmount: isUdhar ? quotation.totalAmount : 0,
      status: isUdhar ? "issued" : "paid",
      paymentStatus: isUdhar ? "unpaid" : "paid",
      paymentMode: pMode,
      paymentMethod: isUdhar ? "credit" : (pMode === "UPI" ? "online" : "cash"),
      notes: `कोटेशन #${quotation.quotationNumber} से बिक्री बिल बनाया गया`,
      bookNo: req.body.bookNo || "",
      pageNo: req.body.pageNo || ""
    });

    await bill.save();

    // Deduct stock + BOM raw materials + sync to Supabase
    if (Array.isArray(bill.items) && bill.items.length > 0) {
      await adjustStockForLineItems({
        companyId: req.companyId,
        items: bill.items,
        sign: -1,
        contextLabel: "convertQuotationStock"
      });
    }

    // Update Party Udhar Balance + PartyTransaction if CREDIT/UDHAR
    if (isUdhar && quotation.partyId) {
      const upParty = await Party.findByIdAndUpdate(
        quotation.partyId,
        { $inc: { currentBalance: Number(quotation.totalAmount || 0) } },
        { new: true }
      );
      if (upParty) await awaitDualWrite(syncPartyToSupabase(upParty), "convertQuotationParty");

      const pTx = await PartyTransaction.create({
        partyId: quotation.partyId,
        companyId: req.companyId,
        date: bill.date || new Date(),
        details: `Sale Bill #${bill.billNumber} (Quotation #${quotation.quotationNumber})`,
        billNumber: bill.billNumber,
        referenceBillId: bill._id,
        debit: Number(quotation.totalAmount || 0),
        credit: 0,
        type: "bill"
      }).catch(() => null);
      if (pTx) await awaitDualWrite(syncPartyTxToSupabase(pTx, quotation.partyId), "convertQuotationTx");
    } else if (pMode === "UPI" && Number(quotation.totalAmount || 0) > 0) {
      const upiBank = await BankAccount.findOne({ companyId: req.companyId, isDefaultUPI: true, isDeleted: { $ne: true } })
        || await BankAccount.findOne({ companyId: req.companyId, isDeleted: { $ne: true } });
      if (upiBank) {
        upiBank.transactions.push({
          date: new Date(),
          type: "deposit",
          amount: Number(quotation.totalAmount),
          note: `UPI बिल #${bill.billNumber} (कोटेशन कन्वर्ट)`,
          referenceNo: `BILL-${bill.billNumber}`
        });
        upiBank.currentBalance = (Number(upiBank.currentBalance) || 0) + Number(quotation.totalAmount);
        await upiBank.save();
      }
    }

    // Dual write to Supabase
    await awaitDualWrite(syncBillToSupabase(bill), 'convertQuotationBill');

    // Mark quotation as converted
    quotation.status = "converted";
    quotation.convertedBillId = bill._id;
    await quotation.save();
    await awaitDualWrite(syncQuotationToSupabase(quotation), 'convertQuotationStatus');

    Promise.resolve()
      .then(() => (quotation.partyId ? Party.findById(quotation.partyId).lean() : null))
      .then((linkedParty) => autoSyncBillToDealClose(bill, linkedParty, 'quotation_converted', quotation.quotationNumber))
      .catch(() => {});

    res.status(201).json({
      success: true,
      message: `कोटेशन #${quotation.quotationNumber} को सफलतापूर्वक बिल #${bill.billNumber} में बदल दिया गया!`,
      data: { bill, quotation }
    });
  } catch (error) {
    console.error("Convert Quotation Error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * 📞 Log Quotation Follow-up (CRM Discussion & Expected Date)
 */
export const logQuotationFollowUp = async (req, res) => {
  try {
    const quotation = await Quotation.findOne({ _id: req.params.id, companyId: req.companyId, isDeleted: false });
    if (!quotation) return res.status(404).json({ success: false, message: "Quotation not found" });

    const { notes, customerResponse, followUpStatus, nextFollowUpDate, expectedPurchaseDate, calledBy, callType } = req.body;

    if (followUpStatus) quotation.followUpStatus = followUpStatus;
    if (notes) quotation.followUpNotes = notes;
    if (nextFollowUpDate) quotation.followUpDate = new Date(nextFollowUpDate);
    if (expectedPurchaseDate) quotation.expectedPurchaseDate = new Date(expectedPurchaseDate);

    quotation.followUpLogs = quotation.followUpLogs || [];
    quotation.followUpLogs.push({
      calledAt: new Date(),
      calledBy: calledBy || "दुकानदार",
      callType: callType || "MANUAL",
      summary: notes || "",
      customerResponse: customerResponse || "",
      nextFollowUpDate: nextFollowUpDate ? new Date(nextFollowUpDate) : undefined
    });

    await quotation.save();
    await awaitDualWrite(syncQuotationToSupabase(quotation), 'logQuotationFollowUp');

    res.status(200).json({
      success: true,
      message: "फॉलो-अप विवरण सफलतापूर्वक दर्ज हो गया!",
      data: quotation
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * 💬 Send Quotation on WhatsApp
 */
export const sendQuotationWhatsApp = async (req, res) => {
  try {
    const quotation = await Quotation.findOne({ _id: req.params.id, companyId: req.companyId, isDeleted: false });
    if (!quotation) return res.status(404).json({ success: false, message: "Quotation not found" });

    const company = await Company.findById(req.companyId).lean();
    const brandInfo = getCompanyBrandInfo(company);
    const contactsBlock = formatCompanyContactsWhatsApp(company);

    const targetPhone = req.body.toMobile || quotation.customerPhone;
    if (!targetPhone) {
      return res.status(400).json({ success: false, message: "ग्राहक का मोबाइल नंबर उपलब्ध नहीं है!" });
    }

    // Build polite professional Hindi quotation message
    const itemsList = (quotation.items || [])
      .map((it, idx) => `  ${idx + 1}. *${it.name}* - ${it.quantity} ${it.unit || 'Pcs'} @ ₹${it.rate} = *₹${it.total.toLocaleString('en-IN')}*`)
      .join('\n');

    const validText = quotation.validUntil ? `\n⏳ *वैधता (Valid Until):* ${new Date(quotation.validUntil).toLocaleDateString('hi-IN')}` : '';
    const notesText = quotation.notes ? `\n📝 *नोट:* ${quotation.notes}` : '';

    const defaultMsg = `🙏 *नमस्ते ${quotation.customerName || 'ग्राहक जी'}!*\n\n${brandInfo.whatsappHeader}\nकी ओर से आपका कोटेशन तैयार है:\n\n` +
      `📋 *कोटेशन नं:* #${quotation.quotationNumber}\n` +
      `📅 *दिनांक:* ${new Date(quotation.date || Date.now()).toLocaleDateString('hi-IN')}\n\n` +
      `📦 *सामान सूची:*\n${itemsList}\n\n` +
      `💰 *कुल अनुमानित राशि:* *₹${Number(quotation.totalAmount).toLocaleString('en-IN')}*\n` +
      `${validText}${notesText}\n\n` +
      `धन्यवाद! किसी भी सहायता या ऑर्डर पक्का करने के लिए संपर्क करें:\n${contactsBlock || 'हमसे संपर्क करें'}`;

    const textToSend = req.body.customMessage || defaultMsg;

    const waRes = await sendDirectWhatsAppMessage(req.companyId, targetPhone, textToSend, 'marketing');

    // Update status to sent if draft
    if (quotation.status === 'draft' || quotation.status === 'pending') {
      quotation.status = 'sent';
      await quotation.save();
    await awaitDualWrite(syncQuotationToSupabase(quotation), 'logQuotationFollowUp');
    }

    res.status(200).json({
      success: waRes.success,
      isQrRequired: waRes.isQrRequired,
      message: waRes.success ? "कोटेशन WhatsApp पर सफलतापूर्वक भेज दिया गया!" : waRes.message,
      formattedText: textToSend,
      targetPhone
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * 🤖 Trigger AI Follow-up Call / Scheduling for Quotation
 */
export const triggerAiFollowUpCall = async (req, res) => {
  try {
    const quotation = await Quotation.findOne({ _id: req.params.id, companyId: req.companyId, isDeleted: false });
    if (!quotation) return res.status(404).json({ success: false, message: "Quotation not found" });

    const company = await Company.findById(req.companyId).lean();
    const shopName = company?.businessName || company?.name || "हमारी दुकान";

    const targetPhone = quotation.customerPhone;
    if (!targetPhone) {
      return res.status(400).json({ success: false, message: "ग्राहक का मोबाइल नंबर नहीं है!" });
    }

    const aiScript = `नमस्ते ${quotation.customerName || 'सर'}! मैं ${shopName} से बोल रहा हूँ। आपने कोटेशन #${quotation.quotationNumber} (कुल राशि ₹${Number(quotation.totalAmount).toLocaleString('en-IN')}) बनवाया था। क्या आपको इस सामान की डिलीवरी कब चाहिए और क्या कोई विशेष सहायता या डिस्काउंट की आवश्यकता है?`;

    const itemSummary = Array.isArray(quotation.items)
      ? quotation.items.map(i => `${i.name || 'आइटम'} (${i.quantity || 1})`).join(', ')
      : '';

    const bridge = await dispatchLiveCallToDealClose({
      phone: targetPhone,
      name: quotation.customerName || 'Customer',
      partyId: quotation.partyId ? String(quotation.partyId) : null,
      quotationId: String(quotation._id),
      quotationNumber: quotation.quotationNumber || '',
      contactType: 'quotation',
      totalAmount: Number(quotation.totalAmount || 0),
      demandDetails: itemSummary,
      customGoal: aiScript,
      notes: quotation.notes || aiScript,
      mode: req.body?.mode || 'platform'
    });

    // Log the AI Call in quotation follow-up logs
    quotation.aiCallStatus = bridge.dispatched ? "QUEUED" : "PENDING";
    quotation.aiCallSummary = bridge.dispatched
      ? `☁️ Live AI Follow-up (${bridge.carrier}): कोटेशन #${quotation.quotationNumber} पर कॉल शुरू।`
      : `AI कोटेशन स्क्रिप्ट तैयार (Live carrier pending: ${bridge.message})`;
    quotation.followUpStatus = quotation.followUpStatus === "CONVERTED" ? "CONVERTED" : "INTERESTED";
    quotation.followUpLogs = quotation.followUpLogs || [];
    quotation.followUpLogs.push({
      calledAt: new Date(),
      calledBy: bridge.dispatched ? `☁️ DealClose AI (${bridge.carrier})` : "🤖 AI वॉइस असिस्टेंट",
      callType: "AI_VOICE",
      summary: bridge.dispatched
        ? `Live AI Call (${bridge.carrier}) कोटेशन #${quotation.quotationNumber} के लिए शुरू की गई।`
        : `AI स्क्रिप्ट लॉग हुई (${bridge.message})`,
      customerResponse: bridge.dispatched ? "Live call connected / queued." : "Pending Plivo/SIM carrier.",
      nextFollowUpDate: quotation.followUpDate || new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
    });

    await quotation.save();
    await awaitDualWrite(syncQuotationToSupabase(quotation), 'logQuotationFollowUp');

    res.status(200).json({
      success: true,
      liveCallDispatched: bridge.dispatched,
      carrier: bridge.carrier,
      callId: bridge.callId || null,
      message: bridge.dispatched
        ? `📞 Live AI Call initiated via ${bridge.carrier} for Quotation #${quotation.quotationNumber}!`
        : `⚠️ Quotation note saved; live call pending (${bridge.message})`,
      aiScript,
      data: quotation
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
