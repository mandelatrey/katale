import mongoose from "mongoose";

// A farmer asked for something the store could not answer; recorded so the
// next job run can include it in demand.
const intelRequestSchema = new mongoose.Schema({
  topic: { type: String, required: true },
  item: String,
  place: String,
  requestedAt: { type: Date, default: Date.now },
  servedAt: Date,
});

export default mongoose.model("IntelRequest", intelRequestSchema);
