import mongoose from "mongoose";

// One row per WhatsApp intel message sent to a farmer. The unique index is the
// one-per-day guard: insert first, send second, so a retried job cannot double-send.
const alertLogSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  day: { type: String, required: true }, // "YYYY-MM-DD" in EAT (UTC+3)
  kind: { type: String, enum: ["alert", "weekly"], required: true },
  sentAt: { type: Date, default: Date.now },
  lines: { type: [String], default: [] },
  // One stable key per alert line sent (see intel/rules.js). An alert whose key
  // was sent to this user in the last 30 days is not sent again.
  keys: { type: [String], default: [] },
});

alertLogSchema.index({ user: 1, day: 1, kind: 1 }, { unique: true });
alertLogSchema.index({ day: 1 });

export default mongoose.model("AlertLog", alertLogSchema);
