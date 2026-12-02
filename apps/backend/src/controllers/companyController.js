import mongoose from 'mongoose';
import Company from "../model/company.js";
import User from "../model/user.js";
import Lead from "../model/lead.js";
import { supabase } from "../config/supabase.js";
import { syncCompanyToSupabase, awaitDualWrite } from "../services/supabaseSyncService.js";
import { getCompaniesFromSupabase, getCompanyByIdFromSupabase } from "../services/supabaseReadService.js";
import { normalizeOfficeContacts } from "../utils/companyContacts.js";
import { isCompanyOwnedByUser, buildUserCompanyOwnerFilter } from "../middleware/authmiddleware.js";

export const addCompany = async (req, res) => {
  try {
    if (req.user?.isGuest) {
      return res.status(403).json({ success: false, message: "गेस्ट मोड में नई कंपनी नहीं बनाई जा सकती। कृपया लॉगिन करें।" });
    }
    const userId = req.user?._id || req.user?.id;
    const rawEmail = String(req.user?.email || "").trim().toLowerCase();
    const isRealUserEmail = Boolean(rawEmail && !rawEmail.endsWith("@vyapar.local"));
    const { modulesEnabled, activeModules, linkedModules, officeContacts, ...restBody } = req.body || {};

    const cleanIndustry = String(restBody.industryType || "general").trim();
    const parsedModules = Array.isArray(modulesEnabled)
      ? modulesEnabled
      : Array.isArray(activeModules)
        ? activeModules
        : Array.isArray(linkedModules)
          ? linkedModules
          : [];
    const normalizedModules = parsedModules.map((m) => String(m || "").trim()).filter(Boolean);
    const normalizedBusinessType = Array.isArray(restBody.businessType)
      ? restBody.businessType.filter(Boolean)
      : restBody.businessType
        ? [String(restBody.businessType).trim()]
        : (normalizedModules.length > 0 ? normalizedModules : [cleanIndustry || "general"]);

    const companyData = {
      ...restBody,
      legalName: String(restBody.legalName || "").trim(),
      tradeName: String(restBody.tradeName || "").trim(),
      industryType: normalizedModules.length > 0 && (!cleanIndustry || cleanIndustry === "general" || cleanIndustry === "multi-industry")
        ? normalizedModules.join(", ")
        : cleanIndustry,
      businessType: normalizedBusinessType.length > 0 ? normalizedBusinessType : [cleanIndustry || "general"],
      ownerName: restBody.ownerName || req.user?.name || "Owner",
      ownerEmail: isRealUserEmail ? rawEmail : (restBody.ownerEmail || ""),
      officeContacts: normalizeOfficeContacts(officeContacts),
      modulesEnabled: normalizedModules,
      user: userId
    };
    const company = new Company(companyData);
    await company.save();

    // If user didn't have a primary companyId yet, attach this one
    if (userId && mongoose.Types.ObjectId.isValid(userId) && !req.user?.companyId) {
      await User.findByIdAndUpdate(userId, { $set: { companyId: company._id } }).catch(() => {});
    }

    // Awaited Dual-Write to Supabase (deterministic UUID + full industry/business metadata)
    await awaitDualWrite(syncCompanyToSupabase(company), "addCompany");

    res.status(201).json({ success: true, company });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const listCompanies = async (req, res) => {
  try {
    if (req.user?.isGuest) {
      return res.json({ success: true, companies: [] });
    }

    const userId = req.user?._id || req.user?.id;
    const userEmail = String(req.user?.email || "").trim().toLowerCase();
    const isRealEmail = Boolean(userEmail && !userEmail.endsWith("@vyapar.local"));

    console.log("[Company Debug] listCompanies for userId:", userId?.toString?.() || userId, "email:", userEmail);

    const queryConditions = buildUserCompanyOwnerFilter(req.user);

    let companies = queryConditions.length > 0
      ? await Company.find({ $or: queryConditions }).sort({ createdAt: 1 }).lean()
      : [];

    // Supabase fallback ONLY for this authenticated user's real email if Mongo returned empty
    if ((!companies || companies.length === 0) && isRealEmail) {
      const sbCompanies = await getCompaniesFromSupabase({ email: userEmail });
      if (Array.isArray(sbCompanies) && sbCompanies.length > 0) {
        companies = sbCompanies;
      }
    }

    // Never return another tenant's company: if user has 0 companies, provision a clean personal company or return empty
    console.log("[Company Debug] Found owned companies count:", (companies || []).length);
    res.json({ success: true, companies: companies || [] });
  } catch (error) {
    console.error("🔴 listCompanies Error:", error.message);
    res.status(500).json({ success: false, companies: [], error: error.message });
  }
};

export const getCompany = async (req, res) => {
  try {
    if (req.user?.isGuest) {
      return res.status(403).json({ success: false, message: "Unauthorized guest access" });
    }

    let company = null;
    if (mongoose.Types.ObjectId.isValid(req.params.id)) {
      const candidate = await Company.findById(req.params.id).lean();
      if (candidate && isCompanyOwnedByUser(candidate, req.user)) {
        company = candidate;
      } else if (candidate) {
        return res.status(403).json({ success: false, message: "आप इस बिज़नेस को एक्सेस नहीं कर सकते।" });
      }
    }

    if (!company) {
      const sbCo = await getCompanyByIdFromSupabase(req.params.id);
      if (sbCo && isCompanyOwnedByUser(sbCo, req.user)) {
        company = sbCo;
      }
    }

    if (!company) return res.status(404).json({ success: false, message: 'Company not found' });
    res.json({ success: true, company });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateCompany = async (req, res) => {
  try {
    if (req.user?.isGuest) {
      return res.status(403).json({ success: false, message: "गेस्ट मोड में बिज़नेस एडिट नहीं किया जा सकता।" });
    }

    const existing = mongoose.Types.ObjectId.isValid(req.params.id)
      ? await Company.findById(req.params.id).lean()
      : null;
    if (!existing) return res.status(404).json({ success: false, message: 'Company not found' });
    if (!isCompanyOwnedByUser(existing, req.user)) {
      return res.status(403).json({ success: false, message: 'आप केवल अपने ही बिज़नेस की जानकारी बदल सकते हैं।' });
    }

    const { name, legalName, tradeName, email, phone, alternatePhone, alternatePhone2, gstType, industryType, ownershipType, gstNumber, address, upiId, customQrCode, businessType, modulesEnabled, activeModules, linkedModules, website, panNumber, bankName, accountName, accountNumber, ifscCode, caName, caPhone, invoiceThemeColor, invoiceTemplateType, logo, theme, notifications, enableGst, googleReviewUrl, instagramUrl, facebookUrl, youtubeUrl, whatsappBusinessNumber, callingContactNumber, officeContacts, hidePrimaryPhoneOnDocs, mapLocationUrl, reviewRewardCouponCode, reviewRewardCouponDiscount } = req.body;
    
    let finalEnableGst = enableGst;
    if (gstType === 'unregistered') finalEnableGst = false;

    const parsedModules = Array.isArray(modulesEnabled) ? modulesEnabled : Array.isArray(activeModules) ? activeModules : Array.isArray(linkedModules) ? linkedModules : undefined;
    const updateData = { name, legalName, tradeName, email, phone, alternatePhone, alternatePhone2, gstType, industryType, ownershipType, gstNumber, address, upiId, customQrCode, businessType, modulesEnabled: parsedModules, website, panNumber, bankName, accountName, accountNumber, ifscCode, caName, caPhone, invoiceThemeColor, invoiceTemplateType, logo, theme, notifications, googleReviewUrl, instagramUrl, facebookUrl, youtubeUrl, whatsappBusinessNumber, callingContactNumber, mapLocationUrl, reviewRewardCouponCode, reviewRewardCouponDiscount };
    if (officeContacts !== undefined) updateData.officeContacts = normalizeOfficeContacts(officeContacts);
    if (hidePrimaryPhoneOnDocs !== undefined) updateData.hidePrimaryPhoneOnDocs = Boolean(hidePrimaryPhoneOnDocs);
    if (finalEnableGst !== undefined) updateData.enableGst = finalEnableGst;

    const company = await Company.findByIdAndUpdate(
      req.params.id,
      { $set: updateData },
      { new: true, runValidators: true }
    );
    if (!company) return res.status(404).json({ success: false, message: 'Company not found' });

    await awaitDualWrite(syncCompanyToSupabase(company), "updateCompany");

    res.json({ success: true, company, message: 'Company updated successfully' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const deleteCompany = async (req, res) => {
  try {
    if (req.user?.isGuest) {
      return res.status(403).json({ success: false, message: "Guest mode cannot delete companies" });
    }
    const existing = mongoose.Types.ObjectId.isValid(req.params.id)
      ? await Company.findById(req.params.id).lean()
      : null;
    if (!existing) return res.status(404).json({ success: false, message: 'Company not found' });
    if (!isCompanyOwnedByUser(existing, req.user)) {
      return res.status(403).json({ success: false, message: 'Unauthorized: You do not own this company' });
    }

    const company = await Company.findByIdAndDelete(req.params.id);
    if (!company) return res.status(404).json({ success: false, message: 'Company not found' });

    // Reassign user's primary companyId to their next available company if deleted
    const userId = req.user?._id || req.user?.id;
    if (userId && String(req.user?.companyId || "") === String(req.params.id)) {
      const nextCo = await Company.findOne({ user: userId }).sort({ createdAt: 1 }).lean();
      await User.findByIdAndUpdate(userId, { $set: { companyId: nextCo ? nextCo._id : null } }).catch(() => {});
    }

    res.json({ success: true, message: 'Company deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// ==================== PUBLIC QR STANDEE REVIEW & CRM LEAD CAPTURE ====================
export const getPublicCompanyInfo = async (req, res) => {
  try {
    const company = await Company.findById(req.params.id)
      .select("name legalName tradeName logo address phone email upiId googleReviewUrl instagramUrl facebookUrl youtubeUrl whatsappBusinessNumber callingContactNumber officeContacts hidePrimaryPhoneOnDocs mapLocationUrl reviewRewardCouponCode reviewRewardCouponDiscount businessDescription")
      .lean();
    if (!company) return res.status(404).json({ success: false, message: "Company not found" });
    res.json({ success: true, company });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

export const submitPublicReview = async (req, res) => {
  try {
    const { name, mobileNumber, email, rating, reviewText } = req.body;
    const company = await Company.findById(req.params.id);
    if (!company) return res.status(404).json({ success: false, message: "Company not found" });

    // 1. Automatically Capture Customer into CRM as a Lead
    try {
      if (name || mobileNumber) {
        await Lead.create({
          companyId: company._id,
          name: name || "Walk-in Guest",
          mobileNumber: mobileNumber || "",
          email: email || "",
          source: "QR Code Review",
          status: rating >= 4 ? "qualified" : "contacted",
          notes: `Customer rated ${rating}⭐. Feedback: ${reviewText || "No comment"}. Unlocked coupon: ${rating >= 4 ? (company.reviewRewardCouponCode || "STAR5") : "None"}`
        });
      }
    } catch (leadErr) {
      console.warn("Could not save lead in CRM:", leadErr.message);
    }

    res.json({
      success: true,
      message: rating >= 4 ? "Review recorded! You unlocked a reward coupon!" : "Thank you for your valuable feedback!",
      rating,
      couponCode: rating >= 4 ? (company.reviewRewardCouponCode || "STAR5") : null,
      couponDiscount: rating >= 4 ? (company.reviewRewardCouponDiscount || 10) : 0,
      googleReviewUrl: company.googleReviewUrl,
      instagramUrl: company.instagramUrl,
      facebookUrl: company.facebookUrl,
      youtubeUrl: company.youtubeUrl,
      whatsappBusinessNumber: company.whatsappBusinessNumber
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};
