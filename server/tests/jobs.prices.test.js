import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Commodity from "../models/Commodity.js";
import User from "../models/User.js";
import Market from "../models/Market.js";
import Price from "../models/Price.js";
import IntelRecord from "../models/IntelRecord.js";
import IntelRequest from "../models/IntelRequest.js";
import JobRun from "../models/JobRun.js";
import { runJob } from "../jobs/runner.js";
import { parseCsv } from "../intel/sources/csv.js";
import { cropKeyForWfp, wfpHdx } from "../intel/sources/wfpHdx.js";
import { africaFertilizer } from "../intel/sources/africaFertilizer.js";
import { seedPlaces, farmer } from "./helpers/intel.js";
import { hasMongo } from "./setup.js";

const read = (n) => readFileSync(new URL(`./fixtures/intel/${n}`, import.meta.url), "utf8");
const wfpCsv = read("wfp_uga_sample.csv");
const fertCsv = read("africafertilizer_ug_sample.csv");
const NOW = Date.parse("2026-12-17T08:00:00Z");
const now = () => NOW;
const commodities = [
  { key: "maize", label: "Maize" },
  { key: "beans", label: "Beans" },
  { key: "cassava", label: "Cassava" },
];
const FERT_URL = "https://example.test/af.csv";

const csvFetch = (routes) =>
  vi.fn(async (url) => {
    const body = Object.entries(routes).find(([k]) => url.includes(k))?.[1];
    if (body instanceof Error) throw body;
    return body === undefined ? { ok: false, status: 404 } : { ok: true, status: 200, text: async () => body };
  });

describe("parseCsv", () => {
  it("handles quotes, escaped quotes, embedded commas/newlines and CRLF", () => {
    expect(parseCsv('a,b\r\n"x, y","he said ""hi"""\r\n"l1\nl2",z\r\n')).toEqual([
      ["a", "b"],
      ["x, y", 'he said "hi"'],
      ["l1\nl2", "z"],
    ]);
  });
});

describe("cropKeyForWfp", () => {
  it("maps aliases and parenthetical names, but not flours", () => {
    expect(cropKeyForWfp("Maize (white)", commodities)).toBe("maize");
    expect(cropKeyForWfp("Maize", commodities)).toBe("maize");
    expect(cropKeyForWfp("Cassava (fresh)", commodities)).toBe("cassava");
    expect(cropKeyForWfp("Beans (dry)", commodities)).toBe("beans");
    expect(cropKeyForWfp("Maize flour", commodities)).toBeNull();
    expect(cropKeyForWfp("Millet flour", commodities)).toBeNull();
  });
});

describe("price adapters (no DB for parsing)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("africaFertilizer parses Uganda UGX rows in the window, with a timeout signal", async () => {
    vi.stubEnv("AFRICAFERTILIZER_CSV_URL", FERT_URL);
    const fetchImpl = csvFetch({ "example.test": fertCsv });
    const obs = await africaFertilizer.fetch({ items: new Set(["dap", "urea", "can"]), fetchImpl, now: NOW });
    expect(obs.map((o) => [o.item, o.price, o.unit, o.place])).toEqual([
      ["dap", 155000, "50 kg bag", "country:UG"],
      ["dap", 155000, "50 kg bag", "country:UG"],
      ["urea", 140000, "50 kg bag", "country:UG"],
    ]);
    expect(fetchImpl.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("africaFertilizer returns [] without a URL; wfp throws on non-ok", async () => {
    vi.stubEnv("AFRICAFERTILIZER_CSV_URL", "");
    expect(await africaFertilizer.fetch({ items: new Set(["dap"]), fetchImpl: vi.fn() })).toEqual([]);
    await expect(
      wfpHdx.fetch({ items: new Set(["maize"]), fetchImpl: async () => ({ ok: false, status: 503 }), commodities }),
    ).rejects.toThrow(/503/);
  });
});

describe("prices job", () => {
  beforeEach(async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    vi.stubEnv("AFRICAFERTILIZER_CSV_URL", FERT_URL);
    vi.stubEnv("WFP_UGA_CSV_URL", "https://example.test/wfp.csv");
  });
  afterEach(() => vi.unstubAllEnvs());

  async function seed() {
    await seedPlaces({ luwero: "0.8,32.5" });
    await Commodity.create([
      { key: "maize", label: "Maize" },
      { key: "coffee", label: "Coffee" },
    ]);
    await User.create(farmer("+256700000002", { location: "Luwero", crops: ["maize"] }));
  }
  const run = (fetchImpl) => runJob("prices", { now, deps: { fetchImpl }, budgetMs: 60_000 });

  it("keeps only recent UGX rows for demanded crops, as IntelRecord and Price; no duplicates on rerun", async () => {
    await seed();
    const fetchImpl = csvFetch({ "wfp.csv": wfpCsv, "af.csv": fertCsv });
    const first = await run(fetchImpl);
    expect(first.status).toBe("done");
    expect(first.errors).toEqual([]);
    expect(first.counts.wfpHdx_records).toBe(3);
    expect(first.counts.africaFertilizer_records).toBe(2);

    const crops = await IntelRecord.find({ topic: "crop_price" }).sort({ observedAt: 1 }).lean();
    expect(crops.map((r) => [r.item, r.payload.price, r.payload.unit, r.payload.priceType])).toEqual([
      ["maize", 1500, "kg", "retail"],
      ["maize", 1200, "kg", "wholesale"],
      ["maize", 1450, "kg", "retail"],
    ]);
    expect(crops[0].place).toMatch(/^market:[0-9a-f]{24}$/);
    expect(String(crops[0].market)).toBe(crops[0].place.slice(7));
    expect(crops[0].source).toBe("WFP/HDX");
    expect(crops[0].origin).toBe("scheduled");
    const prices = await Price.find().lean();
    expect(prices).toHaveLength(3);
    expect(prices.every((p) => p.commodity === "maize" && p.currency === "UGX")).toBe(true);

    await JobRun.deleteMany({});
    const second = await run(fetchImpl);
    expect(second.counts.wfpHdx_records).toBe(0);
    expect(second.counts.africaFertilizer_records).toBe(0);
    expect(await IntelRecord.countDocuments({ topic: "crop_price" })).toBe(3);
    expect(await Price.countDocuments()).toBe(3);
  });

  it("reuses a Market matched by name+district case-insensitively, creates unmatched ones", async () => {
    await seed();
    const existing = await Market.create({
      name: "Owino",
      location: { type: "Point", coordinates: [32.57, 0.32] },
      region: "Central",
      district: "kampala",
    });
    await run(csvFetch({ "wfp.csv": wfpCsv, "af.csv": fertCsv }));
    const markets = await Market.find().lean();
    expect(markets).toHaveLength(2);
    const created = markets.find((m) => m.name === "Mbarara Main");
    expect(created).toMatchObject({ marketType: "retail", region: "Western", district: "Mbarara" });
    expect(created.location.coordinates).toEqual([30.65, -0.61]);
    const owino = await IntelRecord.find({ place: `market:${existing._id}` });
    expect(owino).toHaveLength(2);
  });

  it("saves input_price records at country:UG", async () => {
    await seed();
    await run(csvFetch({ "wfp.csv": wfpCsv, "af.csv": fertCsv }));
    const inputs = await IntelRecord.find({ topic: "input_price" }).sort({ item: 1 }).lean();
    expect(inputs.map((r) => [r.item, r.place, r.payload.price, r.payload.unit, r.source])).toEqual([
      ["dap", "country:UG", 155000, "50 kg bag", "AfricaFertilizer"],
      ["urea", "country:UG", 140000, "50 kg bag", "AfricaFertilizer"],
    ]);
  });

  it("records a skip when no AfricaFertilizer URL is configured", async () => {
    await seed();
    vi.stubEnv("AFRICAFERTILIZER_CSV_URL", "");
    const r = await run(csvFetch({ "wfp.csv": wfpCsv }));
    expect(r.status).toBe("done");
    expect(r.counts.skipped).toEqual(["africafertilizer: no URL configured"]);
    expect(r.counts.wfpHdx_records).toBe(3);
  });

  it("a failing WFP adapter is recorded and AfricaFertilizer still runs", async () => {
    await seed();
    const r = await run(csvFetch({ "wfp.csv": new Error("boom"), "af.csv": fertCsv }));
    expect(r.status).toBe("done");
    expect(r.errors).toEqual(["wfpHdx: boom"]);
    expect(r.counts.africaFertilizer_records).toBe(2);
    expect(await IntelRecord.countDocuments({ topic: "crop_price" })).toBe(0);
  });

  it("adds unserved IntelRequest items to demand and marks them served", async () => {
    await seed();
    await IntelRequest.create([
      { topic: "crop_price", item: "beans" },
      { topic: "crop_price", item: "sorghum" },
    ]);
    await Commodity.create({ key: "beans", label: "Beans" });
    const r = await run(csvFetch({ "wfp.csv": wfpCsv, "af.csv": fertCsv }));
    expect(r.counts.wfpHdx_records).toBe(4); // 3 maize + 1 beans
    const reqs = await IntelRequest.find().lean();
    expect(reqs.find((q) => q.item === "beans").servedAt).toBeTruthy();
    expect(reqs.find((q) => q.item === "sorghum").servedAt).toBeFalsy(); // nothing found, retry next run
  });

  it("saves one chunk per step with a cursor, checks existence in one query per chunk, and resumes", async () => {
    await seed();
    vi.stubEnv("AFRICAFERTILIZER_CSV_URL", "");
    const { pricesJob } = await import("../jobs/prices.js");
    const fetchImpl = csvFetch({ "wfp.csv": wfpCsv });
    const exists = vi.spyOn(IntelRecord, "exists");
    const find = vi.spyOn(IntelRecord, "find");
    const deps = { fetchImpl, priceChunkSize: 2 };
    try {
      const first = await pricesJob.step(null, { now, deps });
      expect(first.done).toBe(false);
      expect(first.cursor).toMatchObject({ i: 0, offset: 2 });
      expect(first.counts.wfpHdx_records).toBe(2);
      expect(await IntelRecord.countDocuments({ topic: "crop_price" })).toBe(2);

      // The invocation is killed after the next chunk but before its cursor is
      // saved: the next call repeats that chunk from the saved cursor, without duplicates.
      const second = await pricesJob.step(first.cursor, { now, deps });
      expect(second.cursor).toMatchObject({ i: 1, offset: 0 });
      expect(second.counts.wfpHdx_records).toBe(1);
      const retried = await pricesJob.step(first.cursor, { now, deps });
      expect(retried.counts.wfpHdx_records).toBe(0);
      expect(retried.cursor).toMatchObject({ i: 1, offset: 0 });

      expect(await IntelRecord.countDocuments({ topic: "crop_price" })).toBe(3);
      expect(await Price.countDocuments()).toBe(3);
      expect(exists).not.toHaveBeenCalled();
      expect(find.mock.calls.filter(([q]) => q?.topic === "crop_price")).toHaveLength(3); // one per chunk
      expect(fetchImpl).toHaveBeenCalledTimes(1); // the download is reused between chunks in one process
    } finally {
      exists.mockRestore();
      find.mockRestore();
    }
  });

  it("a run that runs out of budget is partial, and the next call finishes it", async () => {
    await seed();
    vi.stubEnv("AFRICAFERTILIZER_CSV_URL", "");
    const fetchImpl = csvFetch({ "wfp.csv": wfpCsv });
    let t = NOW;
    const ticking = () => (t += 1000);
    const first = await runJob("prices", { now: ticking, deps: { fetchImpl, priceChunkSize: 1 }, budgetMs: 1500 });
    expect(first.status).toBe("partial");
    expect(first.cursor.offset).toBeGreaterThan(0);
    const second = await runJob("prices", { now: () => NOW + 60_000, deps: { fetchImpl, priceChunkSize: 1 }, budgetMs: 60_000 });
    expect(String(second._id)).toBe(String(first._id));
    expect(second.status).toBe("done");
    expect(second.counts.wfpHdx_records).toBe(3);
    expect(await IntelRecord.countDocuments({ topic: "crop_price" })).toBe(3);
  });

  const wfpHeader = "date,admin1,admin2,market,market_id,latitude,longitude,category,commodity,commodity_id,unit,priceflag,pricetype,currency,price,usdprice";

  it("keeps same-day retail and wholesale prices as distinct records and Price rows", async () => {
    await seed();
    const csv = `${wfpHeader}
2026-12-10,Central,Kampala,owino,258,0.32,32.57,c,Maize (white),51,KG,actual,Retail,UGX,1450,0.4
2026-12-10,Central,Kampala,owino,258,0.32,32.57,c,Maize (white),51,KG,actual,Wholesale,UGX,1200,0.3
`;
    const r = await run(csvFetch({ "wfp.csv": csv, "af.csv": fertCsv }));
    expect(r.counts.wfpHdx_records).toBe(2);
    expect((await Price.find().lean()).map((p) => p.priceType).sort()).toEqual(["retail", "wholesale"]);
    await JobRun.deleteMany({});
    await run(csvFetch({ "wfp.csv": csv, "af.csv": fertCsv }));
    expect(await IntelRecord.countDocuments({ topic: "crop_price" })).toBe(2);
    expect(await Price.countDocuments()).toBe(2);
  });

  it("creates a missing Price row when the IntelRecord already exists, once", async () => {
    await seed();
    const fetchImpl = csvFetch({ "wfp.csv": wfpCsv, "af.csv": fertCsv });
    await run(fetchImpl);
    await Price.deleteMany({});
    await JobRun.deleteMany({});
    const r = await run(fetchImpl);
    expect(r.counts.wfpHdx_records).toBe(0);
    expect(await Price.countDocuments()).toBe(3);
    await JobRun.deleteMany({});
    await run(fetchImpl);
    expect(await Price.countDocuments()).toBe(3);
  });

  it("skips rows needing a new Market without coordinates, reuses a matched Market regardless", async () => {
    await seed();
    await Market.create({ name: "Owino", location: { type: "Point", coordinates: [32.57, 0.32] }, region: "Central", district: "Kampala" });
    const csv = `${wfpHeader}
2026-12-10,Western,Mbarara,Mbarara Main,300,,,c,Maize (white),51,KG,actual,Retail,UGX,1500,0.4
2026-12-10,Central,Kampala,owino,258,,,c,Maize (white),51,KG,actual,Retail,UGX,1450,0.4
`;
    await run(csvFetch({ "wfp.csv": csv, "af.csv": fertCsv }));
    expect(await Market.countDocuments()).toBe(1);
    const recs = await IntelRecord.find({ topic: "crop_price" }).lean();
    expect(recs).toHaveLength(1);
    expect(recs[0].payload.price).toBe(1450);
    const obs = await wfpHdx.fetch({ items: new Set(["maize"]), fetchImpl: csvFetch({ "wfp.csv": csv }), commodities, now: NOW });
    expect(obs[0].lat).toBeNull();
    expect(obs[0].lng).toBeNull();
  });
});
