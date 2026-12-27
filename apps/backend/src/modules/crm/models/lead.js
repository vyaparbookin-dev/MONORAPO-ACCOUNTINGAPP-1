import mongoose from 'mongoose';

const leadCallLogSchema = new mongoose.Schema({
  calledAt: { type: Date, default: Date.now },
  calledBy: { type: String, default: 'DealCloseAI' },
  callType: { type: String, enum: ['MANUAL', 'AI_VOICE'], default: 'AI_VOICE' },
  summary: { type: String, default: '' },
  customerResponse: { type: String, default: '' },
  nextFollowUpDate: { type: Date }
}, { _id: false });

const leadSchema = new mongoose.Schema({
  companyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Company',
    required: true,
    index: true,
  },
  partyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Party',
    default: null,
  },
  name: {
    type: String,
    required: [true, 'Lead name is required'],
    trim: true,
  },
  mobileNumber: {
    type: String,
    default: '',
    trim: true,
  },
  email: {
    type: String,
    default: '',
    trim: true,
  },
  city: {
    type: String,
    default: '',
    trim: true,
  },
  demandDetails: {
    type: String,
    default: '',
    trim: true,
  },
  imageUrls: {
    type: [String],
    default: [],
  },
  quotationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Quotation',
    default: null,
  },
  quotationNumber: {
    type: String,
    default: '',
    trim: true,
  },
  source: {
    type: String, // e.g., 'Phone Call', 'Walk-in', 'WhatsApp', 'Quotation', 'Website'
    default: 'Phone Call',
    trim: true,
  },
  status: {
    type: String,
    enum: ['new', 'contacted', 'qualified', 'unqualified', 'converted'],
    default: 'new',
  },
  notes: {
    type: String,
    default: '',
  },
  entryDate: {
    type: Date,
    default: Date.now, // कब डिमांड / कॉल जोड़ी गई (Added Date)
  },
  expectedDate: {
    type: Date, // ग्राहक को सामान कब तक चाहिए (Optional Need-by Date)
  },
  followUpDate: {
    type: Date, // कब कॉल करना है (Optional - खाली रहने पर AI Calling कल/शाम स्वतः कॉल लेगा)
  },
  // 🤖 DealCloseAI Calling Agent Sync & Status
  aiCallingEnabled: {
    type: Boolean,
    default: true,
  },
  aiPreferredSlot: {
    type: String,
    enum: ['anytime', 'morning', 'afternoon', 'evening'],
    default: 'evening',
  },
  aiCallStatus: {
    type: String,
    enum: ['PENDING', 'SCHEDULED', 'CALL_DONE', 'COMPLETED', 'FAILED', 'PAUSED'],
    default: 'PENDING',
  },
  aiCallSummary: {
    type: String,
    default: '',
  },
  lastCalledAt: {
    type: Date,
  },
  callLogs: {
    type: [leadCallLogSchema],
    default: [],
  },
  assignedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  isDeleted: {
    type: Boolean,
    default: false,
  },
}, { timestamps: true, strict: false });

leadSchema.index({ companyId: 1, entryDate: -1 });
leadSchema.index({ companyId: 1, mobileNumber: 1 });

export default mongoose.models.Lead || mongoose.model('Lead', leadSchema);