import mongoose from "mongoose";

const companySchema = new mongoose.Schema({
  name: { type: String, required: true }, // Brand / Trade Display Name (e.g. "Bee Verse")
  legalName: { type: String, default: "" }, // Registered Legal / GST Firm Name (e.g. "Shri Ganesh Ventures")
  tradeName: { type: String, default: "" },
  email: String,
  phone: String,
  alternatePhone: { type: String, default: "" }, // 2nd Mobile Number
  alternatePhone2: { type: String, default: "" }, // 3rd Mobile Number / Landline
  gstNumber: String,
  gstType: { 
    type: String, 
    enum: ['regular', 'composition', 'unregistered', 'REGULAR', 'COMPOSITION', 'UNREGISTERED'], 
    default: 'regular',
    set: (v) => v ? v.toLowerCase() : v 
  },
  enableGst: { type: Boolean, default: true }, // Added to store GST ON/OFF state
  address: String,
  upiId: String, // Merchant UPI ID for QR Code Payments
  businessType: [{ type: String }],
  industryType: String,
  modulesEnabled: [{ type: String }],
  ownershipType: { type: String, enum: ['Proprietorship', 'Partnership', 'Private Limited', 'LLC / LLP', 'HUF', 'Other'], default: 'Proprietorship' },
  website: String,
  businessDescription: String,
  panNumber: String,
  bankName: String,
  accountName: String,
  accountNumber: String,
  ifscCode: String,
  caName: String,
  caPhone: String,
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  synced: { type: Boolean, default: false },

  // 🌐 Social Media & Google Business Hub
  googleReviewUrl: { type: String, default: "" }, // Google My Business / Google Maps review link
  instagramUrl: { type: String, default: "" },
  facebookUrl: { type: String, default: "" },
  youtubeUrl: { type: String, default: "" },
  whatsappBusinessNumber: { type: String, default: "" },
  callingContactNumber: { type: String, default: "" }, // Calling / Helpline contact number if different from WhatsApp
  officeContacts: [{
    role: { type: String, trim: true, default: "" },
    phone: { type: String, trim: true, default: "" },
    isWhatsApp: { type: Boolean, default: true }
  }],
  hidePrimaryPhoneOnDocs: { type: Boolean, default: false },
  mapLocationUrl: { type: String, default: "" }, // Shop GPS / Google Maps Location link
  reviewRewardCouponCode: { type: String, default: "STAR5" }, // Coupon gifted for 4 & 5-star review
  reviewRewardCouponDiscount: { type: Number, default: 10 }, // 10% or Rs 100

  // Invoice Customization
  invoiceThemeColor: { type: String, default: '#007bff' }, // Default blue color
  invoiceTemplateType: { type: String, enum: ['classic', 'modern', 'minimal'], default: 'classic' },
  logo: String, // Base64 string for the logo

  // App Preferences (can be company-specific)
  theme: { type: String, enum: ['light', 'dark'], default: 'light' },
  notifications: {
    email: { type: Boolean, default: true },
    sms: { type: Boolean, default: false },
  },

  // Licensing and Subscription
  plan: { type: String, enum: ['free', 'premium'], default: 'free' },
  freeBillCount: { type: Number, default: 0 }, // Number of bills created by free users
  maxFreeBills: { type: Number, default: 50 }, // Max bills allowed for free plan
  freeAiScanCount: { type: Number, default: 0 }, // Free AI Bill Scans used
  maxFreeAiScans: { type: Number, default: 25 }, // Free limit of 25 AI scans
  subscriptionExpiresAt: { type: Date }, // Date when premium subscription expires

  // Udhar / Credit Settings
  udharOtpThreshold: { type: Number, default: 500 }, // Under this amount, Udhar OTP is not mandatory / auto-approved
  stampSystemEnabled: { type: Boolean, default: false }, // Opt-in toggle for Stamp Card Loyalty on billing & QR

  // New Settings object for extensibility
  settings: {
    whatsapp: {
      enabled: { type: Boolean, default: false },
      accessToken: { type: String }, // Meta Access Token
      phoneNumberId: { type: String }, // Meta Phone Number ID
      wabaId: { type: String }, // Meta WABA ID (Optional for sending)
      template: { type: String, default: 'Hello {customerName}, your invoice {billNumber} for Rs. {amount} is ready. Thank you for your business, {companyName}.' }
    }
  }
});

export default mongoose.model("Company", companySchema)