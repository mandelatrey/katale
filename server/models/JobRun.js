import mongoose from "mongoose";

// One execution of a scheduled job. `cursor` lets a time-budgeted run resume.
// `updatedAt` is the heartbeat: a "running" run that stops updating was killed.
const jobRunSchema = new mongoose.Schema(
  {
    job: { type: String, required: true },
    startedAt: { type: Date, default: Date.now },
    finishedAt: Date,
    status: { type: String, enum: ["running", "partial", "done", "failed"], default: "running" },
    cursor: mongoose.Schema.Types.Mixed,
    counts: mongoose.Schema.Types.Mixed,
    errors: [String],
  },
  { minimize: false, suppressReservedKeysWarning: true, timestamps: { createdAt: false, updatedAt: true } },
);

jobRunSchema.index({ job: 1, startedAt: -1 });

export default mongoose.model("JobRun", jobRunSchema);
