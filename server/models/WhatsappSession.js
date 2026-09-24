import mongoose from "mongoose";

// A short-lived conversation checkpoint. The TTL index keeps abandoned flows
// from becoming permanent user data.
const whatsappSessionSchema = new mongoose.Schema(
  {
    phoneE164: { type: String, required: true, unique: true, index: true },
    state: { type: String, required: true, default: "idle" },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    history: { type: [{ role: String, text: String }], default: undefined },
    updatedAt: { type: Date, default: Date.now, expires: 1800 },
  },
  { minimize: false },
);

export default mongoose.model("WhatsappSession", whatsappSessionSchema);
