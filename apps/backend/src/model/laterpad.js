import mongoose from "mongoose";

const laterpadSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.Mixed, required: false },
  title: { type: String, default: "Untitled" },
  content: { type: String, default: "" },
  amount: Number,
  date: { type: Date, default: Date.now },
  synced: { type: Boolean, default: false },
});

export default mongoose.model("Laterpad", laterpadSchema);
