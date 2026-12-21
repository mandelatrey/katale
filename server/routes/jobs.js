import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { waitUntil as vercelWaitUntil } from "@vercel/functions";
import { runJob } from "../jobs/runner.js";

const DEFAULT_MAX_HOPS = 20;

/** How many continuations one scheduled call may chain (JOB_MAX_HOPS, default 20). */
function maxHops() {
  const n = Number.parseInt(process.env.JOB_MAX_HOPS, 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_MAX_HOPS;
}

function authorised(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.get("authorization") ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

function originOf(req) {
  const proto = (req.get("x-forwarded-proto") ?? req.protocol).split(",")[0].trim();
  return `${proto}://${req.get("host")}`;
}

/** Cron-triggered job endpoints. Fetch and waitUntil are injectable for tests. */
export function createJobsRouter({
  fetchImpl = globalThis.fetch,
  waitUntil = vercelWaitUntil,
  jobs,
  budgetMs,
} = {}) {
  const router = Router();

  router.get("/:name", async (req, res) => {
    if (!authorised(req)) return res.status(401).json({ error: "Unauthorized" });

    const name = req.params.name;
    const hop = Math.max(0, Number.parseInt(req.query.hop, 10) || 0);
    const options = { deps: jobs ? { jobs } : {} };
    if (budgetMs !== undefined) options.budgetMs = budgetMs;

    let run;
    try {
      run = await runJob(name, options);
    } catch (err) {
      if (err.code === "unknown_job") return res.status(404).json({ error: `Unknown job: ${name}` });
      console.error(`[jobs] ${name} failed:`, err.message);
      return res.status(500).json({ error: "Job failed to run" });
    }

    // Best effort: keep going in a fresh invocation. Otherwise the next
    // scheduled run resumes from the saved cursor.
    if (run.status === "partial" && hop < maxHops()) {
      const url = `${originOf(req)}/api/jobs/${encodeURIComponent(name)}?hop=${hop + 1}`;
      waitUntil(
        Promise.resolve(fetchImpl(url, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } })).catch((err) =>
          console.error(`[jobs] ${name} continuation failed:`, err.message),
        ),
      );
    }

    res.json({ job: name, status: run.status, counts: run.counts ?? {}, errors: run.errors });
  });

  return router;
}

export default createJobsRouter();
