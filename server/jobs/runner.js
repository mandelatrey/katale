import JobRun from "../models/JobRun.js";
import { JOBS } from "./index.js";

const DEFAULT_BUDGET_MS = 8000;
const MIN_STALE_MS = 60_000;

// Start of the job's day containing `ms`: UTC midnight, shifted by the job's
// offset (alerts use Kampala midnight, offset +3 h).
function startOfJobDay(ms, offsetMs = 0) {
  const d = new Date(ms + offsetMs);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - offsetMs);
}

// A new day's run: if the latest earlier run never finished (e.g. alerts ran
// out of hops and some farmers were not reached), say so on the new run.
async function notePreviousIncomplete(run, dayStart) {
  const previous = await JobRun.findOne({ job: run.job, startedAt: { $lt: dayStart } }).sort({ startedAt: -1 }).lean();
  if (!previous || !["partial", "running"].includes(previous.status)) return;
  const message = `previous ${run.job} run (started ${previous.startedAt.toISOString()}) did not finish`;
  console.warn(`[jobs] ${message}`);
  run.counts = { ...run.counts, previousIncomplete: true };
  run.errors.push(message);
}

/** Numbers add up across chunks; anything else is replaced by the newer value. */
function mergeCounts(current = {}, added = {}) {
  const merged = { ...current };
  for (const [key, value] of Object.entries(added)) {
    merged[key] = typeof value === "number" && typeof merged[key] === "number" ? merged[key] + value : value;
  }
  return merged;
}

/**
 * Do as much of a job as the time budget allows, then save a cursor.
 * Resumes the job's latest unfinished run, or starts a new one. A job with
 * `resumeAcrossDays` (weather, prices) resumes an unfinished run from any
 * earlier day; any other job (alerts) only resumes a run from the same day
 * (its day starts at UTC midnight shifted by `dayOffsetMs`), and a new day's
 * run records whether the previous run was left unfinished.
 * Errors from the job are recorded on the run, never thrown.
 */
export async function runJob(
  name,
  { budgetMs = Number(process.env.JOB_TIME_BUDGET_MS) || DEFAULT_BUDGET_MS, now = () => Date.now(), deps = {} } = {},
) {
  const registry = deps.jobs ?? JOBS;
  const job = Object.hasOwn(registry, name) ? registry[name] : undefined;
  if (!job) {
    const err = new Error(`Unknown job: ${name}`);
    err.code = "unknown_job";
    throw err;
  }

  const began = now();
  // Resume today's partial run, or a "running" one whose heartbeat went stale
  // (the invocation was killed mid-chunk). A fresh "running" run belongs to a
  // live invocation: hand it back untouched so two calls never double-process.
  const staleMs = Math.max(2 * budgetMs, MIN_STALE_MS);
  const unfinished = { job: name, status: { $in: ["partial", "running"] } };
  const dayStart = startOfJobDay(began, job.dayOffsetMs ?? 0);
  let run = await JobRun.findOne(job.resumeAcrossDays ? unfinished : { ...unfinished, startedAt: { $gte: dayStart } }).sort({
    startedAt: -1,
  });
  if (run?.status === "running" && began - (run.updatedAt ?? run.startedAt).getTime() < staleMs) return run;
  if (run) run.status = "running";
  else {
    run = new JobRun({ job: name, startedAt: new Date(began), status: "running", counts: {}, errors: [] });
    if (!job.resumeAcrossDays) await notePreviousIncomplete(run, dayStart);
  }
  await run.save(); // heartbeat: marks this invocation as live

  try {
    for (;;) {
      const result = await job.step(run.cursor ?? null, { now, deps });
      run.cursor = result.cursor ?? null;
      run.counts = mergeCounts(run.counts, result.counts);
      if (result.errors?.length) run.errors.push(...result.errors); // non-fatal, e.g. one adapter failed
      run.markModified("cursor");
      run.markModified("counts");
      if (result.done) {
        run.status = "done";
        break;
      }
      if (now() - began >= budgetMs) {
        run.status = "partial";
        break;
      }
      await run.save(); // keep the cursor safe between chunks
    }
  } catch (err) {
    run.errors.push(err?.message ?? String(err));
    run.status = "failed";
  }

  if (run.status !== "partial") run.finishedAt = new Date(now());
  await run.save();
  return run;
}
