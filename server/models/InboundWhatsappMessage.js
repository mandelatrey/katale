import mongoose from "mongoose";

// Provider retries are expected. A unique provider/message pair makes the
// webhook safe to replay; the TTL only retains this operational data briefly.
const schema = new mongoose.Schema({
  provider: { type: String, required: true },
  messageId: { type: String, required: true },
  receivedAt: { type: Date, default: Date.now, expires: 604800 },
}, { versionKey: false });
schema.index({ provider: 1, messageId: 1 }, { unique: true });

export default mongoose.model("InboundWhatsappMessage", schema);
