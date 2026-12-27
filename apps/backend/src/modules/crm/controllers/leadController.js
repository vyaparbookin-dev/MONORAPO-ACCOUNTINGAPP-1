import mongoose from 'mongoose';
import Lead from '../models/lead.js';
import Party from '../../../model/party.js';
import Company from '../../../model/company.js';
import { uploadBillImage } from '../../../services/storageService.js';

const resolveUploadedLeadImages = async (rawImages, companyId) => {
  if (!Array.isArray(rawImages)) return undefined;
  const unique = Array.from(new Set(rawImages.map((u) => String(u || '').trim()).filter(Boolean))).slice(0, 6);
  const out = [];
  for (let i = 0; i < unique.length; i++) {
    const val = unique[i];
    if (val.startsWith('data:')) {
      try {
        const up = await uploadBillImage({
          fileData: val,
          fileName: `crm_lead_${Date.now()}_${i}.jpg`,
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

const VALID_LEAD_STATUSES = ['new', 'contacted', 'qualified', 'unqualified', 'converted'];
const VALID_SLOTS = ['anytime', 'morning', 'afternoon', 'evening'];

const parseOptionalDate = (val) => {
  if (val === undefined || val === null || String(val).trim() === '') return undefined;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

const sanitizeLeadPayload = (body = {}) => {
  const clean = { ...body };
  delete clean._id;
  delete clean.id;
  delete clean.companyId;
  delete clean.clientTempId;

  if (clean.name !== undefined) clean.name = String(clean.name || '').trim();
  if (clean.mobileNumber !== undefined) clean.mobileNumber = String(clean.mobileNumber || '').trim();
  if (clean.email !== undefined) clean.email = String(clean.email || '').trim();
  if (clean.city !== undefined) clean.city = String(clean.city || '').trim();
  if (clean.demandDetails !== undefined) clean.demandDetails = String(clean.demandDetails || '').trim();
  if (clean.notes !== undefined) clean.notes = String(clean.notes || '').trim();
  if (clean.source !== undefined) clean.source = String(clean.source || '').trim() || 'Phone Call';
  if (clean.quotationNumber !== undefined) clean.quotationNumber = String(clean.quotationNumber || '').trim();

  if (clean.status) {
    const lower = String(clean.status).toLowerCase().trim();
    clean.status = VALID_LEAD_STATUSES.includes(lower) ? lower : 'new';
  }
  if (clean.aiPreferredSlot) {
    const slot = String(clean.aiPreferredSlot).toLowerCase().trim();
    clean.aiPreferredSlot = VALID_SLOTS.includes(slot) ? slot : 'evening';
  }

  if (!clean.quotationId || !mongoose.Types.ObjectId.isValid(clean.quotationId)) {
    delete clean.quotationId;
  }
  if (!clean.partyId || !mongoose.Types.ObjectId.isValid(clean.partyId)) {
    delete clean.partyId;
  }
  if (!clean.assignedTo || !mongoose.Types.ObjectId.isValid(clean.assignedTo)) {
    delete clean.assignedTo;
  }

  if ('entryDate' in body) {
    const d = parseOptionalDate(body.entryDate);
    if (d) clean.entryDate = d;
    else delete clean.entryDate;
  }
  if ('expectedDate' in body) {
    const d = parseOptionalDate(body.expectedDate);
    clean.expectedDate = d || null;
  }
  if ('followUpDate' in body) {
    const d = parseOptionalDate(body.followUpDate);
    clean.followUpDate = d || null;
  }

  return clean;
};

export const createLead = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) return res.status(400).json({ success: false, message: "Company ID is missing" });

    const payload = sanitizeLeadPayload(req.body);
    if (!payload.name) {
      return res.status(400).json({ success: false, message: "ग्राहक का नाम आवश्यक है (Customer name is required)" });
    }
    if (!payload.entryDate) payload.entryDate = new Date();
    if (payload.aiCallingEnabled === undefined) payload.aiCallingEnabled = true;
    if (Array.isArray(payload.imageUrls) && payload.imageUrls.length > 0) {
      payload.imageUrls = await resolveUploadedLeadImages(payload.imageUrls, companyId);
    }

    const lead = new Lead({ ...payload, companyId });
    await lead.save();
    res.status(201).json({ success: true, message: "ग्राहक डिमांड / लीड सफलतापूर्वक सेव हो गई!", data: lead });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getLeads = async (req, res) => {
  try {
    const { companyId } = req;
    const leads = await Lead.find({ companyId, isDeleted: { $ne: true } })
      .populate('assignedTo', 'name')
      .populate('quotationId', 'quotationNumber totalAmount status')
      .sort({ entryDate: -1, createdAt: -1 });
    res.status(200).json({ success: true, data: leads });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getLeadById = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ success: false, message: "Lead not found" });
    }
    const lead = await Lead.findOne({ _id: req.params.id, companyId: req.companyId, isDeleted: { $ne: true } })
      .populate('assignedTo', 'name')
      .populate('quotationId', 'quotationNumber totalAmount status');
    if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });
    res.status(200).json({ success: true, data: lead });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateLead = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ success: false, message: "Lead not found" });
    }
    const safeUpdate = sanitizeLeadPayload(req.body);
    if (Array.isArray(safeUpdate.imageUrls)) {
      safeUpdate.imageUrls = await resolveUploadedLeadImages(safeUpdate.imageUrls, req.companyId);
    }
    const lead = await Lead.findOneAndUpdate(
      { _id: req.params.id, companyId: req.companyId, isDeleted: { $ne: true } },
      safeUpdate,
      { new: true }
    );
    if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });
    res.status(200).json({ success: true, message: "लीड सफलतापूर्वक अपडेट हो गई!", data: lead });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const deleteLead = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ success: false, message: "Lead not found" });
    }
    const lead = await Lead.findOneAndUpdate(
      { _id: req.params.id, companyId: req.companyId },
      { isDeleted: true },
      { new: true }
    );
    if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });
    res.status(200).json({ success: true, message: "Lead deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const triggerLeadAiCall = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ success: false, message: "Lead not found" });
    }
    const lead = await Lead.findOne({ _id: req.params.id, companyId: req.companyId, isDeleted: { $ne: true } });
    if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });

    const phone = String(lead.mobileNumber || '').trim();
    if (!phone) {
      return res.status(400).json({ success: false, message: "ग्राहक का मोबाइल नंबर नहीं है — कृपया नंबर जोड़ें।" });
    }

    const company = await Company.findById(req.companyId).lean();
    const shopName = company?.businessName || company?.name || "हमारी दुकान";
    const aiScript = `नमस्ते ${lead.name || 'जी'}! मैं ${shopName} से बोल रहा हूँ। आपने ${lead.demandDetails || lead.notes || 'सामान'} के बारे में बात की थी। क्या आपको माल कब तक चाहिए और हम कोटेशन या ऑर्डर फाइनल करें?`;

    lead.aiCallingEnabled = true;
    lead.aiCallStatus = "SCHEDULED";
    lead.aiCallSummary = req.body?.summary || `DealCloseAI फ़ॉलो-अप कतार में जोड़ा गया (${lead.aiPreferredSlot || 'evening'})`;
    if (req.body?.followUpDate) {
      const fDate = parseOptionalDate(req.body.followUpDate);
      if (fDate) lead.followUpDate = fDate;
    }
    await lead.save();

    res.status(200).json({
      success: true,
      message: "🤖 लीड को DealCloseAI कॉलिंग कतार में जोड़ दिया गया है!",
      aiScript,
      data: lead,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const convertLeadToCustomer = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ success: false, message: "Lead not found" });
    }
    const lead = await Lead.findOne({ _id: req.params.id, companyId: req.companyId, isDeleted: { $ne: true } });
    if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });

    const rawPhone = String(lead.mobileNumber || lead.phone || '').trim();
    let party = null;
    if (lead.partyId) {
      party = await Party.findOne({ _id: lead.partyId, companyId: req.companyId, isDeleted: { $ne: true } });
    }
    if (!party && rawPhone) {
      party = await Party.findOne({ companyId: req.companyId, mobileNumber: rawPhone, isDeleted: { $ne: true } });
    }
    if (!party) {
      party = await Party.create({
        companyId: req.companyId,
        name: lead.name || lead.customerName || "Converted Customer",
        mobileNumber: rawPhone,
        email: lead.email || "",
        city: lead.city || "",
        address: lead.city || "Local",
        notes: lead.demandDetails || lead.notes || "",
        partyType: "customer",
      });
    }
    lead.partyId = party._id;
    lead.status = "converted";
    await lead.save();

    res.status(200).json({ success: true, message: "Lead converted to customer", data: { lead, party } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};