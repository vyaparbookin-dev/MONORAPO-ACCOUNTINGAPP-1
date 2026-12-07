import mongoose from "mongoose";
import Salary from "../models/salary.js";
import Staff from "../models/staff.js";
import Expense from "../../../model/expenses.js";
import { syncExpenseToSupabase, mongoIdToUuid, awaitDualWrite } from "../../../services/supabaseSyncService.js";
import { logActivity } from "../../../utils/logger.js";

const normalizeSalaryPayload = (body = {}) => {
  let d = body.date ? new Date(body.date) : new Date();
  if (typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim())) {
    d = new Date(`${body.date.trim()}T12:00:00+05:30`);
  }
  return {
    employeeName: body.employeeName || body.employee || "",
    amount: Number(body.amount || 0),
    date: isNaN(d.getTime()) ? new Date() : d,
  };
};

export const addSalary = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }
    const salaryData = { ...normalizeSalaryPayload(req.body), companyId: req.companyId };
    if (req.body.staffId) {
      const rawStaffId = String(req.body.staffId).trim();
      if (mongoose.Types.ObjectId.isValid(rawStaffId)) {
        salaryData.staffId = rawStaffId;
      } else {
        const companyStaff = await Staff.find({ companyId: req.companyId }).select("_id").lean();
        const uuidMatch = companyStaff.find(s => mongoIdToUuid(s._id) === rawStaffId);
        if (uuidMatch) salaryData.staffId = uuidMatch._id;
      }
    }
    const salary = new Salary(salaryData);
    await salary.save();

    // Always create a linked Shop Expense (operating / Salary) whenever staff salary is paid
    let linkedExpense = null;
    if (salary.amount > 0) {
      try {
        linkedExpense = await Expense.create({
          companyId: req.companyId,
          title: `स्टाफ वेतन (Salary) - ${salary.employeeName || "Staff"}`,
          amount: salary.amount,
          category: "Salary",
          expenseType: "operating",
          familyMember: "",
          date: salary.date,
          paymentMethod: String(req.body.paymentMethod || req.body.paymentMode || "cash").toLowerCase(),
          description: `स्टाफ सैलरी भुगतान: ${salary.employeeName || "Staff"} (₹${salary.amount})`,
          ...(salary.staffId ? { staffId: salary.staffId } : {}),
        });
        salary.expenseId = linkedExpense._id;
        await salary.save();
        await awaitDualWrite(syncExpenseToSupabase(linkedExpense), "addSalaryExpense");
      } catch (expErr) {
        console.warn("Auto shop expense creation warning in addSalary:", expErr.message);
      }
    }

    await logActivity(req, `Added Salary record for amount ₹${salary.amount || 0}`);

    res.status(201).json({ success: true, salary, linkedExpense });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getSalaryById = async (req, res) => {
  try {
    const salary = await Salary.findOne({ _id: req.params.id, companyId: req.companyId, isDeleted: false });
    if (!salary) return res.status(404).json({ success: false, error: "Salary record not found" });
    res.json({ success: true, salary });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateSalary = async (req, res) => {
  try {
    const norm = normalizeSalaryPayload(req.body);
    const salary = await Salary.findOneAndUpdate(
      { _id: req.params.id, companyId: req.companyId, isDeleted: false },
      { $set: { ...norm, companyId: req.companyId } },
      { new: true }
    );
    if (!salary) return res.status(404).json({ success: false, error: "Salary record not found" });

    if (salary.expenseId) {
      try {
        const upExp = await Expense.findByIdAndUpdate(
          salary.expenseId,
          {
            title: `स्टाफ वेतन (Salary) - ${salary.employeeName || "Staff"}`,
            amount: salary.amount,
            date: salary.date,
            expenseType: "operating",
            familyMember: "",
          },
          { new: true }
        );
        if (upExp) await awaitDualWrite(syncExpenseToSupabase(upExp), "updateSalaryExpense");
      } catch (e) {}
    }

    res.json({ success: true, salary });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const listSalaries = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    // Pagination setup
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;

    const filter = { companyId: req.companyId, isDeleted: false };

    // Fetch data and count in parallel for speed
    const [salaries, totalSalaries] = await Promise.all([
      Salary.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Salary.countDocuments(filter)
    ]);

    res.json({
      success: true,
      salaries,
      pagination: { total: totalSalaries, page, limit, totalPages: Math.ceil(totalSalaries / limit) }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Soft delete a salary record
export const deleteSalary = async (req, res) => {
  try {
    const salary = await Salary.findOneAndUpdate(
      { _id: req.params.id, companyId: req.companyId },
      { isDeleted: true },
      { new: true }
    );

    if (!salary) return res.status(404).json({ success: false, error: "Salary record not found" });

    if (salary.expenseId) {
      try {
        const delExp = await Expense.findByIdAndUpdate(salary.expenseId, { isDeleted: true }, { new: true });
        if (delExp) await awaitDualWrite(syncExpenseToSupabase(delExp), "deleteSalaryExpense");
      } catch (e) {}
    }

    await logActivity(req, `Deleted Salary record (ID: ${req.params.id})`);

    res.json({ success: true, message: "Salary record deleted successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};