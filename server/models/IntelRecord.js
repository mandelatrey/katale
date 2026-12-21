import mongoose from "mongoose";

// One labeled observation: a weather forecast for a cell, or a crop/input price.
// `place` is an opaque string: weather "0.3,32.6", crop prices "market:<id>",
// inputs "country:UG", coordinator reports "district:<name>".
const intelRecordSchema = new mongoose.Schema(
  {
    topic: { type: String, enum: ["weather", "crop_price", "input_price"], required: true },
    item: { type: String, default: null },
    place: { type: String, required: true },
    // Price: { price, unit, currency, priceType }. Weather: { days: [{ date, rainMm, rainProb, tMin, tMax, windMax }] }
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    source: { type: String, required: true },
    sourceUrl: String,
    observedAt: Date,
    fetchedAt: { type: Date, required: true },
    validUntil: { type: Date, required: true },
    origin: { type: String, enum: ["scheduled", "live", "reported"], required: true },
    reportedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    district: String,
    corroborated: { type: Boolean, default: true },
    market: { type: mongoose.Schema.Types.ObjectId, ref: "Market" },
  },
  { minimize: false },
);

intelRecordSchema.index({ topic: 1, item: 1, place: 1, fetchedAt: -1 });

export default mongoose.model("IntelRecord", intelRecordSchema);
