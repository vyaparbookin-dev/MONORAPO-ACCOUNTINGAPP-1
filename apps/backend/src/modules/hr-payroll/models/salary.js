import mongoose from "mongoose";

const salarySchema = new mongoose.Schema({
  employeeName: { type: String, required: true },
  amount: Number,
  date: { type: Date, default: Date.now },
  synced: { type: Boolean, default: false },
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company" },
  staffId: { type: mongoose.Schema.Types.ObjectId, ref: "Staff" },
  expenseId: { type: mongoose.Schema.Types.ObjectId, ref: "Expense" },
  isDeleted: { type: Boolean, default: false }
}, { timestamps: true });

export default mongoose.models.Salary || mongoose.model("Salary", salarySchema);