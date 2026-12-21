import mongoose from "mongoose";

// Farm inputs (fertilizers, pesticides, seed). Same key rules as Commodity.key.
const inputSchema = new mongoose.Schema(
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
    category: { type: String, enum: ["fertilizer", "pesticide", "seed", "other"], default: "other" },
    defaultUnit: String,
    active: { type: Boolean, default: true },
  },
  { minimize: false },
);

export default mongoose.model("Input", inputSchema);
