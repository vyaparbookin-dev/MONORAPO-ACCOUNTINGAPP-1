// apps/backend/src/controllers/aiGatewayController.js

import Product from '../model/product.js';
import Party from '../model/party.js';
import Bill from '../model/bill.js';
import Quotation from '../model/quotation.js';
import mongoose from 'mongoose';
import { syncPartyToSupabase } from '../services/supabaseSyncService.js';

// Helper to normalize Indian phone numbers to 10 digits
export const normalizePhone = (raw) => {
  if (!raw) return "";
  let digits = String(raw).replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  return digits;
};

// ==========================================
// 1. PRODUCT & STOCK APIS
// ==========================================

export const searchProductByName = async (req, res) => {
  try {
    const { name } = req.query;
    if (!name) {
      return res.status(400).json({ success: false, message: 'Product name is required.' });
    }
    const product = await Product.findOne({ name: { $regex: new RegExp(name, 'i') } });

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    res.status(200).json({
      success: true,
      data: {
        id: product._id,
        name: product.name,
        price: product.sellingPrice,
        stock: product.currentStock,
        unit: product.unit,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getProductStock = async (req, res) => {
  return searchProductByName(req, res);
};

// ==========================================
// 2. PRE-CALL LIVE BALANCE & ELIGIBILITY CHECK
// ==========================================
// AI dialer calls this 1 second before dialing a number to check whether to proceed or drop call
export const checkCallEligibility = async (req, res) => {
  try {
    const rawPhone = req.query.phone || req.query.mobileNumber || req.query.mobile;
    const partyId = req.query.partyId || req.query.id;

    if (!rawPhone && !partyId) {
      return res.status(400).json({ 
        success: false, 
        eligibleToCall: false, 
        message: 'Phone number or partyId is required.' 
      });
    }

    let party = null;
    if (partyId && mongoose.Types.ObjectId.isValid(partyId)) {
      party = await Party.findById(partyId);
    }

    if (!party && rawPhone) {
      const clean = normalizePhone(rawPhone);
      party = await Party.findOne({
        isActive: true,
        $or: [
          { mobileNumber: clean },
          { mobileNumber: { $regex: new RegExp(clean + "$") } },
          { alternatePhone: clean },
          { phone: clean }
        ]
      });
    }

    if (!party) {
      return res.status(200).json({
        success: false,
        eligibleToCall: false,
        reason: "NOT_FOUND",
        message: "यह ग्राहक सिस्टम में पंजीकृत नहीं है।"
      });
    }

    const curBal = Number(party.currentBalance ?? party.balance ?? 0);
    const now = new Date();

    // 1. Balance is ₹0 or customer is in advance / credit (Paid in full)
    if (curBal <= 0) {
      return res.status(200).json({
        success: true,
        eligibleToCall: false,
        reason: "PAID_IN_FULL",
        currentBalance: curBal,
        partyId: party._id,
        name: party.name,
        phone: party.mobileNumber,
        message: `ग्राहक '${party.name}' का हिसाब चुकता है (बैलेंस: ₹${curBal})। कॉल न करें!`
      });
    }

    // 2. Customer asked for time (Promise-to-pay date is in future)
    if (party.nextFollowUpDate && new Date(party.nextFollowUpDate) > now) {
      const promisedDateStr = new Date(party.nextFollowUpDate).toLocaleDateString('hi-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
      });
      return res.status(200).json({
        success: true,
        eligibleToCall: false,
        reason: "PROMISE_DATE_FUTURE",
        currentBalance: curBal,
        nextFollowUpDate: party.nextFollowUpDate,
        promisedAmount: party.promisedAmount || curBal,
        partyId: party._id,
        name: party.name,
        phone: party.mobileNumber,
        message: `ग्राहक '${party.name}' ने ${promisedDateStr} तक का समय मांगा हुआ है। इस तारीख से पहले AI कॉल न करे!`
      });
    }

    // 3. Marked Do Not Call
    if (party.callStatus === "do_not_call") {
      return res.status(200).json({
        success: true,
        eligibleToCall: false,
        reason: "DO_NOT_CALL",
        currentBalance: curBal,
        partyId: party._id,
        name: party.name,
        message: `ग्राहक '${party.name}' को DND / Do Not Call पर रखा गया है।`
      });
    }

    // 4. Eligible to call
    return res.status(200).json({
      success: true,
      eligibleToCall: true,
      reason: "OVERDUE",
      partyId: party._id,
      name: party.name,
      phone: party.mobileNumber,
      currentBalance: curBal,
      promisedAmount: party.promisedAmount || 0,
      nextFollowUpDate: party.nextFollowUpDate || null,
      lastCalledAt: party.lastCalledAt || null,
      message: `कॉल की जा सकती है। ग्राहक पर ₹${curBal.toLocaleString('en-IN')} बकाया है।`
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// ==========================================
// 3. AI CALLING DEBTOR QUEUE
// ==========================================
// Returns list of all customers who owe money and do not have a pending future promised date
export const getDebtorCallingQueue = async (req, res) => {
  try {
    const minBalance = Number(req.query.minBalance || 1);
    const limit = Math.min(Number(req.query.limit || 50), 200);
    const companyId = req.query.companyId;

    const query = {
      isActive: true,
      partyType: { $ne: "supplier" },
      currentBalance: { $gte: minBalance },
      callStatus: { $ne: "do_not_call" },
      $or: [
        { nextFollowUpDate: { $exists: false } },
        { nextFollowUpDate: null },
        { nextFollowUpDate: { $lte: new Date() } }
      ]
    };

    if (companyId && mongoose.Types.ObjectId.isValid(companyId)) {
      query.companyId = companyId;
    }

    const debtors = await Party.find(query)
      .sort({ currentBalance: -1, lastCalledAt: 1 })
      .limit(limit)
      .select('name mobileNumber alternatePhone address currentBalance nextFollowUpDate promisedAmount followUpNotes lastCalledAt callStatus companyId')
      .lean();

    const formattedQueue = debtors.map(d => ({
      partyId: d._id,
      name: d.name,
      phone: d.mobileNumber || d.alternatePhone,
      currentBalance: d.currentBalance,
      nextFollowUpDate: d.nextFollowUpDate,
      promisedAmount: d.promisedAmount,
      followUpNotes: d.followUpNotes,
      lastCalledAt: d.lastCalledAt,
      callStatus: d.callStatus
    }));

    res.status(200).json({
      success: true,
      count: formattedQueue.length,
      queue: formattedQueue
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// ==========================================
// 4. POST-CALL LOG & PROMISE-TO-PAY UPDATE
// ==========================================
// AI agent calls this after attempting/completing a call
export const logAICallResult = async (req, res) => {
  try {
    const { 
      partyId, 
      quotationId,
      quotationNumber,
      phone, 
      callOutcome, // "promised", "paid", "wrong_number", "did_not_pick", "busy", "do_not_call", "converted", "interested", "needs_discount", "lost"
      followUpDays, 
      nextFollowUpDate, 
      promisedAmount, 
      notes 
    } = req.body;

    let party = null;
    if (partyId && mongoose.Types.ObjectId.isValid(partyId)) {
      party = await Party.findById(partyId);
    }
    if (!party && phone) {
      const clean = normalizePhone(phone);
      party = await Party.findOne({
        isActive: true,
        $or: [
          { mobileNumber: clean },
          { mobileNumber: { $regex: new RegExp(clean + "$") } }
        ]
      });
    }

    // Handle Quotation follow-up logging if quotationId or quotationNumber provided
    let quotation = null;
    if (quotationId && mongoose.Types.ObjectId.isValid(quotationId)) {
      quotation = await Quotation.findById(quotationId);
    } else if (quotationNumber) {
      quotation = await Quotation.findOne({ quotationNumber });
    }

    if (!party && !quotation) {
      return res.status(404).json({ success: false, message: 'Party or Quotation not found.' });
    }

    // Calculate computed follow up date
    let computedFollowUp = null;
    if (nextFollowUpDate) {
      computedFollowUp = new Date(nextFollowUpDate);
    } else if (followUpDays && Number(followUpDays) > 0) {
      const target = new Date();
      target.setDate(target.getDate() + Number(followUpDays));
      computedFollowUp = target;
    }

    // Update Party if present
    if (party) {
      party.lastCalledAt = new Date();
      if (callOutcome) party.callStatus = callOutcome;
      if (computedFollowUp) party.nextFollowUpDate = computedFollowUp;
      if (promisedAmount !== undefined) party.promisedAmount = Number(promisedAmount);
      if (notes) {
        party.followUpNotes = (party.followUpNotes ? `${party.followUpNotes} | ` : '') + notes;
      }
      await party.save();
      syncPartyToSupabase(party).catch(err => console.warn('[Supabase Sync] Party sync warning:', err.message));
    }

    // Update Quotation if present
    if (quotation) {
      quotation.aiCallStatus = 'COMPLETED';
      quotation.aiCallSummary = notes || callOutcome || 'AI Call completed';
      if (computedFollowUp) quotation.followUpDate = computedFollowUp;
      if (notes) quotation.followUpNotes = (quotation.followUpNotes ? `${quotation.followUpNotes} | ` : '') + notes;
      
      if (callOutcome) {
        const coLower = String(callOutcome).toLowerCase();
        if (coLower.includes('converted') || coLower.includes('sale') || coLower.includes('agree')) {
          quotation.followUpStatus = 'CONVERTED';
        } else if (coLower.includes('interest')) {
          quotation.followUpStatus = 'INTERESTED';
        } else if (coLower.includes('discount')) {
          quotation.followUpStatus = 'NEEDS_DISCOUNT';
        } else if (coLower.includes('lost') || coLower.includes('cancel') || coLower.includes('reject')) {
          quotation.followUpStatus = 'LOST';
        } else {
          quotation.followUpStatus = 'CALL_DONE';
        }
      }

      if (!Array.isArray(quotation.followUpLogs)) quotation.followUpLogs = [];
      quotation.followUpLogs.push({
        calledAt: new Date(),
        calledBy: 'DealCloseAI',
        callType: 'AI_VOICE',
        summary: notes || '',
        customerResponse: callOutcome || '',
        nextFollowUpDate: quotation.followUpDate
      });
      await quotation.save();
    }

    res.status(200).json({
      success: true,
      message: `✅ AI कॉल परिणाम दर्ज हुआ: ${party?.name || quotation?.customerName} (स्थिति: ${callOutcome}, अगली तारीख: ${computedFollowUp ? computedFollowUp.toISOString().split('T')[0] : 'None'})`,
      party: party ? {
        id: party._id,
        name: party.name,
        currentBalance: party.currentBalance,
        callStatus: party.callStatus,
        nextFollowUpDate: party.nextFollowUpDate,
        promisedAmount: party.promisedAmount
      } : null,
      quotation: quotation ? {
        id: quotation._id,
        quotationNumber: quotation.quotationNumber,
        customerName: quotation.customerName,
        followUpStatus: quotation.followUpStatus,
        followUpDate: quotation.followUpDate,
        aiCallStatus: quotation.aiCallStatus
      } : null
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// ==========================================
// 5. UNIFIED TRADESMEN & BUSINESS CONTACTS DIRECTORY
// ==========================================
export const getContactsDirectory = async (req, res) => {
  try {
    const { 
      type = "all", // "all", "debtors", "customers", "suppliers", "vendors", "tradesmen"
      category, 
      search, 
      companyId,
      minBalance,
      limit = 500,
      page = 1
    } = req.query;

    const query = { isActive: true };
    if (companyId && mongoose.Types.ObjectId.isValid(companyId)) {
      query.companyId = companyId;
    }

    // Dynamic Filter by Contact / Campaign Type
    const t = String(type).toLowerCase().trim();

    // 🎯 SPECIAL HANDLER: QUOTATIONS & LEADS CAMPAIGN
    if (t === "quotations" || t === "quotation" || t === "leads") {
      const quotationQuery = {
        isDeleted: { $ne: true },
        status: { $in: ['pending', 'draft', 'sent'] }
      };
      if (companyId && mongoose.Types.ObjectId.isValid(companyId)) {
        quotationQuery.companyId = companyId;
      }
      if (search && search.trim()) {
        const regex = new RegExp(search.trim(), 'i');
        quotationQuery.$or = [
          { customerName: regex },
          { customerPhone: regex },
          { quotationNumber: regex }
        ];
      }

      const totalCount = await Quotation.countDocuments(quotationQuery);
      const quotations = await Quotation.find(quotationQuery)
        .sort({ createdAt: -1 })
        .skip((Number(page) - 1) * Number(limit))
        .limit(Number(limit))
        .lean();

      const formattedQuotes = quotations.map(q => {
        const itemSummary = Array.isArray(q.items) 
          ? q.items.map(i => `${i.name || 'आइटम'} (${i.quantity || 1} ${i.unit || 'नग'})`).join(', ')
          : '';
        const dateStr = q.date ? new Date(q.date).toLocaleDateString('hi-IN') : '';

        return {
          id: q._id,
          quotationId: q._id,
          quotationNumber: q.quotationNumber,
          partyId: q.partyId || null,
          name: q.customerName || 'ग्राहक',
          phone: q.customerPhone || '',
          alternatePhone: '',
          address: q.customerAddress || '',
          partyType: 'QuotationLead',
          contactCategory: 'quotation_lead',
          profession: '',
          currentBalance: 0,
          totalAmount: q.totalAmount || 0,
          balanceType: `कोटेशन राशि: ₹${(q.totalAmount || 0).toLocaleString('en-IN')}`,
          callStatus: q.aiCallStatus || q.followUpStatus || 'pending',
          nextFollowUpDate: q.followUpDate || q.expectedPurchaseDate || null,
          promisedAmount: 0,
          lastCalledAt: (q.followUpLogs && q.followUpLogs.length > 0) ? q.followUpLogs[q.followUpLogs.length - 1].calledAt : null,
          notes: q.notes || q.followUpNotes || '',
          items: itemSummary,
          aiContextSummary: `यह कोटेशन लीड हैं (${q.customerName || 'ग्राहक'})। इन्होंने ${dateStr ? dateStr + ' को ' : ''}₹${(q.totalAmount || 0).toLocaleString('en-IN')} का कोटेशन लिया था (${itemSummary || 'सामान'})। इनसे पूछना है कि काम कब से शुरू हो रहा है, क्या कोई सहायता चाहिए, और क्या हम माल पैक करके भेज दें?`
        };
      });

      return res.status(200).json({
        success: true,
        campaignType: 'quotations',
        total: totalCount,
        count: formattedQuotes.length,
        page: Number(page),
        contacts: formattedQuotes
      });
    }

    // Dynamic Filter by Contact / Campaign Type
    if (t === "debtors" || t === "udhari" || t === "recovery") {
      query.partyType = { $ne: "supplier" };
      query.currentBalance = { $gte: Number(minBalance || 1) };
      query.callStatus = { $ne: "do_not_call" };
      query.$or = [
        { nextFollowUpDate: { $exists: false } },
        { nextFollowUpDate: null },
        { nextFollowUpDate: { $lte: new Date() } }
      ];
    } else if (t === "customers" || t === "customer" || t === "grahak" || t === "existing" || t === "repeat" || t === "offers") {
      query.partyType = { $in: ["customer", "Customer", undefined, null] };
    } else if (t === "suppliers" || t === "supplier" || t === "vendors" || t === "vendor") {
      query.partyType = { $in: ["supplier", "Supplier", "vendor", "Vendor"] };
    } else if (t === "tradesmen" || t === "tradesman" || t === "karigar") {
      query.$or = [
        { contactCategory: { $in: ["plumber", "electrician", "painter", "carpenter", "mason", "contractor"] } },
        { profession: { $exists: true, $ne: "" } }
      ];
    }

    if (category && category !== 'all') {
      query.contactCategory = category;
    }

    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      query.$or = [
        { name: regex },
        { mobileNumber: regex },
        { profession: regex },
        { address: regex }
      ];
    }

    const totalCount = await Party.countDocuments(query);
    const contacts = await Party.find(query)
      .sort({ currentBalance: -1, lastCalledAt: 1, name: 1 })
      .skip((Number(page) - 1) * Number(limit))
      .limit(Number(limit))
      .select('name mobileNumber alternatePhone address contactCategory profession skills dailyWageRate currentBalance openingBalance notes partyType lastCalledAt callStatus nextFollowUpDate promisedAmount companyId')
      .lean();

    const formattedContacts = contacts.map(c => {
      const isSupplier = (c.partyType || "").toLowerCase() === "supplier" || (c.partyType || "").toLowerCase() === "vendor";
      const bal = Number(c.currentBalance ?? 0);
      let balanceType = "Settled";
      if (isSupplier) {
        balanceType = bal > 0 ? "To Pay (हमें देना है)" : (bal < 0 ? "Advance Given (हमने एडवांस दिया है)" : "Settled");
      } else {
        balanceType = bal > 0 ? "To Collect (वसूली / ग्राहक पर बाकी)" : (bal < 0 ? "Advance Received (ग्राहक का जमा है)" : "Settled");
      }

      // Context summary for DealCloseAI agent's prompt
      let aiContext = "";
      if (isSupplier) {
        aiContext = `यह सप्लायर/वेंडर हैं (${c.name})। ${bal > 0 ? `इन्हें ₹${bal.toLocaleString('en-IN')} का भुगतान देना है।` : 'इनका हिसाब चुकता है।'}`;
      } else if (c.contactCategory && c.contactCategory !== "customer") {
        aiContext = `यह कारीगर/मिस्त्री हैं (${c.name}, पेशा: ${c.profession || c.contactCategory})। फोन: ${c.mobileNumber}।`;
      } else if (t === "offers" || t === "repeat") {
        aiContext = `यह हमारे पुराने/नियमित ग्राहक हैं (${c.name})। फोन: ${c.mobileNumber}। इन्हें नए ऑफर्स, डिस्काउंट व नए स्टॉक के बारे में बताना है और नया आर्डर पूछना है।`;
      } else {
        aiContext = `यह ग्राहक हैं (${c.name})। ${bal > 0 ? `इन पर ₹${bal.toLocaleString('en-IN')} की उधारी बकाया है।` : 'इनका कोई बकाया नहीं है, नियमित ग्राहक हैं।'}`;
      }

      return {
        id: c._id,
        partyId: c._id,
        name: c.name,
        phone: c.mobileNumber || c.alternatePhone,
        alternatePhone: c.alternatePhone || "",
        address: c.address || "",
        partyType: isSupplier ? "Supplier" : (c.contactCategory && c.contactCategory !== "customer" ? "Tradesman" : "Customer"),
        contactCategory: c.contactCategory || (isSupplier ? "supplier" : "customer"),
        profession: c.profession || "",
        currentBalance: bal,
        balanceType,
        callStatus: c.callStatus || "pending",
        nextFollowUpDate: c.nextFollowUpDate || null,
        promisedAmount: c.promisedAmount || 0,
        lastCalledAt: c.lastCalledAt || null,
        notes: c.notes || "",
        aiContextSummary: aiContext
      };
    });

    res.status(200).json({
      success: true,
      total: totalCount,
      count: formattedContacts.length,
      page: Number(page),
      contacts: formattedContacts
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const createTradeContact = async (req, res) => {
  try {
    const { name, mobileNumber, address, contactCategory, profession, skills, dailyWageRate, companyId, notes } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: 'नाम अनिवार्य है (Name is required)' });
    }

    const cleanMobile = normalizePhone(mobileNumber);
    const coId = companyId || req.companyId;

    if (!coId) {
      return res.status(400).json({ success: false, error: 'कंपनी आईडी अनिवार्य है (Company ID is required)' });
    }

    // Check duplicate
    if (cleanMobile) {
      const existing = await Party.findOne({ companyId: coId, mobileNumber: cleanMobile, isActive: true });
      if (existing) {
        existing.contactCategory = contactCategory || existing.contactCategory || "customer";
        existing.profession = profession || existing.profession;
        if (dailyWageRate !== undefined) existing.dailyWageRate = Number(dailyWageRate);
        if (notes) existing.notes = notes;
        await existing.save();
        syncPartyToSupabase(existing).catch(err => console.warn('[Supabase Sync] Trade contact sync warning:', err.message));
        return res.status(200).json({ success: true, message: 'संपर्क सफलतापूर्वक अपडेट हुआ!', contact: existing });
      }
    }

    const newContact = new Party({
      name: name.trim(),
      mobileNumber: cleanMobile,
      address: address || "Local",
      contactCategory: contactCategory || "other",
      profession: profession || "",
      skills: Array.isArray(skills) ? skills : [],
      dailyWageRate: Number(dailyWageRate || 0),
      companyId: coId,
      partyType: "customer",
      notes: notes || "",
      isActive: true
    });

    await newContact.save();
    syncPartyToSupabase(newContact).catch(err => console.warn('[Supabase Sync] New trade contact sync warning:', err.message));

    res.status(201).json({
      success: true,
      message: `✅ नया व्यापार संपर्क '${newContact.name}' दर्ज हुआ!`,
      contact: newContact
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// ==========================================
// 6. CUSTOMER HISTORY & QUOTATION
// ==========================================
export const getCustomerHistoryByPhone = async (req, res) => {
  try {
    const rawPhone = req.query.phone || req.query.mobileNumber;
    if (!rawPhone) {
      return res.status(400).json({ success: false, message: 'Phone number is required.' });
    }

    const clean = normalizePhone(rawPhone);
    const party = await Party.findOne({
      isActive: true,
      $or: [
        { mobileNumber: clean },
        { mobileNumber: { $regex: new RegExp(clean + "$") } },
        { alternatePhone: clean }
      ]
    });

    if (!party) {
      return res.status(404).json({ success: false, message: 'Customer not found.' });
    }

    const lastBill = await Bill.findOne({ partyId: party._id, isDeleted: false }).sort({ date: -1 });

    res.status(200).json({
      success: true,
      data: {
        partyId: party._id,
        customerName: party.name,
        phone: party.mobileNumber,
        currentBalance: party.currentBalance,
        lastPurchaseDate: lastBill ? lastBill.date : 'No purchase history',
        lastPurchaseAmount: lastBill ? (lastBill.finalAmount || lastBill.total) : 0,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const createQuotationForAI = async (req, res) => {
  res.status(501).json({ success: false, message: 'Quotation creation via AI API will be connected in next step.' });
};
