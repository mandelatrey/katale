import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import Commodity from "../models/Commodity.js";
import User from "../models/User.js";
import JobRun from "../models/JobRun.js";
import IntelRecord from "../models/IntelRecord.js";
import { runJob } from "../jobs/runner.js";
import { weatherJob, getForecastForCell } from "../jobs/weather.js";
import { fetchForecasts } from "../intel/sources/openMeteo.js";
import { saveRecords, latestRecord } from "../intel/store.js";
import { seedPlaces, farmer } from "./helpers/intel.js";
import { hasMongo } from "./setup.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/intel/open-meteo-2cells.json", import.meta.url), "utf8"));
const okJson = (body) => async () => ({ ok: true, status: 200, json: async () => body });

async function seedTwoCells() {
  await seedPlaces({ luwero: "0.8,32.5", masaka: "-0.3,31.7" });
  await Commodity.create([{ key: "maize", label: "Maize" }]);
  await User.create([
    farmer("+256700000002", { location: "Luwero", crops: ["maize"] }),
    farmer("+256700000003", { location: "Masaka", crops: ["maize"] }),
  ]);
}

describe("fetchForecasts", () => {
  it("normalises a single-location object response and passes a timeout signal", async () => {
    const f = vi.fn(okJson(fixture[0]));
    const out = await fetchForecasts([{ id: "0.8,32.5", lat: 0.8, lng: 32.5 }], { fetchImpl: f });
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("0.8,32.5");
    expect(out[0].days).toHaveLength(7);
    expect(out[0].days[3]).toEqual({ date: "2026-12-20", rainMm: 31, rainProb: 90, tMin: 18, tMax: 24, windMax: 20 });
    expect(f.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("throws with the status on a non-ok response", async () => {
    const f = async () => ({ ok: false, status: 503 });
    await expect(fetchForecasts([{ id: "a", lat: 1, lng: 2 }], { fetchImpl: f })).rejects.toThrow(/503/);
  });
});

describe("weather job", () => {
  beforeEach(async (ctx) => {
    if (!hasMongo()) return ctx.skip();
  });

  it("fetches both demand cells in one request and saves 7-day records", async () => {
    await seedTwoCells();
    const fetchImpl = vi.fn(okJson(fixture));
    const run = await runJob("weather", { deps: { fetchImpl } });
    expect(run.status).toBe("done");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const url = fetchImpl.mock.calls[0][0];
    const q = new URL(url).searchParams;
    const pairs = q.get("latitude").split(",").map((lat, i) => `${lat},${q.get("longitude").split(",")[i]}`);
    expect(pairs.sort()).toEqual(["-0.3,31.7", "0.8,32.5"]);
    const recs = await IntelRecord.find({ topic: "weather" }).lean();
    expect(recs.map((r) => r.place).sort()).toEqual(["-0.3,31.7", "0.8,32.5"]);
    for (const r of recs) {
      expect(r.payload.days).toHaveLength(7);
      expect(r.item).toBeNull();
      expect(r.origin).toBe("scheduled");
      expect(r.source).toBe("Open-Meteo");
      expect(r.sourceUrl).toContain("api.open-meteo.com");
      expect(r.observedAt).toBeInstanceOf(Date);
    }
  });

  it("fetches at the cell centre, not the raw geocoded point, with sourceUrl the batch URL", async () => {
    await seedPlaces({ luwero: "0.84,32.46" }); // cell 0.8,32.5
    await Commodity.create([{ key: "maize", label: "Maize" }]);
    await User.create(farmer("+256700000002", { location: "Luwero", crops: ["maize"] }));
    const fetchImpl = vi.fn(okJson(fixture[0]));
    await runJob("weather", { deps: { fetchImpl } });
    const url = fetchImpl.mock.calls[0][0];
    expect(url).toContain("latitude=0.8&");
    expect(url).toContain("longitude=32.5&");
    const rec = await IntelRecord.findOne({ topic: "weather" }).lean();
    expect(rec.sourceUrl).toBe(url);
  });

  it("splits more than 50 cells into two steps and keeps batch 1 when batch 2 fails", async () => {
    const cells = Array.from({ length: 51 }, (_, k) => ({ id: `1.0,${30 + k}.0`, lat: 1, lng: 30 + k }));
    let calls = 0;
    const fetchImpl = vi.fn(async (url) => {
      calls += 1;
      if (calls === 2) return { ok: false, status: 503 };
      const n = new URL(url).searchParams.get("latitude").split(",").length;
      return { ok: true, status: 200, json: async () => Array.from({ length: n }, () => fixture[0]) };
    });
    const first = await weatherJob.step({ cells, i: 0 }, { deps: { fetchImpl } });
    expect(first.done).toBe(false);
    expect(first.cursor.i).toBe(50);
    expect(await IntelRecord.countDocuments({ topic: "weather" })).toBe(50);
    await expect(weatherJob.step(first.cursor, { deps: { fetchImpl } })).rejects.toThrow(/503/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(await IntelRecord.countDocuments({ topic: "weather" })).toBe(50);
  });

  it("empty demand finishes with zero cells and no fetch", async () => {
    const fetchImpl = vi.fn();
    const run = await runJob("weather", { deps: { fetchImpl } });
    expect(run.status).toBe("done");
    expect(run.counts.cells).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("a 503 marks the run failed and keeps the older record", async () => {
    await seedTwoCells();
    await saveRecords(
      [{ topic: "weather", item: null, place: "0.8,32.5", payload: { days: [] }, source: "Open-Meteo" }],
      { origin: "scheduled" },
    );
    const fetchImpl = async () => ({ ok: false, status: 503 });
    const run = await runJob("weather", { deps: { fetchImpl } });
    expect(run.status).toBe("failed");
    expect(run.errors[0]).toMatch(/503/);
    expect(await JobRun.countDocuments({ job: "weather", status: "failed" })).toBe(1);
    const kept = await latestRecord({ topic: "weather", item: null, place: "0.8,32.5" });
    expect(kept).toBeTruthy();
  });

  it("step cursor is JSON-serialisable", async () => {
    await seedTwoCells();
    const res = await weatherJob.step(null, { deps: { fetchImpl: okJson(fixture) } });
    expect(JSON.parse(JSON.stringify(res.cursor))).toEqual(res.cursor);
    expect(res.done).toBe(true);
  });
});

describe("getForecastForCell", () => {
  beforeEach(async (ctx) => {
    if (!hasMongo()) return ctx.skip();
  });

  it("uses a fresh stored record without fetching", async () => {
    await saveRecords(
      [{ topic: "weather", item: null, place: "0.8,32.5", payload: { days: [] }, source: "Open-Meteo" }],
      { origin: "scheduled" },
    );
    const fetchImpl = vi.fn();
    const rec = await getForecastForCell("0.8,32.5", { fetchImpl });
    expect(rec.origin).toBe("scheduled");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fetches once and saves origin live when stale or missing", async () => {
    await saveRecords(
      [{ topic: "weather", item: null, place: "0.8,32.5", payload: { days: [] }, source: "Open-Meteo" }],
      { origin: "scheduled" },
    );
    await IntelRecord.updateMany({}, { validUntil: new Date(Date.now() - 1000) });
    const fetchImpl = vi.fn(okJson(fixture[0]));
    const rec = await getForecastForCell("0.8,32.5", { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(rec.origin).toBe("live");
    expect(rec.payload.days).toHaveLength(7);
  });
});
