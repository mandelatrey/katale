import mongoose from "mongoose";

// How many AI answers and voice notes a user has had on one day
// (Africa/Kampala date), so the webhook can enforce WHATSAPP_AI_DAILY_LIMIT
// and WHATSAPP_VOICE_DAILY_LIMIT. Old days expire on their own.
const whatsappUsageSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  day: { type: String, required: true }, // "2026-12-11"
  aiMessages: { type: Number, default: 0 },
  voiceNotes: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now, expires: 3 * 24 * 60 * 60 },
});

whatsappUsageSchema.index({ userId: 1, day: 1 }, { unique: true });

export default mongoose.model("WhatsappUsage", whatsappUsageSchema);
