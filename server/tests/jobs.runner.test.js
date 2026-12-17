import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import JobRun from "../models/JobRun.js";
import { runJob } from "../jobs/runner.js";
import { createJobsRouter } from "../routes/jobs.js";
import { parseEvery, startLocalScheduler } from "../jobs/scheduler.js";
import { hasMongo } from "./setup.js";

/** A job that takes three chunks, carrying a counter in its cursor. */
function threeChunkJob() {
  return {
    name: "noop",
    step: async (cursor) => {
      const n = (cursor?.n ?? 0) + 1;
      return { cursor: { n }, done: n >= 3, counts: { chunks: 1 } };
    },
  };
}

describe("runJob", () => {
  beforeEach(async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await JobRun.deleteMany({});
  });

  it("goes partial after one chunk with a zero budget, done after three calls", async () => {
    const deps = { jobs: { noop: threeChunkJob() } };
    const first = await runJob("noop", { budgetMs: 0, deps });
    expect(first.status).toBe("partial");
    expect(first.cursor).toEqual({ n: 1 });

    const second = await runJob("noop", { budgetMs: 0, deps });
    expect(second.status).toBe("partial");
    expect(String(second._id)).toBe(String(first._id));
    expect(second.cursor).toEqual({ n: 2 });

    const third = await runJob("noop", { budgetMs: 0, deps });
    expect(third.status).toBe("done");
    expect(third.finishedAt).toBeInstanceOf(Date);
    expect(third.counts).toEqual({ chunks: 3 });
    expect(await JobRun.countDocuments({ job: "noop" })).toBe(1);
  });

  it("finishes in one call when the budget allows", async () => {
    const run = await runJob("noop", { budgetMs: 5000, deps: { jobs: { noop: threeChunkJob() } } });
    expect(run.status).toBe("done");
    expect(run.counts).toEqual({ chunks: 3 });
  });

  it("starts a fresh run when the partial run is from an earlier UTC day", async () => {
    const deps = { jobs: { noop: threeChunkJob() } };
    const old = await JobRun.create({
      job: "noop",
      status: "partial",
      cursor: { n: 1 },
      startedAt: new Date(Date.now() - 36 * 3600 * 1000),
    });
    const run = await runJob("noop", { budgetMs: 0, deps });
    expect(String(run._id)).not.toBe(String(old._id));
    expect(run.cursor).toEqual({ n: 1 });
  });

  it("resumes a stale running run from its cursor", async () => {
    const deps = { jobs: { noop: threeChunkJob() } };
    const stuck = await JobRun.create({ job: "noop", status: "running", cursor: { n: 1 }, counts: { chunks: 1 } });
    await JobRun.collection.updateOne({ _id: stuck._id }, { $set: { updatedAt: new Date(Date.now() - 5 * 60_000) } });
    const run = await runJob("noop", { budgetMs: 5000, deps });
    expect(String(run._id)).toBe(String(stuck._id));
    expect(run.status).toBe("done");
    expect(run.counts).toEqual({ chunks: 3 });
    expect(await JobRun.countDocuments({ job: "noop" })).toBe(1);
  });

  it("returns a fresh running run untouched without stepping", async () => {
    const step = vi.fn(async () => ({ done: true }));
    const live = await JobRun.create({ job: "noop", status: "running", cursor: { n: 1 } });
    const run = await runJob("noop", { budgetMs: 5000, deps: { jobs: { noop: { name: "noop", step } } } });
    expect(String(run._id)).toBe(String(live._id));
    expect(run.status).toBe("running");
    expect(step).not.toHaveBeenCalled();
  });

  it("records a thrown error as failed without rethrowing", async () => {
    const job = { name: "boom", step: async () => { throw new Error("source exploded"); } };
    const run = await runJob("boom", { deps: { jobs: { boom: job } } });
    expect(run.status).toBe("failed");
    expect(run.errors).toEqual(["source exploded"]);
    expect(run.finishedAt).toBeInstanceOf(Date);
  });

  it("records non-fatal step errors without failing the run", async () => {
    const job = { name: "soft", step: async () => ({ done: true, errors: ["adapter: down"] }) };
    const run = await runJob("soft", { deps: { jobs: { soft: job } } });
    expect(run.status).toBe("done");
    expect(run.errors).toEqual(["adapter: down"]);
  });

  it("throws unknown_job for a name that is not registered", async () => {
    await expect(runJob("nope", { deps: { jobs: {} } })).rejects.toMatchObject({ code: "unknown_job" });
    await expect(runJob("constructor", { deps: { jobs: {} } })).rejects.toMatchObject({ code: "unknown_job" });
    expect(await JobRun.countDocuments({})).toBe(0);
  });
});

describe("GET /api/jobs/:name", () => {
  const SECRET = "s3cret";
  let saved;
  beforeEach(async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    saved = process.env.CRON_SECRET;
    process.env.CRON_SECRET = SECRET;
    await JobRun.deleteMany({});
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = saved;
  });

  function makeApp(overrides = {}) {
    const fetchImpl = overrides.fetchImpl ?? vi.fn(async () => ({ ok: true }));
    const waitUntil = overrides.waitUntil ?? vi.fn();
    const app = express();
    app.use(
      "/api/jobs",
      createJobsRouter({
        fetchImpl,
        waitUntil,
        budgetMs: 0,
        jobs: overrides.jobs ?? { noop: threeChunkJob() },
      }),
    );
    return { app, fetchImpl, waitUntil };
  }
  const auth = { Authorization: `Bearer ${SECRET}` };

  it("401 with no header, wrong secret, and Bearer undefined when unset", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/api/jobs/noop")).status).toBe(401);
    expect((await request(app).get("/api/jobs/noop").set("Authorization", "Bearer wrong")).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await request(app).get("/api/jobs/noop").set("Authorization", "Bearer undefined")).status).toBe(401);
    expect((await request(app).get("/api/jobs/noop").set("Authorization", "Bearer ")).status).toBe(401);
  });

  it("200 with the right secret and returns the run summary", async () => {
    const { app } = makeApp({ jobs: { noop: { name: "noop", step: async () => ({ done: true, counts: { a: 1 } }) } } });
    const res = await request(app).get("/api/jobs/noop").set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ job: "noop", status: "done", counts: { a: 1 }, errors: [] });
  });

  it("404 for an unknown job", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/api/jobs/unknown").set(auth)).status).toBe(404);
    expect((await request(app).get("/api/jobs/constructor").set(auth)).status).toBe(404);
  });

  it("a partial result at hop 0 schedules one self-fetch to ?hop=1 with the secret", async () => {
    const { app, fetchImpl, waitUntil } = makeApp();
    const res = await request(app).get("/api/jobs/noop").set(auth).set("Host", "farm.example.com");
    expect(res.body.status).toBe("partial");
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe("http://farm.example.com/api/jobs/noop?hop=1");
    expect(opts.headers.Authorization).toBe(`Bearer ${SECRET}`);
  });

  it("uses x-forwarded-proto for the continuation origin", async () => {
    const { app, fetchImpl } = makeApp();
    await request(app).get("/api/jobs/noop").set(auth).set("Host", "farm.example.com").set("x-forwarded-proto", "https");
    expect(fetchImpl.mock.calls[0][0]).toBe("https://farm.example.com/api/jobs/noop?hop=1");
  });

  it("no self-fetch at hop 5", async () => {
    const { app, fetchImpl, waitUntil } = makeApp();
    const res = await request(app).get("/api/jobs/noop?hop=5").set(auth);
    expect(res.body.status).toBe("partial");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("no self-fetch when the job finishes", async () => {
    const { app, fetchImpl } = makeApp({ jobs: { noop: { name: "noop", step: async () => ({ done: true }) } } });
    await request(app).get("/api/jobs/noop").set(auth);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("local scheduler", () => {
  afterEach(() => vi.useRealTimers());

  it("parses 30s / 2m / 1h and rejects junk", () => {
    expect(parseEvery("30s")).toBe(30_000);
    expect(parseEvery("2m")).toBe(120_000);
    expect(parseEvery("1h")).toBe(3_600_000);
    expect(() => parseEvery("soon")).toThrow();
    expect(() => parseEvery("0m")).toThrow();
  });

  it("runs registered jobs in weather, prices, alerts order, skips unregistered, and never overlaps ticks", async () => {
    vi.useFakeTimers();
    const calls = [];
    let release;
    const gate = new Promise((r) => { release = r; });
    const run = vi.fn(async (name) => { calls.push(name); await gate; return { status: "done" }; });
    const jobs = { alerts: {}, weather: {}, noop: {} };
    const stop = startLocalScheduler("1m", { jobs, run });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toEqual(["weather"]);
    // Previous tick still running: next tick is skipped.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toEqual(["weather"]);

    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(["weather", "alerts"]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toEqual(["weather", "alerts", "weather", "alerts"]);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toHaveLength(4);
  });
});
