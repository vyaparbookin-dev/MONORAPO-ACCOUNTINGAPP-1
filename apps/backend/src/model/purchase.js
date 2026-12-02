import mongoose from "mongoose";

const purchaseSchema = new mongoose.Schema({
  purchaseNumber: { type: String, required: true },
  bookNo: { type: String, default: "" }, // Physical Bill Book Number
  pageNo: { type: String, default: "" }, // Physical Bill Book Page Number
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
  partyId: { type: mongoose.Schema.Types.ObjectId, ref: "Party", required: true }, // Supplier
  supplierName: { type: String, required: true },
  billImageUrl: { type: String }, // Agar purchase bill ki photo upload karni ho
  billImageUrls: [{ type: String }], // Multiple purchase bill photos (up to 5 slips)
  date: { type: Date, default: Date.now },
  dueDate: Date,
  items: [
    {
      productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
      name: String,
      quantity: { type: Number, required: true, default: 1 },
      rate: { type: Number, required: true, default: 0 },
      unit: { type: String, default: "pcs" },
      taxable: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
  ],
  totalAmount: { type: Number, default: 0 },
  vendorFreight: { type: Number, default: 0 }, // Bhada 1: Vendor dwara garage/transport tak ka bhada
  localFreight: { type: Number, default: 0 },  // Bhada 2: Garage se dukaan tak ka local tempo/rickshaw bhada
  landedCost: { type: Number, default: 0 },    // Maal ki asal kul lagat (totalAmount + vendorFreight + localFreight)
  tax: { type: Number, default: 0 },
  discountAmount: { type: Number, default: 0 },
  finalAmount: { type: Number, default: 0 }, // Ye total amount payable hoga
  paymentStatus: { type: String, enum: ["unpaid", "paid", "partial"], default: "unpaid" },
  paymentMethod: { type: String, enum: ["cash", "cheque", "online", "credit", "upi", "bank"], default: "credit" },
  bankAccountId: { type: mongoose.Schema.Types.ObjectId, ref: "BankAccount" },
  amountPaid: { type: Number, default: 0 }, // Kitna turant pay kar diya
  itcEligible: { type: Boolean, default: true },
  vertical: { type: String, default: "general" },
  notes: String,
  isDeleted: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

// Ensure purchaseNumber is unique per company for non-deleted purchases
purchaseSchema.index({ companyId: 1, purchaseNumber: 1 }, { unique: true, partialFilterExpression: { isDeleted: false } });

export default mongoose.model("Purchase", purchaseSchema);
