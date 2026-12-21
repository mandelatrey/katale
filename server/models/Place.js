import mongoose from "mongoose";

// Geocode cache for free-text locations. Misses are cached too
// (status "not_found") so a typo is looked up once, not every job run.
const placeSchema = new mongoose.Schema({
  text: { type: String, required: true, unique: true }, // lowercased, trimmed
  lat: Number,
  lng: Number,
  district: String,
  country: { type: String, default: "UG" },
  cellId: String,
  status: { type: String, enum: ["ok", "not_found"], required: true },
  resolvedAt: { type: Date, default: Date.now },
});

export default mongoose.model("Place", placeSchema);
