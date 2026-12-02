import mongoose from "mongoose";

const billSchema = new mongoose.Schema({
  billNumber: { type: String, required: true },
  bookNo: { type: String, default: "" }, // Physical Bill Book Number (e.g. "87")
  pageNo: { type: String, default: "" }, // Physical Bill Book Page Number (e.g. "25")
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
  partyId: { type: mongoose.Schema.Types.ObjectId, ref: "Party" }, // Optional for POS walk-in customers
  salesmanId: { type: mongoose.Schema.Types.ObjectId, ref: "Staff" }, // Track salesman for incentives (Clothes/Retail/Restaurant)
  customerName: { type: String, required: true },
  customerMobile: { type: String },
  customerAddress: String,
  customerGst: String,
  siteName: String, // Hardware/Builder - Tracking multiple sites for same customer
  projectName: String, // Builder/Developer project grouping
  billImageUrl: { type: String }, // Field to store the URL of the bill image
  billImageUrls: [{ type: String }], // Multiple bill photos (2-5 slips)
  date: { type: Date, default: Date.now },
  dueDate: Date,
  // 🍽️ RESTAURANT & MULTI-VERTICAL ORDER TYPE
  orderType: { 
    type: String, 
    enum: ["dine_in", "takeaway", "delivery", "retail", "service", "banquet", "gamezone", "fast_pos"], 
    default: "dine_in" 
  },
  tableNo: { type: String, default: "" },
  tableNotes: { type: String, default: "" }, // Special table instructions (e.g. VIP guest, Birthday, High chair)
  waiter: { type: String, default: "" },
  kotNumber: { type: String, default: "" },
  pax: { type: Number, default: 2 },
  review: {
    foodRating: { type: Number, min: 1, max: 5 },
    staffRating: { type: Number, min: 1, max: 5 },
    ambienceRating: { type: Number, min: 1, max: 5 },
    comment: { type: String, default: "" },
    reviewedStaffName: { type: String, default: "" }
  },
  items: [
    {
      productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
      name: String,
      quantity: { type: Number, default: 1 },
      rate: { type: Number, default: 0 },
      unit: { type: String, default: "pcs" },
      hsnCode: { type: String, default: "" },
      taxable: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
      station: { type: String, default: "MAIN_KITCHEN" },
      cookingInstructions: { type: String, default: "" }, // Special food notes (e.g. Jain / No onion-garlic, Extra spicy, Crispy naan)
      // Jewellery Specific Fields in Bill
      weight: { type: Number },
      purity: { type: String },
      makingCharges: { type: Number, default: 0 },
    },
  ],
  total: { type: Number, default: 0 },
  tax: { type: Number, default: 0 },
  discountPercent: { type: Number, default: 0 },
  discountAmount: { type: Number, default: 0 },
  freightCharges: { type: Number, default: 0 }, // Hardware: Transport/Delivery charges
  laborCharges: { type: Number, default: 0 }, // Builder: Mazdoori / Installation charges
  finalAmount: { type: Number, default: 0 },
  receivedAmount: { type: Number, default: 0 },
  balanceAmount: { type: Number, default: 0 },
  splitPayments: {
    cash: { type: Number, default: 0 },
    upi: { type: Number, default: 0 },
    udhar: { type: Number, default: 0 }
  },
  paymentMethod: { type: String, default: "cash" },
  paymentMode: { type: String, default: "CASH" },
  paymentStatus: { type: String, default: "paid" },
  notes: String,
  status: { 
    type: String, 
    default: "paid" 
  },
  editHistory: [{
    editedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    editedByName: String,
    editedAt: { type: Date, default: Date.now },
    previousTotal: Number,
    newTotal: Number,
    changesSummary: String
  }],
  isDeleted: { type: Boolean, default: false },
  synced: { type: Boolean, default: false },

  // 🛡️ LEGAL UDHAR PROTECTION & OTP HANDOVER (IT Act 2000 Section 10A)
  isUdharProtected: { type: Boolean, default: false },
  otpCode: { type: String, default: "" },
  otpExpiresAt: { type: Date },
  approvalToken: { type: String, index: true },
  approvalMethod: { type: String, default: "NONE" },
  customerApprovedAt: { type: Date },
  customerIpAddress: { type: String, default: "" },
  customerUserAgent: { type: String, default: "" },
  handoverPhotoUrl: { type: String, default: "" },
  handoverGeoLocation: {
    latitude: { type: Number },
    longitude: { type: Number },
    accuracy: { type: Number },
    capturedAt: { type: Date }
  },
  isOtpVerified: { type: Boolean, default: false },
  otpVerifiedAt: { type: Date },
  legalAgreementText: { type: String, default: "" },
  lateInterestPercent: { type: Number, default: 2 }, // Monthly interest percentage (e.g. 2% per month)
  handoverStatus: { 
    type: String, 
    enum: ["PENDING_OTP", "VERIFIED_HANDED_OVER", "BYPASSED", "CASH_PAID", "NOT_REQUIRED"], 
    default: "CASH_PAID" 
  },
  whatsappDeliveryStatus: { type: String, default: "" },

  // 💳 Credit Line Snapshot at Bill Creation
  isCreditLineBill: { type: Boolean, default: false },
  creditLineSnapshot: {
    previousBalance: { type: Number, default: 0 },
    billAmount: { type: Number, default: 0 },
    newTotalBalance: { type: Number, default: 0 },
    sanctionedLimit: { type: Number, default: 0 },
    remainingLimit: { type: Number, default: 0 }
  },
  isOwnerBypassed: { type: Boolean, default: false },

  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

// Ensure billNumber is unique per company for non-deleted bills
billSchema.index({ companyId: 1, billNumber: 1 }, { unique: true, partialFilterExpression: { isDeleted: false } });

export default mongoose.model("Bill", billSchema);