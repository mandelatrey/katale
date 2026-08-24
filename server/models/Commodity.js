import mongoose from "mongoose";

// Commodities are the canonical list of tradable goods (maize, beans, coffee...).
// `key` is the identifier stored on Price.commodity / Transaction.commodity — must
// stay stable once created. `label` is the human-readable name shown in the UI.
const commoditySchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      match: /^[a-z0-9_]+$/,
    },
    label: { type: String, required: true, trim: true },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    createdAt: { type: Date, default: Date.now },
  },
  { minimize: false },
);

export default mongoose.model("Commodity", commoditySchema);
