import mongoose from "mongoose";

// One invitation sent to a farmer-network member, asking them to opt in to
// WhatsApp alerts. `copy` is the exact text the member saw; it becomes their
// consent copy if they reply YES.
const networkInviteSchema = new mongoose.Schema({
  network: { type: mongoose.Schema.Types.ObjectId, ref: "FarmerNetwork", required: true },
  phoneE164: { type: String, required: true },
  memberId: { type: mongoose.Schema.Types.ObjectId, required: true },
  invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  sentAt: { type: Date, default: Date.now },
  // "sending": written before the template goes out; only "sent" can be accepted.
  status: { type: String, enum: ["sending", "sent", "accepted", "declined"], default: "sent" },
  copy: { type: String, required: true },
});

networkInviteSchema.index({ network: 1, phoneE164: 1 }, { unique: true });
networkInviteSchema.index({ phoneE164: 1, status: 1 });

export default mongoose.model("NetworkInvite", networkInviteSchema);
