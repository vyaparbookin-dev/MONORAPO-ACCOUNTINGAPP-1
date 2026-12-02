import mongoose from "mongoose";

const savingsSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.Mixed,
      required: false,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: false,
    },
    clientId: {
      type: String,
      trim: true,
      index: true,
      default: "",
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ["FD", "RD", "SIP", "PPF", "LIC", "GOLD", "OTHER"],
      default: "RD",
    },
    savingsType: {
      type: String,
      enum: ["FD", "RD", "SIP", "PPF", "LIC", "GOLD", "OTHER"],
      default: "RD",
    },
    bankOrPlatform: {
      type: String,
      trim: true,
      default: "",
    },
    institutionName: {
      type: String,
      trim: true,
      default: "",
    },
    accountNumber: {
      type: String,
      trim: true,
      default: "",
    },
    principalAmount: {
      type: Number,
      default: 0,
    },
    initialDeposit: {
      type: Number,
      default: 0,
    },
    monthlyInstallment: {
      type: Number,
      default: 0,
    },
    installmentAmount: {
      type: Number,
      default: 0,
    },
    frequency: {
      type: String,
      enum: ["monthly", "quarterly", "yearly", "one_time"],
      default: "monthly",
    },
    tenureYears: {
      type: Number,
      default: 1,
    },
    isOldOngoingAccount: {
      type: Boolean,
      default: false,
    },
    alreadyPaidCount: {
      type: Number,
      default: 0,
    },
    alreadyDepositedAmount: {
      type: Number,
      default: 0,
    },
    totalDeposited: {
      type: Number,
      default: 0,
    },
    currentValue: {
      type: Number,
      default: 0,
    },
    interestRate: {
      type: Number,
      default: 0,
    },
    startDate: {
      type: Date,
      default: Date.now,
    },
    maturityDate: {
      type: Date,
      default: null,
    },
    monthlyDueDay: {
      type: Number,
      min: 1,
      max: 31,
      default: 26,
    },
    dueDayOfMonth: {
      type: Number,
      min: 1,
      max: 31,
      default: 26,
    },
    isAutoDebitEnabled: {
      type: Boolean,
      default: true,
    },
    autoDebitFundSource: {
      type: String,
      default: "shop_cash",
    },
    lastAutoDebitMonth: {
      type: String,
      default: "",
    },
    lastPaidDate: {
      type: String,
      default: "",
    },
    expenseStartDate: {
      type: String,
      default: "",
    },
    autoPaidTillToday: {
      type: Boolean,
      default: true,
    },
    sourceOfFunds: {
      type: String,
      enum: ["shop_cash", "business_salary", "business_capital", "personal_funds", "bank_transfer"],
      default: "business_salary",
    },
    fundSource: {
      type: String,
      enum: ["shop_cash", "business_salary", "business_capital", "personal_funds", "bank_transfer"],
      default: "business_salary",
    },
    savingsCategory: {
      type: String,
      enum: ["personal", "business"],
      default: "personal",
    },
    classification: {
      type: String,
      enum: ["personal", "business"],
      default: "personal",
    },
    familyMember: {
      type: String,
      trim: true,
      default: "Self",
    },
    expenseTarget: {
      type: String,
      trim: true,
      default: "ghar_kharch_self",
    },
    skipExpenseLogging: {
      type: Boolean,
      default: false,
    },
    maturityAmount: {
      type: Number,
      default: 0,
    },
    expectedMaturityAmount: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ["active", "ACTIVE", "matured", "MATURED", "closed", "CLOSED"],
      default: "ACTIVE",
    },
    installments: [
      {
        id: { type: String, default: "" },
        amount: { type: Number, required: true },
        date: { type: String, default: "" },
        monthKey: { type: String, default: "" },
        sourceOfFund: { type: String, default: "shop_cash" },
        notes: { type: String, default: "" },
        isAutoDebited: { type: Boolean, default: false },
        paidAt: { type: String, default: "" },
      },
    ],
    installmentsHistory: [
      {
        date: { type: Date, default: Date.now },
        amount: { type: Number, required: true },
        source: { type: String, default: "business_salary" },
        note: { type: String, default: "" },
        paymentMode: { type: String, default: "bank_transfer" },
      },
    ],
    notes: {
      type: String,
      default: "",
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

export default mongoose.models.Savings || mongoose.model("Savings", savingsSchema);
