import Savings from "../models/savings.js";
import mongoose from "mongoose";

const normalizeFamilyMemberForSavings = (classification, familyMember) => {
  if (classification === "business") return "";
  const raw = String(familyMember || "").trim();
  if (!raw || /^(खुद\s*\(self\)|self\s*\(खुद\)|self|खुद)$/i.test(raw)) {
    return "Self";
  }
  return raw;
};

const normalizeSavingsPayload = (raw = {}) => {
  const data = { ...raw };

  // Strip non-ObjectId _id (e.g. "sav_...") into clientId so Mongoose never throws CastError
  if (data._id && !mongoose.Types.ObjectId.isValid(String(data._id))) {
    if (!data.clientId) data.clientId = String(data._id);
    delete data._id;
  }
  if (data.id && !data.clientId && !mongoose.Types.ObjectId.isValid(String(data.id))) {
    data.clientId = String(data.id);
  }
  delete data.id;

  const sType = data.savingsType || data.type || "RD";
  data.savingsType = sType;
  data.type = sType;

  const instAmt = Number(data.installmentAmount ?? data.monthlyInstallment ?? 0);
  data.installmentAmount = instAmt;
  data.monthlyInstallment = instAmt;

  const dueDay = Number(data.dueDayOfMonth ?? data.monthlyDueDay ?? 26);
  const safeDueDay = Math.min(31, Math.max(1, isNaN(dueDay) ? 26 : dueDay));
  data.dueDayOfMonth = safeDueDay;
  data.monthlyDueDay = safeDueDay;

  const cls = data.classification || data.savingsCategory || "personal";
  data.classification = cls;
  data.savingsCategory = cls;

  const fSource = data.fundSource || data.sourceOfFunds || "business_salary";
  data.fundSource = fSource;
  data.sourceOfFunds = fSource;

  const instName = data.institutionName ?? data.bankOrPlatform ?? "";
  data.institutionName = instName;
  data.bankOrPlatform = instName;

  data.familyMember = normalizeFamilyMemberForSavings(cls, data.familyMember);
  data.skipExpenseLogging = Boolean(data.skipExpenseLogging);
  if (data.expenseStartDate) {
    data.expenseStartDate = String(data.expenseStartDate).slice(0, 10);
  }
  if (data.autoPaidTillToday === undefined) {
    data.autoPaidTillToday = sType !== "FD";
  }
  if (!data.expenseTarget) {
    data.expenseTarget = data.skipExpenseLogging
      ? "no_expense"
      : (cls === "business"
          ? "shop_expense"
          : (data.familyMember && data.familyMember !== "Self" ? `ghar_kharch:${data.familyMember}` : "ghar_kharch_self"));
  }

  const initDep = Number(data.initialDeposit || 0);
  const totalDep = Number(data.totalDeposited ?? data.alreadyDepositedAmount ?? data.principalAmount ?? initDep ?? 0);
  data.totalDeposited = totalDep;
  data.principalAmount = totalDep;
  data.currentValue = Number(data.currentValue ?? totalDep);
  if (data.alreadyDepositedAmount === undefined || data.alreadyDepositedAmount === "") {
    data.alreadyDepositedAmount = totalDep;
  } else {
    data.alreadyDepositedAmount = Number(data.alreadyDepositedAmount || 0);
  }
  data.alreadyPaidCount = Number(data.alreadyPaidCount || (Array.isArray(data.installments) ? data.installments.length : 0));

  const expMat = Number(data.expectedMaturityAmount ?? data.maturityAmount ?? 0);
  data.expectedMaturityAmount = expMat;
  data.maturityAmount = expMat;

  if (data.isAutoDebitEnabled === undefined) {
    data.isAutoDebitEnabled = sType !== "FD";
  }

  return data;
};

const buildSavingsIdCompanyQuery = (id, companyId) => {
  const orConds = [];
  if (mongoose.Types.ObjectId.isValid(String(id))) {
    orConds.push({ _id: id });
  }
  orConds.push({ clientId: String(id) });

  const query = { $or: orConds, isDeleted: { $ne: true } };
  if (companyId) {
    query.companyId = mongoose.Types.ObjectId.isValid(companyId)
      ? { $in: [companyId, new mongoose.Types.ObjectId(companyId)] }
      : companyId;
  }
  return query;
};

// Get all savings / investments
export const getSavings = async (req, res) => {
  try {
    const coFilter = req.companyId
      ? mongoose.Types.ObjectId.isValid(req.companyId)
        ? { $in: [req.companyId, new mongoose.Types.ObjectId(req.companyId)] }
        : req.companyId
      : null;

    const query = { isDeleted: { $ne: true } };
    if (coFilter) query.companyId = coFilter;

    const rawItems = await Savings.find(query).sort({ createdAt: -1 });
    const items = rawItems.map((doc) => {
      const obj = doc.toObject();
      obj.savingsType = obj.savingsType || obj.type || "RD";
      obj.type = obj.savingsType;
      obj.installmentAmount = Number(obj.installmentAmount || obj.monthlyInstallment || 0);
      obj.monthlyInstallment = obj.installmentAmount;
      obj.dueDayOfMonth = Number(obj.dueDayOfMonth || obj.monthlyDueDay || 26);
      obj.monthlyDueDay = obj.dueDayOfMonth;
      obj.classification = obj.classification || obj.savingsCategory || "personal";
      obj.fundSource = obj.fundSource || obj.sourceOfFunds || "business_salary";
      obj.institutionName = obj.institutionName || obj.bankOrPlatform || "";
      obj.totalDeposited = Number(obj.totalDeposited || obj.principalAmount || obj.alreadyDepositedAmount || 0);
      obj.principalAmount = obj.totalDeposited;
      obj.currentValue = Number(obj.currentValue || obj.totalDeposited || 0);
      obj.expectedMaturityAmount = Number(obj.expectedMaturityAmount || obj.maturityAmount || 0);
      obj.familyMember = normalizeFamilyMemberForSavings(obj.classification, obj.familyMember);
      if ((!Array.isArray(obj.installments) || obj.installments.length === 0) && Array.isArray(obj.installmentsHistory) && obj.installmentsHistory.length > 0) {
        obj.installments = obj.installmentsHistory.map((h) => ({
          amount: Number(h.amount || 0),
          date: h.date ? new Date(h.date).toISOString().split("T")[0] : "",
          sourceOfFund: h.source || "business_salary",
          notes: h.note || "",
        }));
      }
      return obj;
    });

    const totalPrincipal = items.reduce((s, i) => s + (Number(i.totalDeposited || i.principalAmount) || 0), 0);
    const totalMonthlyCommitment = items
      .filter((i) => (i.savingsType === "RD" || i.savingsType === "SIP") && String(i.status || "").toUpperCase() !== "CLOSED")
      .reduce((s, i) => s + (Number(i.installmentAmount || i.monthlyInstallment) || 0), 0);

    const businessSavingsTotal = items
      .filter((i) => i.classification === "business")
      .reduce((s, i) => s + (Number(i.totalDeposited || i.principalAmount) || 0), 0);

    const personalSavingsTotal = items
      .filter((i) => i.classification !== "business")
      .reduce((s, i) => s + (Number(i.totalDeposited || i.principalAmount) || 0), 0);

    res.status(200).json({
      success: true,
      data: items,
      savings: items,
      summary: {
        totalPrincipal,
        totalMonthlyCommitment,
        businessSavingsTotal,
        personalSavingsTotal,
        count: items.length,
      },
    });
  } catch (error) {
    console.error("Error fetching savings:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Create new savings account (FD / RD / SIP / etc.)
export const createSavings = async (req, res) => {
  try {
    const data = normalizeSavingsPayload(req.body);
    if (req.companyId) data.companyId = req.companyId;
    if (req.user?._id) data.userId = req.user._id;

    // Idempotency guard if client retried same clientId
    let newItem = data.clientId
      ? await Savings.findOne({ clientId: data.clientId, companyId: req.companyId, isDeleted: { $ne: true } })
      : null;

    if (newItem) {
      Object.assign(newItem, data);
      await newItem.save();
    } else {
      newItem = await Savings.create(data);
    }

    res.status(201).json({ success: true, data: newItem, message: "बचत खाता सफलतापूर्वक दर्ज हो गया!" });
  } catch (error) {
    console.error("Error creating savings:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Update savings account
export const updateSavings = async (req, res) => {
  try {
    const { id } = req.params;
    const data = normalizeSavingsPayload(req.body);
    const updated = await Savings.findOneAndUpdate(
      buildSavingsIdCompanyQuery(id, req.companyId),
      { $set: data },
      { new: true }
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: "Savings record not found" });
    }
    res.status(200).json({ success: true, data: updated, message: "बदलाव सेव हो गए!" });
  } catch (error) {
    console.error("Error updating savings:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Delete savings account
export const deleteSavings = async (req, res) => {
  try {
    const { id } = req.params;
    const deleted = await Savings.findOneAndUpdate(
      buildSavingsIdCompanyQuery(id, req.companyId),
      { isDeleted: true },
      { new: true }
    );
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Savings record not found" });
    }
    res.status(200).json({ success: true, message: "रिकॉर्ड हटा दिया गया!" });
  } catch (error) {
    console.error("Error deleting savings:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Add installment deposit (किस्त जमा करना)
export const addInstallment = async (req, res) => {
  try {
    const { id } = req.params;
    const { amount, date, source, sourceOfFund, note, notes, paymentMode, isAutoDebited, monthKey } = req.body;

    const record = await Savings.findOne(buildSavingsIdCompanyQuery(id, req.companyId));
    if (!record) {
      return res.status(404).json({ success: false, message: "Savings record not found" });
    }

    const depositAmt = Number(amount) || 0;
    const finalSource = sourceOfFund || source || record.fundSource || record.sourceOfFunds || "shop_cash";
    const finalNotes = notes || note || "";
    const dateStr = date ? String(date).slice(0, 10) : new Date().toISOString().split("T")[0];
    const resolvedMonthKey = monthKey || dateStr.slice(0, 7);

    // Prevent duplicate installment entry for auto-debit of the same month
    if (isAutoDebited && Array.isArray(record.installments)) {
      const existsForMonth = record.installments.some(
        (inst) => inst.isAutoDebited && (inst.monthKey === resolvedMonthKey || String(inst.date || "").startsWith(resolvedMonthKey))
      );
      if (existsForMonth) {
        return res.status(200).json({
          success: true,
          data: record,
          message: "इस माह की स्वतः किस्त पहले ही दर्ज हो चुकी है।",
        });
      }
    }

    record.installmentsHistory.push({
      date: date ? new Date(date) : new Date(),
      amount: depositAmt,
      source: finalSource,
      note: finalNotes,
      paymentMode: paymentMode || "bank_transfer",
    });

    if (!Array.isArray(record.installments)) record.installments = [];
    record.installments.push({
      id: req.body.id || `inst_${Date.now()}`,
      amount: depositAmt,
      date: dateStr,
      monthKey: resolvedMonthKey,
      sourceOfFund: finalSource,
      notes: finalNotes,
      isAutoDebited: Boolean(isAutoDebited),
      paidAt: new Date().toISOString(),
    });

    const newTotal = (Number(record.totalDeposited || record.principalAmount) || 0) + depositAmt;
    record.principalAmount = newTotal;
    record.totalDeposited = newTotal;
    record.currentValue = (Number(record.currentValue) || 0) + depositAmt;
    record.alreadyDepositedAmount = newTotal;
    record.alreadyPaidCount = Math.max(Number(record.alreadyPaidCount || 0) + 1, record.installments.length);
    record.lastPaidDate = dateStr;
    if (isAutoDebited) {
      record.lastAutoDebitMonth = resolvedMonthKey;
    }

    await record.save();

    res.status(200).json({
      success: true,
      data: record,
      message: `₹${depositAmt.toLocaleString("en-IN")} की किस्त सफलतापूर्वक जमा हो गई!`,
    });
  } catch (error) {
    console.error("Error adding installment:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};
