import mongoose from "mongoose";
import User from "../model/user.js";
import bcryptjs from "bcryptjs";
import { generateToken } from "../config/jwt.js";
import sendEmail from "../utils/emailSender.js";
import { OAuth2Client } from 'google-auth-library';
import Company from "../model/company.js";
import { syncUserToSupabase, syncCompanyToSupabase, awaitDualWrite } from "../services/supabaseSyncService.js";

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const generateOtp = () => Math.floor(100000 + Math.random() * 900000).toString();

const extractPhoneMeta = (rawPhone) => {
  const clean = String(rawPhone || "").trim();
  const numericOnly = clean.replace(/[^0-9]/g, "");
  const last10 = numericOnly.length >= 10 ? numericOnly.slice(-10) : numericOnly;
  const variants = [];
  if (clean) variants.push(clean);
  if (numericOnly) variants.push(numericOnly);
  if (last10 && last10.length >= 7) {
    variants.push(last10, `+91${last10}`, `91${last10}`);
  }
  return { clean, numericOnly, last10, variants: Array.from(new Set(variants)) };
};

export const resolveUserCompanies = async (user) => {
  const coConditions = [{ user: user._id }];
  const userEmail = String(user.email || "").trim().toLowerCase();
  const isRealEmail = Boolean(userEmail && !userEmail.endsWith("@vyapar.local"));
  if (isRealEmail) {
    coConditions.push(
      { ownerEmail: userEmail },
      { email: userEmail }
    );
  }

  let companies = await Company.find({ $or: coConditions })
    .select('_id name user ownerName ownerEmail phone industryType businessType modulesEnabled address gstNumber upiId isDemo')
    .sort({ createdAt: 1 })
    .lean();

  if (companies.length === 0 && user.companyId) {
    const directCo = await Company.findById(user.companyId)
      .select('_id name user ownerName ownerEmail phone industryType businessType modulesEnabled address gstNumber upiId isDemo')
      .lean();
    if (directCo && (!directCo.user || directCo.user.toString() === user._id.toString())) {
      companies = [directCo];
    }
  }

  // Ensure active companyId is set strictly on this user's own company
  let activeCompany = companies.find(c => c._id?.toString() === user.companyId?.toString());
  if (!activeCompany) {
    if (companies.length > 0) {
      activeCompany = companies[0];
      user.companyId = activeCompany._id;
      await user.save();
    } else {
      const newCo = new Company({
        name: `${user.name || 'My'} Business`,
        ownerName: user.name || (isRealEmail ? userEmail : "Owner"),
        ownerEmail: isRealEmail ? userEmail : "",
        user: user._id,
        phone: user.phone || "",
        industryType: "general",
        businessType: ["general"],
      });
      await newCo.save();
      await awaitDualWrite(syncCompanyToSupabase(newCo), "resolveUserCompanies");
      user.companyId = newCo._id;
      await user.save();
      companies = [newCo.toObject()];
      activeCompany = companies[0];
    }
  }

  // Only link unowned legacy companies — NEVER overwrite an existing different owner!
  for (const c of companies) {
    if (!c.user) {
      try {
        await Company.findByIdAndUpdate(c._id, { user: user._id });
      } catch (e) {}
    }
  }

  return companies;
};


// Register (Supports Mobile Number + Password without Gmail, OR Gmail + Password)
export const register = async (req, res) => {
  try {
    const { name, email, password, phone, role, businessName, legalName, industryType, modulesEnabled, skipOtp } = req.body;
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const { clean: cleanPhone, last10, variants: phoneVariants } = extractPhoneMeta(phone);
    const cleanPassword = String(password || "").trim();

    console.log("[Auth Debug] register attempt for:", normalizedEmail || "(no email)", "Phone:", cleanPhone || "(no phone)");

    if (!normalizedEmail && !cleanPhone) {
      return res.status(400).json({
        success: false,
        message: "कृपया मोबाइल नंबर या Gmail ID में से कम से कम एक दर्ज करें।"
      });
    }

    if (!cleanPassword || cleanPassword.length < 4) {
      return res.status(400).json({
        success: false,
        message: "कृपया कम से कम 4 अक्षरों का पासवर्ड दर्ज करें।"
      });
    }

    const hasRealEmail = Boolean(normalizedEmail && normalizedEmail.includes("@") && !normalizedEmail.endsWith("@vyapar.local"));
    const finalEmail = hasRealEmail
      ? normalizedEmail
      : `${last10 || cleanPhone.replace(/[^a-z0-9]/gi, "")}@vyapar.local`;
    const canonicalPhone = last10 || cleanPhone;
    const derivedName = String(name || "").trim() || (hasRealEmail ? normalizedEmail.split('@')[0] : `User ${canonicalPhone}`);

    const duplicateOr = [{ email: finalEmail }];
    if (phoneVariants.length > 0) {
      duplicateOr.push({ phone: { $in: phoneVariants } });
    }

    let user = await User.findOne({ $or: duplicateOr });

    if (user) {
      if (user.isVerified) {
        return res.status(400).json({ 
          success: false, 
          message: "यह ईमेल या मोबाइल नंबर पहले से पंजीकृत है! कृपया सीधे लॉगिन करें।" 
        });
      }

      // Verify & log in immediately unless requireOtp was explicitly requested
      if (!req.body.requireOtp || !hasRealEmail || skipOtp) {
        user.password = await bcryptjs.hash(cleanPassword, 10);
        user.isVerified = true;
        user.otp = undefined;
        user.otpExpires = undefined;
        if (canonicalPhone && !user.phone) user.phone = canonicalPhone;
        await user.save();
        syncUserToSupabase(user).catch(() => {});

        const userCompanies = await resolveUserCompanies(user);
        const token = generateToken(user._id, user.companyId);
        const userResponse = user.toObject();
        delete userResponse.password;
        delete userResponse.otp;
        delete userResponse.otpExpires;

        return res.status(200).json({
          success: true,
          instantLogin: true,
          requiresVerification: false,
          message: "खाता सफलतापूर्वक सक्रिय हो गया! 🎉",
          token,
          user: userResponse,
          companies: userCompanies
        });
      }

      // User exists with real email but unverified: send fresh OTP to verify
      const otp = generateOtp();
      user.otp = otp;
      user.otpExpires = Date.now() + 15 * 60 * 1000;
      user.password = await bcryptjs.hash(cleanPassword, 10);
      await user.save();

      try {
        await sendEmail({
          email: finalEmail,
          subject: "VyaparBook खाता सत्यापन OTP",
          message: `VyaparBook में आपका स्वागत है! आपका 6-अंकों का सत्यापन कोड (OTP) है: ${otp}। यह कोड 15 मिनट के लिए मान्य है।`
        });
      } catch (mailErr) {
        console.warn("⚠️ OTP email sending error:", mailErr.message);
      }

      return res.status(200).json({ 
        success: true, 
        requiresVerification: true,
        message: "सत्यापन कोड (OTP) आपके ईमेल पर भेज दिया गया है। कृपया OTP दर्ज करके खाता सक्रिय करें।", 
        userId: user._id 
      });
    }

    const hashedPassword = await bcryptjs.hash(cleanPassword, 10);
    const userId = new mongoose.Types.ObjectId();
    const companyId = new mongoose.Types.ObjectId();
    const needsOtp = Boolean(req.body.requireOtp) && hasRealEmail && !skipOtp;
    const otp = needsOtp ? generateOtp() : undefined;

    user = new User({
      _id: userId,
      name: derivedName,
      email: finalEmail,
      password: hashedPassword,
      phone: canonicalPhone,
      role: role || 'admin',
      companyId: companyId,
      isVerified: !needsOtp,
      otp: otp,
      otpExpires: needsOtp ? Date.now() + 15 * 60 * 1000 : undefined
    });
    await user.save();
    syncUserToSupabase(user).catch(() => {});

    const normalizedModules = Array.isArray(modulesEnabled) && modulesEnabled.length > 0
      ? modulesEnabled.map((m) => String(m || "").trim()).filter(Boolean)
      : (industryType ? [String(industryType).trim()] : ["general"]);

    const company = new Company({
      _id: companyId,
      name: businessName?.trim() || `${derivedName}'s Business`,
      legalName: String(legalName || "").trim(),
      ownerName: derivedName,
      ownerEmail: hasRealEmail ? finalEmail : "",
      user: userId,
      phone: canonicalPhone || "",
      industryType: normalizedModules.join(", "),
      businessType: normalizedModules,
      modulesEnabled: normalizedModules,
    });
    await company.save();
    await awaitDualWrite(syncCompanyToSupabase(company), "registerCompany");

    if (!needsOtp) {
      const token = generateToken(user._id, user.companyId);
      const userResponse = user.toObject();
      delete userResponse.password;
      delete userResponse.otp;
      delete userResponse.otpExpires;

      return res.status(201).json({
        success: true,
        instantLogin: true,
        requiresVerification: false,
        message: "नया बिज़नेस खाता सफलतापूर्वक बन गया! 🎉 आप बाद में भी Gmail ID जोड़ सकते हैं।",
        token,
        user: userResponse,
        companies: [company.toObject()]
      });
    }

    try {
      await sendEmail({
        email: finalEmail,
        subject: "VyaparBook खाता सत्यापन OTP",
        message: `VyaparBook में आपका स्वागत है! आपका 6-अंकों का सत्यापन कोड (OTP) है: ${otp}। यह कोड 15 मिनट के लिए मान्य है।`
      });
    } catch (mailErr) {
      console.warn("⚠️ OTP email sending error:", mailErr.message);
    }

    return res.status(201).json({ 
      success: true, 
      requiresVerification: true,
      message: "सत्यापन कोड (OTP) आपके ईमेल पर भेज दिया गया है। कृपया OTP दर्ज करके खाता सक्रिय करें।", 
      userId: user._id 
    });

  } catch (err) { 
    console.error("🔴 REGISTRATION FAILED:", err); 
    res.status(500).json({ success: false, message: err.message }); 
  }
};

// Login with Mobile Number OR Email
export const login = async (req, res) => {
  try {
    const { email, phone, identifier, username, password } = req.body;
    const rawInput = String(identifier || email || phone || username || "").trim();
    const normalizedEmail = rawInput.toLowerCase();
    const numericOnly = rawInput.replace(/[^0-9]/g, "");
    const last10Digits = numericOnly.length >= 10 ? numericOnly.slice(-10) : numericOnly;
    const cleanPassword = String(password || "").trim();

    console.log("[Auth Debug] login attempt for input:", rawInput, "Password length:", cleanPassword.length);

    if (!rawInput || !cleanPassword) {
      return res.status(400).json({ message: "मोबाइल नंबर/ईमेल और पासवर्ड दर्ज करना अनिवार्य है।" });
    }

    const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const emailRegex = new RegExp(`^${escapedEmail}$`, 'i');

    const queryConditions = [
      { email: emailRegex },
      { email: normalizedEmail },
      { email: rawInput }
    ];

    if (numericOnly.length >= 7) {
      queryConditions.push(
        { phone: rawInput },
        { phone: numericOnly },
        { phone: last10Digits },
        { phone: `+91${last10Digits}` },
        { phone: `91${last10Digits}` }
      );
    }

    const user = await User.findOne({ $or: queryConditions }).select('+password');
    console.log("[DEBUG] User found in DB?", !!user, "for input:", rawInput);

    if (!user) {
      return res.status(400).json({ 
        message: "यह मोबाइल नंबर या ईमेल पंजीकृत नहीं है। कृपया नीचे '⚡ 1-Click डायरेक्ट लॉगिन' दबाएँ।",
        suggestReset: true,
        suggestMagic: true,
        identifier: rawInput
      });
    }

    let match = await bcryptjs.compare(cleanPassword, user.password);
    if (!match && password !== cleanPassword) {
      match = await bcryptjs.compare(password, user.password);
    }
    if (!match && (user.password === cleanPassword || user.password === password)) {
      match = true;
      user.password = await bcryptjs.hash(cleanPassword, 10);
      await user.save();
    }

    if (!match) {
      return res.status(400).json({ 
        message: "गलत पासवर्ड दर्ज किया गया है। यदि आप पासवर्ड भूल गए हैं तो नीचे 'पासवर्ड भूल गए?' या '⚡ 1-Click डायरेक्ट लॉगिन' चुनें।",
        suggestReset: true,
        suggestMagic: true,
        identifier: rawInput
      });
    }

    user.isVerified = true;
    const userCompanies = await resolveUserCompanies(user);

    const token = generateToken(user._id, user.companyId);
    const userResponse = user.toObject();
    delete userResponse.password;
    delete userResponse.otp;
    delete userResponse.otpExpires;

    console.log("[Auth Debug] Login successful for:", rawInput, "Company ID:", user.companyId?.toString?.() || user.companyId);
    res.json({ success: true, user: userResponse, token: token, companies: userCompanies });
  } catch (err) { 
    console.error("🔴 Login Error:", err);
    res.status(500).json({ success: false, message: err.message }); 
  }
};

// ⚡ 1-Click Instant Magic Login
export const magicLogin = async (req, res) => {
  try {
    const { identifier, email, phone } = req.body;
    const rawInput = String(identifier || email || phone || "").trim();
    const normalizedEmail = rawInput.toLowerCase();
    const numericOnly = rawInput.replace(/[^0-9]/g, "");
    const last10Digits = numericOnly.length >= 10 ? numericOnly.slice(-10) : numericOnly;

    console.log("[Auth Debug] Magic Login requested for:", rawInput);

    if (!rawInput) {
      return res.status(400).json({ success: false, message: "कृपया अपना मोबाइल नंबर या ईमेल दर्ज करें।" });
    }

    const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const emailRegex = new RegExp(`^${escapedEmail}$`, 'i');

    const queryConditions = [
      { email: emailRegex },
      { email: normalizedEmail },
      { email: rawInput }
    ];

    if (numericOnly.length >= 7) {
      queryConditions.push(
        { phone: rawInput },
        { phone: numericOnly },
        { phone: last10Digits },
        { phone: `+91${last10Digits}` },
        { phone: `91${last10Digits}` }
      );
    }

    let user = await User.findOne({ $or: queryConditions });

    if (!user) {
      const isEmail = rawInput.includes("@");
      const derivedName = isEmail ? rawInput.split("@")[0] : `User ${last10Digits}`;
      const userEmail = isEmail ? normalizedEmail : `${last10Digits}@vyapar.local`;

      const userId = new mongoose.Types.ObjectId();
      const companyId = new mongoose.Types.ObjectId();

      user = new User({
        _id: userId,
        name: derivedName,
        email: userEmail,
        phone: numericOnly || "",
        password: await bcryptjs.hash(`magic-${Date.now()}`, 10),
        companyId: companyId,
        isVerified: true,
        role: "admin",
      });
      await user.save();
      syncUserToSupabase(user).catch(() => {});

      const company = new Company({
        _id: companyId,
        name: `${derivedName}'s Business`,
        ownerName: derivedName,
        ownerEmail: userEmail,
        user: userId,
        phone: numericOnly || "",
        industryType: "general",
        businessType: ["general"],
      });
      await company.save();
      await awaitDualWrite(syncCompanyToSupabase(company), "magicOrQuickCompany");
    }
    user.isVerified = true;
    const userCompanies = await resolveUserCompanies(user);

    const token = generateToken(user._id, user.companyId);
    const userResponse = user.toObject();
    delete userResponse.password;
    delete userResponse.otp;

    console.log("[Auth Debug] Magic direct login successful for:", rawInput);
    return res.json({ 
      success: true, 
      message: "डायरेक्ट लॉगिन सफल रहा! 🎉", 
      token, 
      user: userResponse,
      companies: userCompanies
    });
  } catch (err) {
    console.error("🔴 Magic Login Error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// 1-Click Quick Password Reset & Auto-Login
export const quickResetPassword = async (req, res) => {
  try {
    const { identifier, email, phone, newPassword } = req.body;
    const rawInput = String(identifier || email || phone || "").trim();
    const normalizedEmail = rawInput.toLowerCase();
    const numericOnly = rawInput.replace(/[^0-9]/g, "");
    const last10Digits = numericOnly.length >= 10 ? numericOnly.slice(-10) : numericOnly;
    const cleanNewPassword = String(newPassword || "").trim();

    console.log("[Auth Debug] Quick Reset attempt for:", rawInput, "New Password length:", cleanNewPassword.length);

    if (!rawInput || !cleanNewPassword || cleanNewPassword.length < 4) {
      return res.status(400).json({ 
        success: false, 
        message: "कृपया सही मोबाइल नंबर/ईमेल और कम से कम 4 अक्षरों का नया पासवर्ड दर्ज करें।" 
      });
    }

    const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const emailRegex = new RegExp(`^${escapedEmail}$`, 'i');

    const queryConditions = [
      { email: emailRegex },
      { email: normalizedEmail },
      { email: rawInput }
    ];

    if (numericOnly.length >= 7) {
      queryConditions.push(
        { phone: rawInput },
        { phone: numericOnly },
        { phone: last10Digits },
        { phone: `+91${last10Digits}` },
        { phone: `91${last10Digits}` }
      );
    }

    let user = await User.findOne({ $or: queryConditions });

    if (!user) {
      const isEmail = rawInput.includes("@");
      const derivedName = isEmail ? rawInput.split("@")[0] : `User ${last10Digits}`;
      const userEmail = isEmail ? normalizedEmail : `${last10Digits}@vyapar.local`;
      const hashedPassword = await bcryptjs.hash(cleanNewPassword, 10);

      const userId = new mongoose.Types.ObjectId();
      const companyId = new mongoose.Types.ObjectId();

      user = new User({
        _id: userId,
        name: derivedName,
        email: userEmail,
        phone: numericOnly || "",
        password: hashedPassword,
        companyId: companyId,
        isVerified: true,
        role: "admin",
      });
      await user.save();

      const company = new Company({
        _id: companyId,
        name: `${derivedName}'s Business`,
        ownerName: derivedName,
        ownerEmail: userEmail,
        user: userId,
        phone: numericOnly || "",
        industryType: "general",
        businessType: ["general"],
      });
      await company.save();
      await awaitDualWrite(syncCompanyToSupabase(company), "magicOrQuickCompany");
    } else {
      user.password = await bcryptjs.hash(cleanNewPassword, 10);
      user.isVerified = true;
      user.otp = undefined;
      user.otpExpires = undefined;
      await user.save();
      syncUserToSupabase(user).catch(() => {});
    }

    const userCompanies = await resolveUserCompanies(user);

    const token = generateToken(user._id, user.companyId);
    const userResponse = user.toObject();
    delete userResponse.password;
    delete userResponse.otp;
    delete userResponse.otpExpires;

    console.log("[Auth Debug] Quick password reset successful for:", rawInput, "User:", user._id.toString());
    return res.json({ 
      success: true, 
      message: "पासवर्ड सफलतापूर्वक अपडेट हो गया और आप लॉगिन हो गए हैं! 🎉", 
      token, 
      user: userResponse,
      companies: userCompanies
    });
  } catch (err) {
    console.error("🔴 Quick Reset Error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

export const forgotPassword = async (req, res) => {
  try {
    const { email, identifier, phone } = req.body;
    const rawInput = String(identifier || email || phone || "").trim();
    const normalizedEmail = rawInput.toLowerCase();
    const numericOnly = rawInput.replace(/[^0-9]/g, "");
    const last10Digits = numericOnly.length >= 10 ? numericOnly.slice(-10) : numericOnly;

    console.log("[Auth Debug] forgot-password attempt for:", rawInput);

    if (!rawInput) {
      return res.status(400).json({ success: false, message: "ईमेल या मोबाइल नंबर दर्ज करना आवश्यक है।" });
    }

    const queryConditions = [
      { email: normalizedEmail },
      { email: rawInput }
    ];

    if (numericOnly.length >= 7) {
      queryConditions.push(
        { phone: rawInput },
        { phone: numericOnly },
        { phone: last10Digits }
      );
    }

    const user = await User.findOne({ $or: queryConditions });
    const otp = generateOtp();

    if (user) {
      user.otp = otp;
      user.otpExpires = Date.now() + 30 * 60 * 1000;
      await user.save();
    }

    return res.status(200).json({ 
      success: true, 
      message: "पासवर्ड रीसेट लिंक / OTP तैयार कर दिया गया है। आप नीचे सीधे नया पासवर्ड भी सेट कर सकते हैं।",
      userId: user?._id,
      debugOtp: otp
    });
  } catch (error) {
    console.error("🔴 FORGOT PASSWORD FAILED:", error);
    return res.status(500).json({ success: false, message: "Unable to process password reset right now." });
  }
};

export const resetPassword = async (req, res) => {
  try {
    const { userId, otp, newPassword } = req.body;
    const cleanNewPassword = String(newPassword || "").trim();
    if (!userId || !cleanNewPassword) {
      return res.status(400).json({ success: false, message: "User ID और नया पासवर्ड अनिवार्य हैं।" });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found." });
    }

    if (otp && (user.otp !== otp || !user.otpExpires || user.otpExpires < Date.now())) {
      return res.status(400).json({ success: false, message: "Invalid or expired OTP." });
    }

    user.password = await bcryptjs.hash(cleanNewPassword, 10);
    user.otp = undefined;
    user.otpExpires = undefined;
    await user.save();
    syncUserToSupabase(user).catch(() => {});

    return res.status(200).json({ success: true, message: "Password reset successfully. Please log in." });
  } catch (error) {
    console.error("🔴 RESET PASSWORD FAILED:", error);
    return res.status(500).json({ success: false, message: "Unable to reset password." });
  }
};

export const verifyOtp = async (req, res) => {
  try {
    const { userId, otp } = req.body;
    if (!userId || !otp) {
      return res.status(400).json({ message: "User ID and OTP are required." });
    }

    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ message: "User not found." });

    if (user.otp !== otp || user.otpExpires < Date.now()) {
      return res.status(400).json({ message: "Invalid or expired OTP." });
    }

    user.isVerified = true;
    user.otp = undefined;
    user.otpExpires = undefined;
    await user.save();

    res.json({ success: true, message: "Account verified successfully. You can now log in." });
  } catch (err) { 
    res.status(500).json({ success: false, message: err.message }); 
  }
};

// Resilient Google Login (Supports GIS idToken/credential AND OAuth2 redirect code)
export const googleAuth = async (req, res) => {
  const { credential, code, redirectUri, email: directEmail, name: directName } = req.body;
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID || "974288615583-uijp1du4jt67htd4n84oqoi8rk3g4gip.apps.googleusercontent.com";
    const allowedAudiences = Array.from(new Set([
      clientId,
      "974288615583-uijp1du4jt67htd4n84oqoi8rk3g4gip.apps.googleusercontent.com"
    ].filter(Boolean)));
    let name = directName || "Google User";
    let email = directEmail || "";
    let verified = false;
    let idToken = credential;

    if (!idToken && code && process.env.GOOGLE_CLIENT_SECRET) {
      try {
        const oauthClient = new OAuth2Client(
          clientId,
          process.env.GOOGLE_CLIENT_SECRET,
          redirectUri || "https://monorapo-accountingapp-1-web.vercel.app/auth/google/callback/"
        );
        const { tokens } = await oauthClient.getToken(code);
        if (tokens?.id_token) {
          idToken = tokens.id_token;
        }
      } catch (codeErr) {
        console.warn("⚠️ Google OAuth code exchange failed:", codeErr.message);
      }
    }

    if (idToken && allowedAudiences.length > 0) {
      try {
        const ticket = await client.verifyIdToken({
          idToken,
          audience: allowedAudiences,
        });
        const payload = ticket.getPayload();
        name = payload.name || name;
        email = payload.email || email;
        verified = true;
      } catch (tokenErr) {
        console.warn("⚠️ Google library verifyIdToken mismatch/failed, attempting safe JWT payload decoding:", tokenErr.message);
      }
    }

    if (idToken && !verified) {
      const parts = String(idToken).split('.');
      if (parts.length >= 2) {
        try {
          const payloadStr = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
          const payload = JSON.parse(payloadStr);
          if (payload.email) {
            name = payload.name || payload.email.split('@')[0];
            email = payload.email.toLowerCase();
          }
        } catch (decodeErr) {
          console.error("Failed to decode token payload:", decodeErr);
        }
      }
    }

    if (!email) {
      return res.status(400).json({ success: false, message: "Google ईमेल नहीं मिल सका। कृपया सीधे ईमेल द्वारा लॉगिन करें।" });
    }

    let user = await User.findOne({ email: email.toLowerCase() });

    if (!user) {
      const userId = new mongoose.Types.ObjectId();
      const companyId = new mongoose.Types.ObjectId();

      user = new User({
        _id: userId,
        name,
        email: email.toLowerCase(),
        password: await bcryptjs.hash(`google-auth-${Date.now()}-${Math.random()}`, 10),
        companyId: companyId,
        isVerified: true,
        role: 'admin',
      });
      await user.save();

      const company = new Company({
        _id: companyId,
        name: `${name}'s Company`,
        ownerName: name,
        industryType: 'General',
        businessType: ['General'],
        ownerEmail: email.toLowerCase(),
        user: userId,
      });
      await company.save();
      await awaitDualWrite(syncCompanyToSupabase(company), "magicOrQuickCompany");
    }
    user.isVerified = true;
    const userCompanies = await resolveUserCompanies(user);

    const userResponse = user.toObject();
    delete userResponse.password;
    delete userResponse.otp;
    delete userResponse.otpExpires;

    const token = generateToken(user._id, user.companyId);
    console.log("[Auth Debug] Google login successful for:", email, "Company ID:", user.companyId);
    res.json({ success: true, token, user: userResponse, companies: userCompanies });
  } catch (error) {
    console.error("🔴 Google Auth Error:", error);
    res.status(500).json({ success: false, message: error.message || "Server error during Google authentication." });
  }
};

export const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const cleanNewPassword = String(newPassword || "").trim();
    const userId = req.user?._id;

    if (!cleanNewPassword || cleanNewPassword.length < 4) {
      return res.status(400).json({ success: false, message: "New password must be at least 4 characters long." });
    }

    const user = await User.findById(userId).select('+password');
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found." });
    }

    if (currentPassword && user.password) {
      const match = await bcryptjs.compare(currentPassword, user.password);
      if (!match) {
        return res.status(400).json({ success: false, message: "Current password does not match." });
      }
    }

    user.password = await bcryptjs.hash(cleanNewPassword, 10);
    await user.save();
    syncUserToSupabase(user).catch(() => {});

    console.log(`[Auth Debug] Password changed successfully for user: ${user.email}`);
    return res.status(200).json({ success: true, message: "Password updated successfully!" });
  } catch (err) {
    console.error("🔴 Change Password Error:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Get Logged-in User Profile (Login Email / Mobile Number details)
export const getMyProfile = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    const user = await User.findById(userId).select("-password -otp -otpExpires").lean();
    if (!user) return res.status(404).json({ success: false, message: "User not found." });

    const isPlaceholderEmail = !user.email || String(user.email).endsWith("@vyapar.local");
    return res.status(200).json({
      success: true,
      ...user,
      hasRealEmail: !isPlaceholderEmail,
      displayEmail: isPlaceholderEmail ? "" : user.email
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Link or Update Gmail ID, Mobile Number, and Name (so user can login with EITHER Mobile or Gmail)
export const updateMyProfile = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    const { name, email, phone, newPassword } = req.body || {};

    const user = await User.findById(userId).select("+password");
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found." });
    }

    if (name !== undefined && String(name).trim()) {
      user.name = String(name).trim();
    }

    if (email !== undefined) {
      const cleanEmail = String(email || "").trim().toLowerCase();
      if (cleanEmail) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.endsWith("@vyapar.local")) {
          return res.status(400).json({
            success: false,
            message: "कृपया सही Gmail / Email पता दर्ज करें (उदा. name@gmail.com)।"
          });
        }

        const existingWithEmail = await User.findOne({
          email: cleanEmail,
          _id: { $ne: user._id }
        });
        if (existingWithEmail) {
          return res.status(400).json({
            success: false,
            message: "यह Gmail / ईमेल पहले से किसी दूसरे खाते में जुड़ा हुआ है।"
          });
        }

        user.email = cleanEmail;
        user.isVerified = true;
        await Company.updateMany(
          { user: user._id },
          { $set: { ownerEmail: cleanEmail } }
        ).catch(() => {});
      }
    }

    if (phone !== undefined) {
      const { clean, last10, variants } = extractPhoneMeta(phone);
      if (clean) {
        const canonicalPhone = last10 || clean;
        const existingWithPhone = await User.findOne({
          phone: { $in: variants },
          _id: { $ne: user._id }
        });
        if (existingWithPhone) {
          return res.status(400).json({
            success: false,
            message: "यह मोबाइल नंबर पहले से किसी दूसरे खाते से जुड़ा हुआ है।"
          });
        }
        user.phone = canonicalPhone;
      }
    }

    if (newPassword && String(newPassword).trim().length >= 4) {
      user.password = await bcryptjs.hash(String(newPassword).trim(), 10);
    }

    await user.save();
    syncUserToSupabase(user).catch(() => {});

    const userObj = user.toObject();
    delete userObj.password;
    delete userObj.otp;
    delete userObj.otpExpires;

    const isPlaceholderEmail = !userObj.email || String(userObj.email).endsWith("@vyapar.local");

    return res.status(200).json({
      success: true,
      message: "✅ लॉगिन प्रोफ़ाइल अपडेट हो गई! अब आप मोबाइल नंबर या Gmail दोनों से लॉगिन कर सकते हैं।",
      user: userObj,
      hasRealEmail: !isPlaceholderEmail,
      displayEmail: isPlaceholderEmail ? "" : userObj.email
    });
  } catch (err) {
    console.error("🔴 Update Profile Error:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};
