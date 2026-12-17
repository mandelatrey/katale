import { JOBS, JOB_ORDER } from "./index.js";
import { runJob } from "./runner.js";

const UNITS = { s: 1000, m: 60_000, h: 3_600_000 };
const LOCAL_BUDGET_MS = 10 * 60 * 1000;

/** "30s" / "2m" / "1h" → milliseconds. */
export function parseEvery(every) {
  const match = /^(\d+)([smh])$/.exec(String(every).trim());
  const ms = match ? Number(match[1]) * UNITS[match[2]] : 0;
  if (!ms) throw new Error(`Invalid JOBS_EVERY "${every}" (use e.g. 30s, 2m, 1h)`);
  return ms;
}

/**
 * Local-only timer for testing without Vercel's once-a-day cron.
 * Each tick runs the registered jobs in order; a tick is skipped while the
 * previous one is still running. Returns a stop function.
 */
export function startLocalScheduler(every, { jobs = JOBS, run = runJob } = {}) {
  const ms = parseEvery(every);
  let running = false;

  async function tick() {
    if (running) return;
    running = true;
    try {
      for (const name of JOB_ORDER) {
        if (!jobs[name]) continue;
        try {
          const result = await run(name, { budgetMs: LOCAL_BUDGET_MS, deps: { jobs } });
          console.log(`[jobs] ${name}: ${result.status}`);
        } catch (err) {
          console.error(`[jobs] ${name} crashed:`, err.message);
        }
      }
    } finally {
      running = false;
    }
  }

  const timer = setInterval(tick, ms);
  timer.unref?.();
  console.log(`[jobs] local scheduler running every ${every}`);
  return () => clearInterval(timer);
}
