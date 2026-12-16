import mongoose from "mongoose";

// One message in a WhatsApp conversation, kept 14 days so a farmer can pick
// a conversation back up. Every turn of a registered user is written, whoever
// answered it (fixed reply, AI agent or system notice). See
// whatsapp/conversation.js.
const RETENTION_SECONDS = 14 * 24 * 60 * 60;

const whatsappMessageSchema = new mongoose.Schema({
  phoneE164: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  role: { type: String, enum: ["user", "assistant"], required: true },
  text: { type: String, required: true },
  handledBy: { type: String, enum: ["router", "agent", "system"] },
  createdAt: { type: Date, default: Date.now },
});

whatsappMessageSchema.index({ phoneE164: 1, userId: 1, createdAt: -1 });
whatsappMessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: RETENTION_SECONDS });

export default mongoose.model("WhatsappMessage", whatsappMessageSchema);
