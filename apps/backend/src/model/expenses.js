import mongoose from "mongoose";

const expenseSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
  title: { type: String, required: true },
  description: String,
  amount: { type: Number, required: true },
  date: { type: Date, default: Date.now },
  category: { type: String, default: "Other" },
  
  // Classification: Operating, Owner Drawings, Personal FD/RD, Dealership Security Deposit, Bank Interest
  familyMember: { type: String, default: '' },
  transactionFlow: { type: String, enum: ['given', 'received'], default: 'given' }, // 'given' = Paisa Diya (Kharch/Drawings), 'received' = Paisa Liya (Borrowing/Inflow)
  notes: { type: String, default: '' }, // e.g. 'Self', 'Papa', 'Mummy', 'Bhai', 'Wife', 'Son', etc.
  expenseType: { 
    type: String, 
    enum: ['operating', 'drawings', 'personal_investment', 'security_deposit', 'bank_interest_paid', 'bank_interest_received'], 
    default: 'operating' 
  },
  
  paymentMethod: {
    type: String,
    lowercase: true,
    trim: true,
    set: (v) => {
      const s = String(v || "cash").trim().toLowerCase();
      if (s.includes("upi")) return "upi";
      if (s.includes("bank")) return "bank";
      if (s.includes("cheq") || s === "chq") return "cheque";
      return "cash";
    },
    enum: ['cash', 'upi', 'bank', 'cheque'],
    default: 'cash'
  },
  bankAccountId: { type: mongoose.Schema.Types.ObjectId, ref: "BankAccount" },
  staffId: { type: mongoose.Schema.Types.ObjectId, ref: "Staff" },
  staffTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: "StaffTransaction" },

  // Dealership & Security Deposit Details
  depositDetails: {
    dealershipCompany: String, // e.g. "Berger Paints", "Kamdhenu", "Astral Pipes"
    depositType: { type: String, default: 'dealership_security' }, // 'dealership_security', 'distributor_advance', 'rent_security', 'cylinder_security'
    hasInterest: { type: Boolean, default: false },
    interestRate: { type: Number, default: 0 }, // e.g. 6.5% p.a.
    interestCycle: { type: String, default: 'yearly' }, // 'monthly', 'quarterly', 'yearly'
    refundDate: Date,
    terms: String
  },

  isAutoRdExpense: { type: Boolean, default: false },
  savingsId: { type: String, default: '' },
  forMonth: { type: String, default: '' },
  offlineLocalId: { type: String, default: '', index: true },

  isDeleted: { type: Boolean, default: false },
  synced: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'approved' }
}, { timestamps: true });

export default mongoose.model("Expense", expenseSchema);