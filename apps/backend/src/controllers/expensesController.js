import mongoose from "mongoose";
import Expense from "../model/expenses.js";
import Company from "../model/company.js";
import BankAccount from "../model/bankAccount.js";
import Staff from "../model/staff.js";
import StaffTransaction from "../model/StaffTransaction.js";
import { logActivity } from "../utils/logger.js";
import { supabase } from "../config/supabase.js";
import { syncExpenseToSupabase, syncStaffToSupabase, syncStaffTxToSupabase, awaitDualWrite, mongoIdToUuid } from "../services/supabaseSyncService.js";
import { getExpensesFromSupabase, getExpenseByIdFromSupabase, mapSupabaseExpenseToExpense } from "../services/supabaseReadService.js";

const normalizeExpensePaymentMethod = (raw) => {
  const s = String(raw || "cash").trim().toLowerCase();
  if (s.includes("upi")) return "upi";
  if (s.includes("bank")) return "bank";
  if (s.includes("cheq") || s === "chq") return "cheque";
  return "cash";
};

const resolveMongoCompanyId = async (companyId) => {
  const coIdStr = String(companyId || "").trim();
  if (!coIdStr) return null;
  if (mongoose.Types.ObjectId.isValid(coIdStr)) {
    return new mongoose.Types.ObjectId(coIdStr);
  }
  try {
    const allCompanies = await Company.find({}, { _id: 1 }).lean();
    for (const c of allCompanies) {
      if (mongoIdToUuid(c._id) === coIdStr) {
        return c._id;
      }
    }
  } catch (e) {}
  return companyId;
};

const parseExpenseDateSafe = (rawVal) => {
  if (rawVal === undefined || rawVal === null || rawVal === "") return undefined;
  if (rawVal instanceof Date) {
    return isNaN(rawVal.getTime()) ? undefined : rawVal;
  }
  const s = String(rawVal).trim();
  if (!s) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const parsedIstNoon = new Date(`${s}T12:00:00+05:30`);
    return isNaN(parsedIstNoon.getTime()) ? undefined : parsedIstNoon;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? undefined : d;
};

const inFlightExpenseCreates = new Map();

export const addExpense = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }
    const resolvedCompanyId = await resolveMongoCompanyId(req.companyId);
    const expanceData = { ...req.body, companyId: resolvedCompanyId };
    const rawOfflineId = String(
      req.body.offlineLocalId ||
      req.body.localId ||
      (expanceData._id && !mongoose.Types.ObjectId.isValid(String(expanceData._id)) ? expanceData._id : "") ||
      ""
    ).trim();
    if (rawOfflineId) {
      expanceData.offlineLocalId = rawOfflineId;
    }
    if (expanceData._id && !mongoose.Types.ObjectId.isValid(String(expanceData._id))) {
      delete expanceData._id;
    }
    expanceData.paymentMethod = normalizeExpensePaymentMethod(req.body.paymentMethod || req.body.paymentMode);

    // Strict separation: Operating / Business expenses MUST NEVER carry a familyMember string (prevents Ghar Kharch misclassification)
    if (!expanceData.expenseType || expanceData.expenseType === 'operating' || expanceData.expenseType === 'business') {
      expanceData.expenseType = 'operating';
      expanceData.familyMember = '';
    } else if (expanceData.expenseType === 'drawings') {
      const rawMem = String(expanceData.familyMember || '').trim();
      expanceData.familyMember = (!rawMem || /^(खुद\s*\(self\)|self\s*\(खुद\)|self|खुद)$/i.test(rawMem)) ? 'Self' : rawMem;
    }

    // Auto-deduct from Bank / UPI Account if paymentMethod is 'upi' or 'bank'
    const pMethod = expanceData.paymentMethod;
    const amountNum = Number(req.body.amount) || 0;

    const mutexKey = rawOfflineId
      ? `off:${String(resolvedCompanyId)}:${rawOfflineId}`
      : `fp:${String(resolvedCompanyId)}:${String(expanceData.title || '').trim()}:${amountNum}:${expanceData.expenseType}:${expanceData.familyMember}`;

    if (inFlightExpenseCreates.has(mutexKey)) {
      try {
        const inFlightDoc = await inFlightExpenseCreates.get(mutexKey);
        if (inFlightDoc) {
          return res.json({ success: true, expense: inFlightDoc, deduplicated: true });
        }
      } catch (lockErr) {
        // Fall through only if first request failed before creating
      }
    }

    let resolveCreateLock, rejectCreateLock;
    const createLockPromise = new Promise((resolve, reject) => {
      resolveCreateLock = resolve;
      rejectCreateLock = reject;
    });
    inFlightExpenseCreates.set(mutexKey, createLockPromise);

    try {
    // Idempotency / Anti-Loop Guard: never create duplicate server rows for the same offlineLocalId or rapid identical retry
    if (rawOfflineId) {
      const existingByOffline = await Expense.findOne({ companyId: resolvedCompanyId, offlineLocalId: rawOfflineId });
      if (existingByOffline) {
        if (existingByOffline.isDeleted) {
          await awaitDualWrite(syncExpenseToSupabase(existingByOffline), "addExpenseDeletedNoop");
          resolveCreateLock(existingByOffline);
          return res.json({ success: true, expense: existingByOffline, deduplicated: true, deleted: true });
        }
        await awaitDualWrite(syncExpenseToSupabase(existingByOffline), "addExpenseIdempotent");
        resolveCreateLock(existingByOffline);
        return res.json({ success: true, expense: existingByOffline, deduplicated: true });
      }
    }
    const recentDupWindow = new Date(Date.now() - 20000);
    const existingRecentDup = await Expense.findOne({
      companyId: resolvedCompanyId,
      title: expanceData.title,
      amount: amountNum,
      expenseType: expanceData.expenseType,
      familyMember: expanceData.familyMember,
      isDeleted: { $ne: true },
      createdAt: { $gte: recentDupWindow }
    });
    if (existingRecentDup) {
      resolveCreateLock(existingRecentDup);
      return res.json({ success: true, expense: existingRecentDup, deduplicated: true });
    }

    let targetBank = null;
    if (req.body.bankAccountId) {
      targetBank = await BankAccount.findOne({ _id: req.body.bankAccountId, companyId: req.companyId, isDeleted: { $ne: true } });
    } else if (pMethod === 'upi') {
      // Find default UPI account or any account with UPI ID
      targetBank = await BankAccount.findOne({ companyId: req.companyId, isDefaultUPI: true, isDeleted: { $ne: true } })
        || await BankAccount.findOne({ companyId: req.companyId, upiId: { $exists: true, $ne: "" }, isDeleted: { $ne: true } });
    } else if (pMethod === 'bank') {
      targetBank = await BankAccount.findOne({ companyId: req.companyId, accountType: 'CURRENT', isDeleted: { $ne: true } })
        || await BankAccount.findOne({ companyId: req.companyId, isDeleted: { $ne: true } });
    }

    if (targetBank) {
      expanceData.bankAccountId = targetBank._id;
    }

    // Resolve staff BEFORE Expense.create so Supabase UUID / name never triggers ObjectId CastError
    const isOperating = (!expanceData.expenseType || expanceData.expenseType === 'operating') && !expanceData.familyMember;
    let staffDoc = null;
    if (expanceData.staffId) {
      if (isOperating) {
        const rawStaffRef = String(expanceData.staffId).trim();
        if (mongoose.Types.ObjectId.isValid(rawStaffRef)) {
          staffDoc = await Staff.findOne({ _id: rawStaffRef, companyId: req.companyId });
        }
        if (!staffDoc) {
          try {
            const { mongoIdToUuid } = await import("../services/supabaseSyncService.js");
            const companyStaff = await Staff.find({ companyId: req.companyId }).select("_id name").lean();
            const uuidMatch = companyStaff.find(s => mongoIdToUuid(s._id) === rawStaffRef);
            if (uuidMatch) staffDoc = await Staff.findById(uuidMatch._id);
          } catch (e) {}
        }
        if (!staffDoc) {
          staffDoc = await Staff.findOne({ companyId: req.companyId, name: new RegExp(`^${rawStaffRef.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") });
        }
      }
      if (staffDoc) {
        expanceData.staffId = staffDoc._id;
      } else if (!mongoose.Types.ObjectId.isValid(String(expanceData.staffId))) {
        delete expanceData.staffId;
      }
    }

    const expense = await Expense.create(expanceData);

    if (staffDoc && amountNum > 0) {
      try {
        const expDate = expense.date ? new Date(expense.date) : new Date();
        const textToAnalyze = `${expense.title || ''} ${expense.category || ''} ${expense.description || ''} ${expense.notes || ''}`.toLowerCase();
        let targetForMonth = req.body.forMonth;
        if (!targetForMonth) {
          if (textToAnalyze.includes('अक्टूबर') || textToAnalyze.includes('october') || textToAnalyze.includes('oct')) {
            targetForMonth = `${expDate.getFullYear()}-10`;
          } else if (textToAnalyze.includes('सितंबर') || textToAnalyze.includes('september') || textToAnalyze.includes('sep')) {
            targetForMonth = `${expDate.getFullYear()}-09`;
          } else if (textToAnalyze.includes('नवंबर') || textToAnalyze.includes('november') || textToAnalyze.includes('nov')) {
            targetForMonth = `${expDate.getFullYear()}-11`;
          } else if (textToAnalyze.includes('दिसंबर') || textToAnalyze.includes('december') || textToAnalyze.includes('dec')) {
            targetForMonth = `${expDate.getFullYear()}-12`;
          } else if (expDate.getDate() <= 10 && (/सैलरी|salary|वेतन|settlement/i.test(textToAnalyze))) {
            const prevMonthDate = new Date(expDate.getFullYear(), expDate.getMonth() - 1, 1);
            targetForMonth = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;
          } else {
            targetForMonth = `${expDate.getFullYear()}-${String(expDate.getMonth() + 1).padStart(2, '0')}`;
          }
        }

        const isSettlement = /सैलरी|salary|वेतन|settlement/i.test(textToAnalyze);
        const isBonus = /इनाम|inam|bonus|बोनस|gift|गिफ्ट|dewali|diwali|दिवाली|त्योहार|festival|reward/i.test(textToAnalyze);
        const txType = isBonus ? 'bonus' : (isSettlement ? 'salary_settlement' : 'advance');
        const debitAmt = isBonus ? 0 : amountNum;

        const stTx = await StaffTransaction.create({
          staffId: staffDoc._id,
          companyId: staffDoc.companyId || req.companyId,
          type: txType,
          salarySettlement: isSettlement,
          forMonth: targetForMonth,
          date: expDate,
          debit: debitAmt,
          amount: amountNum,
          credit: 0,
          paymentMode: expense.paymentMethod || expense.paymentMode || 'cash',
          notes: (expense.description || expense.title || `${isBonus ? 'स्टाफ बोनस / इनाम' : 'दुकान खर्च से दर्ज स्टाफ भुगतान'}: ${staffDoc.name}`).trim(),
          expenseId: expense._id,
          referenceExpenseId: expense._id
        });
        expense.staffTransactionId = stTx._id;
        expense.staffId = staffDoc._id;
        await expense.save();

        if (!isBonus) {
          staffDoc.balance = (Number(staffDoc.balance) || 0) - amountNum;
          staffDoc.updatedAt = new Date();
          await staffDoc.save();
        }

        syncStaffTxToSupabase(stTx).catch(e => console.warn("[Supabase Sync] staff tx note:", e.message));
        syncStaffToSupabase(staffDoc).catch(e => console.warn("[Supabase Sync] staff sync note:", e.message));
      } catch (staffTxErr) {
        console.warn("Auto-sync staff transaction warning:", staffTxErr.message);
      }
    }

    // --- SUPABASE DUAL-WRITE SYNC ---
    await awaitDualWrite(syncExpenseToSupabase(expense), "addExpense");

    // If target bank found and amount > 0, post withdrawal transaction
    if (targetBank && amountNum > 0) {
      targetBank.transactions.push({
        date: expense.date ? new Date(expense.date) : new Date(),
        type: 'withdrawal',
        amount: amountNum,
        note: `खर्च: ${expense.title || 'खर्च'} (${expense.category || ''})`,
        referenceNo: req.body.referenceNo || `EXP-${expense._id}`
      });

      if (targetBank.accountType === "CC_OVERDRAFT") {
        targetBank.currentOutstanding = (Number(targetBank.currentOutstanding) || 0) + amountNum;
      } else {
        targetBank.currentBalance = (Number(targetBank.currentBalance) || 0) - amountNum;
      }

      await targetBank.save();
    }
    
    // Audit Trail
    const label = expense.expenseType === 'drawings' ? `Ghar Kharch (${expense.familyMember || 'Family'})` : 'Business Expense';
    await logActivity(req, `Added ${label}: ${expense.title || 'Unknown'} for ₹${expense.amount || 0}`);

    resolveCreateLock(expense);
    res.status(201).json({ success: true, expense });
    } catch (lockBodyErr) {
      rejectCreateLock(lockBodyErr);
      throw lockBodyErr;
    } finally {
      inFlightExpenseCreates.delete(mutexKey);
    }
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

export const getExpenseById = async (req, res) => {
  try {
    // --- PHASE 2: SUPABASE PRIMARY READ ---
    try {
      const sbExpense = await getExpenseByIdFromSupabase(req.params.id, req.companyId);
      if (sbExpense) {
        return res.json({ success: true, expense: sbExpense, source: "supabase" });
      }
    } catch (sbErr) {
      console.warn("[Supabase Read] getExpenseById error, fallback to Mongo:", sbErr.message);
    }

    const id = req.params.id;
    if (id && /^[0-9a-fA-F]{24}$/.test(id)) {
      const expense = await Expense.findOne({ _id: id, companyId: req.companyId, isDeleted: false });
      if (expense) {
        syncExpenseToSupabase(expense).catch(sbErr => console.warn("[Supabase Dual-Write] expense sync note:", sbErr.message));
        return res.json({ success: true, expense });
      }
    }
    return res.status(404).json({ success: false, error: "Expense not found" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateExpense = async (req, res) => {
  try {
    const id = req.params.id;
    if (!id) {
      return res.status(400).json({ success: false, error: "Expense ID is required" });
    }

    const resolvedCompanyId = await resolveMongoCompanyId(req.companyId);
    const validCoIds = [];
    if (resolvedCompanyId && mongoose.Types.ObjectId.isValid(String(resolvedCompanyId))) {
      validCoIds.push(new mongoose.Types.ObjectId(String(resolvedCompanyId)));
    }
    if (req.companyId && mongoose.Types.ObjectId.isValid(String(req.companyId))) {
      const reqOid = new mongoose.Types.ObjectId(String(req.companyId));
      if (!validCoIds.some(v => String(v) === String(reqOid))) {
        validCoIds.push(reqOid);
      }
    }
    const coFilter = validCoIds.length > 0
      ? { companyId: { $in: validCoIds } }
      : { companyId: resolvedCompanyId || req.companyId };
    const coUuid = mongoIdToUuid(resolvedCompanyId || req.companyId);

    const updateData = { ...req.body };
    delete updateData._id;
    delete updateData.id;
    delete updateData.__v;
    delete updateData.createdAt;
    delete updateData.updatedAt;
    delete updateData.companyId;
    delete updateData.synced;
    delete updateData.isOfflineCreated;
    delete updateData.hasLocalEdits;
    delete updateData.localId;
    updateData.companyId = resolvedCompanyId || req.companyId;

    if (updateData.date !== undefined) {
      const parsedDate = parseExpenseDateSafe(updateData.date);
      if (parsedDate) {
        updateData.date = parsedDate;
      } else {
        delete updateData.date;
      }
    }

    if (updateData.paymentMethod !== undefined || updateData.paymentMode !== undefined) {
      updateData.paymentMethod = normalizeExpensePaymentMethod(updateData.paymentMethod || updateData.paymentMode);
    }

    // Strict separation: Operating expenses MUST NEVER carry a familyMember
    if (!updateData.expenseType || updateData.expenseType === 'operating' || updateData.expenseType === 'business') {
      updateData.expenseType = 'operating';
      updateData.familyMember = '';
    } else if (updateData.expenseType === 'drawings') {
      const rawMem = String(updateData.familyMember || '').trim();
      updateData.familyMember = (!rawMem || /^(खुद\s*\(self\)|self\s*\(खुद\)|self|खुद)$/i.test(rawMem)) ? 'Self' : rawMem;
    }

    const isMongoId = Boolean(id && /^[0-9a-fA-F]{24}$/.test(id));
    const isUuid = Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id));
    const isOfflineId = Boolean(id && (id.startsWith('exp_') || id.startsWith('temp_') || id.startsWith('mock_')));
    const rawOfflineLocalId = String(updateData.offlineLocalId || (isOfflineId ? id : '')).trim();
    if (rawOfflineLocalId) {
      updateData.offlineLocalId = rawOfflineLocalId;
    }

    let oldExpense = null;
    let expense = null;
    let sbUpdated = null;

    // 1. UPDATE IN SUPABASE (if UUID or Mongo ID)
    if (supabase) {
      try {
        const targetUuid = isUuid ? id : (isMongoId ? mongoIdToUuid(id) : null);
        if (targetUuid) {
          const meta = {
            expenseType: updateData.expenseType || 'operating',
            familyMember: updateData.familyMember || '',
            paymentMethod: updateData.paymentMethod || 'cash',
            transactionFlow: updateData.transactionFlow || 'given',
            isAutoRdExpense: Boolean(updateData.isAutoRdExpense),
            savingsId: updateData.savingsId ? String(updateData.savingsId) : undefined,
            forMonth: updateData.forMonth ? String(updateData.forMonth) : undefined,
            staffId: updateData.staffId ? String(updateData.staffId) : undefined,
            staffTransactionId: updateData.staffTransactionId ? String(updateData.staffTransactionId) : undefined,
            offlineLocalId: rawOfflineLocalId || undefined
          };
          const cleanDesc = (updateData.description || updateData.notes || '').replace(/\[VB_META:[^\]]+\]\s*/g, '').trim();
          const encodedDescription = `[VB_META:${JSON.stringify(meta)}] ${cleanDesc}`.trim();

          const sbPayload = {
            title: updateData.title || "खर्च",
            amount: Number(updateData.amount || 0),
            category: updateData.category || "General",
            description: encodedDescription,
            status: updateData.status || "approved",
            updated_at: new Date().toISOString()
          };
          if (updateData.date instanceof Date && !isNaN(updateData.date.getTime())) {
            sbPayload.date = updateData.date.toISOString();
          }

          const { data: updatedSbData, error: sbErr } = await supabase
            .from("expenses")
            .update(sbPayload)
            .eq("id", targetUuid)
            .eq("company_id", coUuid)
            .select()
            .maybeSingle();

          if (!sbErr && updatedSbData) {
            sbUpdated = mapSupabaseExpenseToExpense(updatedSbData);
          }
        }
      } catch (sbEx) {
        console.warn("[updateExpense] Supabase direct update note:", sbEx.message);
      }
    }

    // 2. UPDATE IN MONGODB
    if (isMongoId) {
      oldExpense = await Expense.findOne({ _id: id, ...coFilter, isDeleted: { $ne: true } });
      if (oldExpense) {
        expense = await Expense.findOneAndUpdate(
          { _id: id, ...coFilter, isDeleted: { $ne: true } },
          { $set: updateData },
          { new: true }
        );
      }
    } else if (isUuid) {
      // Find matching document in MongoDB strictly by deterministic UUID match
      const candidates = await Expense.find({ ...coFilter, isDeleted: { $ne: true } }).lean();
      const match = candidates.find(c => mongoIdToUuid(c._id) === id);
      if (match) {
        oldExpense = match;
        expense = await Expense.findOneAndUpdate(
          { _id: match._id, ...coFilter },
          { $set: updateData },
          { new: true }
        );
      }
    } else if (rawOfflineLocalId) {
      // Lookup existing synced doc by offlineLocalId so online edits of exp_/temp_ items update in-place without duplicating
      oldExpense = await Expense.findOne({
        ...coFilter,
        offlineLocalId: rawOfflineLocalId,
        isDeleted: { $ne: true }
      }).sort({ createdAt: -1 });
      if (oldExpense) {
        expense = await Expense.findOneAndUpdate(
          { _id: oldExpense._id, ...coFilter },
          { $set: updateData },
          { new: true }
        );
      }
    }

    // 3. Fallback: Only create in MongoDB for offline-created IDs not yet persisted in MongoDB or Supabase
    if (!expense && !sbUpdated && !isMongoId && !isUuid) {
      try {
        expense = await Expense.create({
          ...updateData,
          ...(rawOfflineLocalId ? { offlineLocalId: rawOfflineLocalId } : {}),
          companyId: resolvedCompanyId || req.companyId
        });
      } catch (crErr) {
        console.warn("[updateExpense] Mongo fallback create note:", crErr.message);
      }
    } else if (!expense && !sbUpdated && (isMongoId || isUuid)) {
      return res.status(404).json({ success: false, error: "Expense not found for update" });
    }

    // Dual-write sync to Supabase if we have a mongo doc
    if (expense) {
      await awaitDualWrite(syncExpenseToSupabase(expense), "updateExpense");
    }

    const finalExpense = expense ? (expense.toObject ? expense.toObject() : expense) : (sbUpdated || { ...updateData, _id: id, id });

    // 3B. Revert & Re-apply BankAccount balance if bank/paymentMethod/amount changed
    try {
      const oldAmtBank = Number(oldExpense?.amount || 0);
      const newAmtBank = Number(finalExpense?.amount || updateData.amount || 0);
      if (oldExpense?.bankAccountId && oldAmtBank > 0) {
        const oldBank = await BankAccount.findOne({ _id: oldExpense.bankAccountId, companyId: req.companyId });
        if (oldBank) {
          if (oldBank.accountType === "CC_OVERDRAFT") {
            oldBank.currentOutstanding = Math.max(0, (Number(oldBank.currentOutstanding) || 0) - oldAmtBank);
          } else {
            oldBank.currentBalance = (Number(oldBank.currentBalance) || 0) + oldAmtBank;
          }
          await oldBank.save();
        }
      }
      const pMethodNew = String(finalExpense?.paymentMethod || updateData.paymentMethod || 'cash').toLowerCase();
      let newBank = null;
      if (finalExpense?.bankAccountId) {
        newBank = await BankAccount.findOne({ _id: finalExpense.bankAccountId, companyId: req.companyId, isDeleted: { $ne: true } });
      } else if (pMethodNew === 'upi') {
        newBank = await BankAccount.findOne({ companyId: req.companyId, isDefaultUPI: true, isDeleted: { $ne: true } })
          || await BankAccount.findOne({ companyId: req.companyId, upiId: { $exists: true, $ne: "" }, isDeleted: { $ne: true } });
      } else if (pMethodNew === 'bank') {
        newBank = await BankAccount.findOne({ companyId: req.companyId, accountType: 'CURRENT', isDeleted: { $ne: true } })
          || await BankAccount.findOne({ companyId: req.companyId, isDeleted: { $ne: true } });
      }
      if (newBank && newAmtBank > 0) {
        if (newBank.accountType === "CC_OVERDRAFT") {
          newBank.currentOutstanding = (Number(newBank.currentOutstanding) || 0) + newAmtBank;
        } else {
          newBank.currentBalance = (Number(newBank.currentBalance) || 0) - newAmtBank;
        }
        await newBank.save();
        if (expense && String(expense.bankAccountId || '') !== String(newBank._id)) {
          expense.bankAccountId = newBank._id;
          await expense.save();
        }
      }
    } catch (bankUpErr) {
      console.warn("[updateExpense] Bank balance sync warning:", bankUpErr.message);
    }

    // 4. Auto-sync Staff Transaction (or revert if staffId removed or changed to drawings)
    const targetStaffId = updateData.staffId || finalExpense.staffId;
    const amountNum = Number(finalExpense.amount || updateData.amount) || 0;
    const oldStaffId = oldExpense?.staffId ? String(oldExpense.staffId) : null;
    const oldAmount = Number(oldExpense?.amount || 0);

    if (oldStaffId && (!targetStaffId || finalExpense.expenseType !== 'operating')) {
      try {
        let prevTx = null;
        if (oldExpense?.staffTransactionId) {
          prevTx = await StaffTransaction.findOneAndUpdate(
            { _id: oldExpense.staffTransactionId, companyId: req.companyId },
            { isDeleted: true },
            { new: true }
          );
        } else if (oldExpense?._id) {
          prevTx = await StaffTransaction.findOneAndUpdate(
            { expenseId: oldExpense._id, companyId: req.companyId },
            { isDeleted: true },
            { new: true }
          );
        }
        if (prevTx) syncStaffTxToSupabase(prevTx).catch(() => {});
        if (prevTx?.type !== 'bonus' && oldAmount > 0) {
          const oldStaff = await Staff.findOne({ _id: oldStaffId, companyId: req.companyId });
          if (oldStaff) {
            oldStaff.balance = (Number(oldStaff.balance) || 0) + oldAmount;
            oldStaff.updatedAt = new Date();
            await oldStaff.save();
            syncStaffToSupabase(oldStaff).catch(() => {});
          }
        }
      } catch (revErr) {
        console.warn("[updateExpense] Staff revert warning:", revErr.message);
      }
    }

    if (targetStaffId && amountNum > 0 && finalExpense.expenseType === 'operating') {
      try {
        const staffDoc = await Staff.findOne({ _id: targetStaffId, companyId: req.companyId });
        if (staffDoc) {
          let targetTx = null;
          if (finalExpense.staffTransactionId) {
            targetTx = await StaffTransaction.findOne({ _id: finalExpense.staffTransactionId, companyId: req.companyId });
          }
          if (!targetTx && finalExpense._id && /^[0-9a-fA-F]{24}$/.test(String(finalExpense._id))) {
            targetTx = await StaffTransaction.findOne({ expenseId: finalExpense._id, companyId: req.companyId, isDeleted: { $ne: true } });
          }
          const oldWasBonus = targetTx?.type === 'bonus';
          const textToAnalyze = `${finalExpense.title || ''} ${finalExpense.category || ''} ${finalExpense.description || ''} ${updateData.notes || ''}`.toLowerCase();
          const isBonus = /इनाम|inam|bonus|बोनस|gift|गिफ्ट|dewali|diwali|दिवाली|त्योहार|festival|reward/i.test(textToAnalyze);
          const isSettlement = /सैलरी|salary|वेतन|settlement/i.test(textToAnalyze);
          const txType = isBonus ? 'bonus' : (isSettlement ? 'salary_settlement' : 'advance');
          const debitAmt = isBonus ? 0 : amountNum;

          if (targetTx) {
            targetTx.staffId = staffDoc._id;
            targetTx.type = txType;
            targetTx.debit = debitAmt;
            targetTx.amount = amountNum;
            targetTx.date = finalExpense.date ? new Date(finalExpense.date) : new Date();
            targetTx.notes = (finalExpense.description || finalExpense.title || `${isBonus ? 'स्टाफ बोनस / इनाम' : 'दुकान खर्च से दर्ज स्टाफ भुगतान'}: ${staffDoc.name}`).trim();
            await targetTx.save();
            syncStaffTxToSupabase(targetTx).catch(() => {});
          } else {
            const expDate = finalExpense.date ? new Date(finalExpense.date) : new Date();
            let targetForMonth = updateData.forMonth;
            if (!targetForMonth) {
              if (textToAnalyze.includes('अक्टूबर') || textToAnalyze.includes('october') || textToAnalyze.includes('oct')) {
                targetForMonth = `${expDate.getFullYear()}-10`;
              } else if (textToAnalyze.includes('सितंबर') || textToAnalyze.includes('september') || textToAnalyze.includes('sep')) {
                targetForMonth = `${expDate.getFullYear()}-09`;
              } else if (textToAnalyze.includes('नवंबर') || textToAnalyze.includes('november') || textToAnalyze.includes('nov')) {
                targetForMonth = `${expDate.getFullYear()}-11`;
              } else if (textToAnalyze.includes('दिसंबर') || textToAnalyze.includes('december') || textToAnalyze.includes('dec')) {
                targetForMonth = `${expDate.getFullYear()}-12`;
              } else if (expDate.getDate() <= 10 && (/सैलरी|salary|वेतन|settlement/i.test(textToAnalyze))) {
                const prevMonthDate = new Date(expDate.getFullYear(), expDate.getMonth() - 1, 1);
                targetForMonth = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;
              } else {
                targetForMonth = `${expDate.getFullYear()}-${String(expDate.getMonth() + 1).padStart(2, '0')}`;
              }
            }

            const newStTx = await StaffTransaction.create({
              staffId: staffDoc._id,
              companyId: staffDoc.companyId || req.companyId,
              type: txType,
              salarySettlement: isSettlement,
              forMonth: targetForMonth,
              date: expDate,
              debit: debitAmt,
              amount: amountNum,
              credit: 0,
              paymentMode: finalExpense.paymentMethod || 'cash',
              notes: (finalExpense.description || finalExpense.title || `${isBonus ? 'स्टाफ बोनस / इनाम' : 'दुकान खर्च से दर्ज स्टाफ भुगतान'}: ${staffDoc.name}`).trim(),
              expenseId: (finalExpense._id && /^[0-9a-fA-F]{24}$/.test(String(finalExpense._id))) ? finalExpense._id : undefined
            });
            if (expense) {
              expense.staffTransactionId = newStTx._id;
              await expense.save();
            }
            syncStaffTxToSupabase(newStTx).catch(() => {});
          }

          // Balance adjustment (Bonuses never affect staff balance)
          const oldDeductedAmt = oldWasBonus ? 0 : oldAmount;
          const newDeductedAmt = isBonus ? 0 : amountNum;
          if (oldStaffId === String(staffDoc._id)) {
            const delta = oldDeductedAmt - newDeductedAmt;
            if (delta !== 0) {
              staffDoc.balance = (Number(staffDoc.balance) || 0) + delta;
              staffDoc.updatedAt = new Date();
              await staffDoc.save();
              syncStaffToSupabase(staffDoc).catch(() => {});
            }
          } else {
            if (newDeductedAmt > 0) {
              staffDoc.balance = (Number(staffDoc.balance) || 0) - newDeductedAmt;
              staffDoc.updatedAt = new Date();
              await staffDoc.save();
              syncStaffToSupabase(staffDoc).catch(() => {});
            }
            if (oldStaffId && oldDeductedAmt > 0) {
              const oldStaff = await Staff.findOne({ _id: oldStaffId, companyId: req.companyId });
              if (oldStaff) {
                oldStaff.balance = (Number(oldStaff.balance) || 0) + oldDeductedAmt;
                oldStaff.updatedAt = new Date();
                await oldStaff.save();
                syncStaffToSupabase(oldStaff).catch(() => {});
              }
            }
          }
        }
      } catch (staffTxErr) {
        console.warn("Auto-sync staff transaction on update warning:", staffTxErr.message);
      }
    }

    res.json({ success: true, expense: finalExpense });
  } catch (error) {
    console.error("[updateExpense] Error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

export const listExpenses = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const page = parseInt(req.query.page) || 1;
    const isAllLimit = String(req.query.limit || '').toLowerCase() === 'all';
    const limit = isAllLimit ? 50000 : ((parseInt(req.query.limit) >= 500) ? parseInt(req.query.limit) : (parseInt(req.query.limit) || 200));
    const skip = (page - 1) * limit;

    const coIdStr = String(req.companyId || "");
    const validMongoCoIds = [];
    if (mongoose.Types.ObjectId.isValid(coIdStr)) {
      validMongoCoIds.push(new mongoose.Types.ObjectId(coIdStr));
    } else {
      try {
        const allCompanies = await Company.find({}, { _id: 1 }).lean();
        for (const c of allCompanies) {
          if (mongoIdToUuid(c._id) === coIdStr) {
            validMongoCoIds.push(c._id);
            break;
          }
        }
      } catch (cErr) {
        console.warn("[Expenses Controller] Company UUID to Mongo error:", cErr.message);
      }
    }

    const filter = { isDeleted: { $ne: true } };
    if (validMongoCoIds.length > 0) {
      filter.companyId = { $in: validMongoCoIds };
    } else if (mongoose.Types.ObjectId.isValid(req.companyId)) {
      filter.companyId = req.companyId;
    }

    // Support filter by expenseType (e.g. 'drawings' for Ghar Kharch, 'operating' for Business)
    if (req.query.expenseType && req.query.expenseType !== 'all') {
      filter.expenseType = req.query.expenseType;
    }

    // Support filter by familyMember
    if (req.query.familyMember && req.query.familyMember !== 'all') {
      filter.familyMember = req.query.familyMember;
    }

    if (req.query.category && req.query.category !== 'all') {
      filter.category = req.query.category;
    }

    if (req.query.startDate && req.query.endDate) {
      const parseIST = (dateStr) => (/^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? new Date(`${dateStr}T00:00:00+05:30`) : new Date(dateStr));
      const ISTDayEnd = (dateStr) => new Date(parseIST(dateStr).getTime() + 24 * 60 * 60 * 1000 - 1);
      const s = parseIST(req.query.startDate);
      const e = ISTDayEnd(req.query.endDate);
      filter.$or = [{ date: { $gte: s, $lte: e } }, { date: null, createdAt: { $gte: s, $lte: e } }];
    }

    // 1. Authoritative Primary Read: MongoDB (contains full schema fields like expenseType, familyMember)
    try {
      const [expenses, totalExpenses] = await Promise.all([
        Expense.find(filter).sort({ date: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
        Expense.countDocuments(filter)
      ]);

      if (expenses && expenses.length > 0) {
        return res.json({ 
          success: true, 
          expenses,
          pagination: { total: totalExpenses, page, limit, totalPages: Math.ceil(totalExpenses / limit) || 1 },
          source: "mongo"
        });
      }
    } catch (mErr) {
      console.warn("[Expenses Controller] Mongo read error, falling back to Supabase:", mErr.message);
    }

    // 2. High-Availability Fallback: Supabase Read
    try {
      const sbExpenses = await getExpensesFromSupabase({
        companyId: req.companyId,
        category: req.query.category && req.query.category !== 'all' ? req.query.category : undefined,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        limit: isAllLimit ? "all" : (parseInt(req.query.limit) || 500)
      });

      if (sbExpenses && sbExpenses.length > 0) {
        let filtered = sbExpenses;
        if (req.query.expenseType && req.query.expenseType !== 'all') {
          filtered = filtered.filter(e => e.expenseType === req.query.expenseType);
        }
        if (req.query.familyMember && req.query.familyMember !== 'all') {
          filtered = filtered.filter(e => e.familyMember === req.query.familyMember);
        }
        const total = filtered.length;
        const paged = limit === 'all' || limit >= 1000 ? filtered : filtered.slice((page - 1) * limit, page * limit);
        return res.json({
          success: true,
          expenses: paged,
          pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
          source: "supabase"
        });
      }
    } catch (sbErr) {
      console.warn("[Expenses Controller] Supabase read fallback error:", sbErr.message);
    }

    return res.json({ 
      success: true, 
      expenses: [],
      pagination: { total: 0, page: 1, limit, totalPages: 1 }
    });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// Family Member-wise Ghar Kharch & Money In/Out (Paise Lena aur Dena) Summary & Analytics
export const getGharKharchSummary = async (req, res) => {
  try {
    if (!req.companyId) return res.status(400).json({ success: false, message: "Company ID missing" });

    const coIdStr = String(req.companyId || "");
    const validMongoCoIds = [];
    if (mongoose.Types.ObjectId.isValid(coIdStr)) {
      validMongoCoIds.push(new mongoose.Types.ObjectId(coIdStr));
    } else {
      try {
        const allCompanies = await Company.find({}, { _id: 1 }).lean();
        for (const c of allCompanies) {
          if (mongoIdToUuid(c._id) === coIdStr) {
            validMongoCoIds.push(c._id);
            break;
          }
        }
      } catch (cErr) {
        console.warn("[getGharKharchSummary] Company UUID to Mongo error:", cErr.message);
      }
    }

    const gharKharchFilter = {
      expenseType: { $ne: 'operating' },
      $or: [
        { expenseType: "drawings" },
        { familyMember: { $exists: true, $nin: ["", null] } }
      ],
      isDeleted: { $ne: true }
    };
    if (validMongoCoIds.length > 0) {
      gharKharchFilter.companyId = { $in: validMongoCoIds };
    } else if (mongoose.Types.ObjectId.isValid(req.companyId)) {
      gharKharchFilter.companyId = req.companyId;
    }

    const allGharKharch = await Expense.find(gharKharchFilter).sort({ date: -1, createdAt: -1 });

    const memberBreakdown = {};
    let totalGiven = 0;
    let totalReceived = 0;

    allGharKharch.forEach(exp => {
      const member = exp.familyMember?.trim() || "अन्य (Family)";
      const amt = Number(exp.amount) || 0;
      const flow = exp.transactionFlow === 'received' ? 'received' : 'given';

      if (!memberBreakdown[member]) {
        memberBreakdown[member] = {
          member,
          totalGiven: 0,
          totalReceived: 0,
          netBalance: 0,
          transactionsCount: 0
        };
      }

      if (flow === 'received') {
        totalReceived += amt;
        memberBreakdown[member].totalReceived += amt;
      } else {
        totalGiven += amt;
        memberBreakdown[member].totalGiven += amt;
      }
      memberBreakdown[member].transactionsCount += 1;
      // Net balance: positive means net given (खर्च/दिया), negative means net taken (लिया/उधार)
      memberBreakdown[member].netBalance = memberBreakdown[member].totalGiven - memberBreakdown[member].totalReceived;
    });

    const memberList = Object.values(memberBreakdown).map(m => ({
      ...m,
      percentage: (totalGiven + totalReceived) > 0 ? +(((m.totalGiven + m.totalReceived) / (totalGiven + totalReceived)) * 100).toFixed(1) : 0
    })).sort((a, b) => (b.totalGiven + b.totalReceived) - (a.totalGiven + a.totalReceived));

    res.json({
      success: true,
      totalGharKharch: totalGiven,
      totalGiven,
      totalReceived,
      netBalance: totalGiven - totalReceived,
      count: allGharKharch.length,
      members: memberList,
      recentExpenses: allGharKharch.slice(0, 500)
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const deleteExpense = async (req, res) => {
  try {
    const id = String(req.params.id || "").trim();
    const resolvedCoId = await resolveMongoCompanyId(req.companyId);
    const validCoIds = [];
    if (resolvedCoId && mongoose.Types.ObjectId.isValid(String(resolvedCoId))) {
      validCoIds.push(new mongoose.Types.ObjectId(String(resolvedCoId)));
    }
    if (req.companyId && mongoose.Types.ObjectId.isValid(String(req.companyId))) {
      const reqOid = new mongoose.Types.ObjectId(String(req.companyId));
      if (!validCoIds.some(v => String(v) === String(reqOid))) {
        validCoIds.push(reqOid);
      }
    }
    const coFilter = validCoIds.length > 0
      ? { companyId: { $in: validCoIds } }
      : { companyId: resolvedCoId || req.companyId };
    const coUuid = mongoIdToUuid(resolvedCoId || req.companyId);

    let oldExpense = null;

    if (id && (id.startsWith('exp_') || id.startsWith('temp_') || id.startsWith('mock_'))) {
      // Offline temp ID: soft-delete any MongoDB & Supabase docs already synced with this offlineLocalId
      const syncedDocs = await Expense.find({ ...coFilter, offlineLocalId: id });
      for (const doc of syncedDocs) {
        if (!oldExpense && !doc.isDeleted) oldExpense = doc;
        await Expense.updateOne({ _id: doc._id }, { $set: { isDeleted: true } });
        await awaitDualWrite(syncExpenseToSupabase({ ...(doc.toObject ? doc.toObject() : doc), isDeleted: true }), "deleteExpenseByOfflineId");
      }
      if (syncedDocs.length === 0) {
        return res.json({ success: true, message: "Offline expense deleted locally", offline: true });
      }
    } else if (id && id.match(/^[0-9a-fA-F]{24}$/)) {
      const foundDoc = await Expense.findOne({ _id: id, ...coFilter });
      if (foundDoc) {
        const wasAlreadyDeleted = Boolean(foundDoc.isDeleted);
        if (!wasAlreadyDeleted) oldExpense = foundDoc;
        await Expense.updateOne({ _id: foundDoc._id }, { $set: { isDeleted: true } });
        await awaitDualWrite(syncExpenseToSupabase({ ...(foundDoc.toObject ? foundDoc.toObject() : foundDoc), isDeleted: true }), "deleteExpense");
        // Also soft-delete any duplicate MongoDB doc sharing the exact same offlineLocalId
        if (foundDoc.offlineLocalId) {
          const twinDocs = await Expense.find({ ...coFilter, offlineLocalId: foundDoc.offlineLocalId, _id: { $ne: foundDoc._id } });
          for (const twin of twinDocs) {
            await Expense.updateOne({ _id: twin._id }, { $set: { isDeleted: true } });
            await awaitDualWrite(syncExpenseToSupabase({ ...(twin.toObject ? twin.toObject() : twin), isDeleted: true }), "deleteExpenseTwin");
          }
        }
        if (wasAlreadyDeleted) {
          return res.json({ success: true, message: "Expense already deleted" });
        }
      } else if (supabase) {
        // Ensure Supabase row is soft-deleted even if MongoDB doc wasn't matched
        try {
          await supabase.from("expenses").update({ is_deleted: true, updated_at: new Date().toISOString() }).eq("id", mongoIdToUuid(id)).eq("company_id", coUuid);
        } catch (sbDelErr) {
          console.warn("[Supabase Delete] fallback note:", sbDelErr?.message || sbDelErr);
        }
        return res.json({ success: true, message: "Expense deleted from cloud backup" });
      }
    } else if (id && id.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)) {
      // Supabase UUID passed from frontend
      try {
        if (supabase) {
          await supabase
            .from("expenses")
            .update({ is_deleted: true, updated_at: new Date().toISOString() })
            .eq("id", id)
            .eq("company_id", coUuid);
        }
      } catch (sbDelErr) {
        console.warn("[Supabase Delete] note:", sbDelErr.message);
      }
      const candidates = await Expense.find({ ...coFilter }).lean();
      const matchedDoc = candidates.find((c) => mongoIdToUuid(c._id) === id);
      if (matchedDoc) {
        if (!matchedDoc.isDeleted) oldExpense = matchedDoc;
        await Expense.updateOne({ _id: matchedDoc._id }, { $set: { isDeleted: true } });
        await awaitDualWrite(syncExpenseToSupabase({ ...matchedDoc, isDeleted: true }), "deleteExpenseUuid");
      } else {
        return res.json({ success: true, message: "Expense deleted successfully!" });
      }
    } else {
      return res.status(400).json({ success: false, error: "Invalid expense ID format" });
    }

    if (!oldExpense && !id.match(/^[0-9a-f]{8}-[0-9a-f]{4}/i) && !id.startsWith('exp_') && !id.startsWith('temp_')) {
      return res.status(404).json({ success: false, error: "Expense not found" });
    }
    const expense = oldExpense || { _id: id, isDeleted: true };
     
     if (oldExpense) {
       // Revert linked Staff Transaction if this expense was for a staff advance
        if (oldExpense.staffId && Number(oldExpense.amount) > 0) {
          try {
            let stTx = null;
            if (oldExpense.staffTransactionId) {
              stTx = await StaffTransaction.findOneAndUpdate(
                { _id: oldExpense.staffTransactionId, companyId: req.companyId },
                { isDeleted: true },
                { new: true }
              );
            } else {
              stTx = await StaffTransaction.findOneAndUpdate(
                { expenseId: oldExpense._id, companyId: req.companyId },
                { isDeleted: true },
                { new: true }
              );
              if (!stTx) {
                stTx = await StaffTransaction.findOneAndUpdate(
                  { staffId: oldExpense.staffId, companyId: req.companyId, debit: Number(oldExpense.amount), isDeleted: { $ne: true } },
                  { isDeleted: true },
                  { new: true }
                );
              }
            }

            if (stTx) {
              syncStaffTxToSupabase(stTx).catch(() => {});
            }

            // Revert staff balance ONLY if transaction was not a bonus (bonuses never deducted staff balance)
            if (stTx?.type !== 'bonus') {
              const staffDoc = await Staff.findOne({ _id: oldExpense.staffId, companyId: req.companyId });
              if (staffDoc) {
                staffDoc.balance = (Number(staffDoc.balance) || 0) + Number(oldExpense.amount);
                staffDoc.updatedAt = new Date();
                await staffDoc.save();
                syncStaffToSupabase(staffDoc).catch(() => {});
              }
            }
          } catch (stErr) {
            console.warn("Error reverting staff transaction on expense deletion:", stErr.message);
          }
        }
        await logActivity(req, `Deleted Expense (ID: ${id}) | Title: ${oldExpense?.title || 'Unknown'}, Amount: ₹${oldExpense?.amount || 0}`);

       // Revert Bank deduction if this expense was deducted from a bank account
       if (oldExpense.bankAccountId && Number(oldExpense.amount) > 0) {
         try {
           const bank = await BankAccount.findOne({ _id: oldExpense.bankAccountId, companyId: req.companyId });
           if (bank) {
             const revAmt = Number(oldExpense.amount);
             if (bank.accountType === "CC_OVERDRAFT") {
               bank.currentOutstanding = Math.max(0, (Number(bank.currentOutstanding) || 0) - revAmt);
             } else {
               bank.currentBalance = (Number(bank.currentBalance) || 0) + revAmt;
             }
             bank.transactions.push({
               date: new Date(),
               type: "deposit",
               amount: revAmt,
               note: `खर्च हटाया गया (रिफंड): ${oldExpense.title || 'खर्च'}`,
               referenceNo: `REV-EXP-${oldExpense._id}`
             });
             await bank.save();
           }
         } catch (revertErr) {
           console.warn("Error reverting bank balance on expense deletion:", revertErr.message);
         }
       }
     }
     
     res.json({ success: true, message: "Expense deleted successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
