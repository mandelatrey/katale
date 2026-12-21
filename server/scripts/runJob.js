// Run one scheduled job locally: npm run job -- weather
// Refuses an Atlas (mongodb+srv://) URI unless FORCE_JOB=1.

import "dotenv/config";
import mongoose from "mongoose";
import { runJob } from "../jobs/runner.js";
import { JOBS } from "../jobs/index.js";

const MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/uganda-markets";
const name = process.argv[2];

if (!name) {
  console.error(`Usage: npm run job -- <name>   (registered: ${Object.keys(JOBS).join(", ") || "none yet"})`);
  process.exit(1);
}
if (MONGODB_URI.startsWith("mongodb+srv://") && process.env.FORCE_JOB !== "1") {
  console.error("Refusing to run a job against an Atlas URI. Set FORCE_JOB=1 to override.");
  process.exit(1);
}

try {
  await mongoose.connect(MONGODB_URI);
  const run = await runJob(name, { budgetMs: 60 * 60 * 1000 });
  console.log(JSON.stringify(run.toObject(), null, 2));
} catch (err) {
  console.error(err.code === "unknown_job" ? err.message : err);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
