import mongoose from "mongoose";

const gameZoneStateSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, unique: true },
    branches: { type: Array, default: [] },
    machines: { type: Array, default: [] },
    selectedCard: { type: Object, default: null },
    cards: { type: Array, default: [] },
    prizes: { type: Array, default: [] },
    wristbandInventory: { type: Object, default: null },
    activePlaySessions: { type: Array, default: [] },
    securityLogs: { type: Array, default: [] },
    totalPostedRevenue: { type: Number, default: 0 },
    lastPostedAt: { type: Date }
  },
  { timestamps: true }
);

export default mongoose.models.GameZoneState || mongoose.model("GameZoneState", gameZoneStateSchema);
