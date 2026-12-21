import { describe, it, expect } from "vitest";
import IntelRecord from "../models/IntelRecord.js";
import { saveRecords, latestRecord, latestSeries, isFresh, pruneWeather } from "../intel/store.js";
import { VALIDITY_MS } from "../intel/config.js";
import { hasMongo } from "./setup.js";

const DAY = 24 * 60 * 60 * 1000;
const price = (extra = {}) => ({
  topic: "crop_price",
  item: "maize",
  place: "market:abc",
  payload: { price: 1200, unit: "kg", currency: "UGX", priceType: "retail" },
  source: "wfp",
  observedAt: new Date(),
  ...extra,
});

describe("intel store", () => {
  it("saveRecords sets validUntil from the topic window", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const n = await saveRecords(
      [price(), { topic: "weather", item: null, place: "0.3,32.6", payload: { days: [] }, source: "open-meteo" }],
      { origin: "scheduled" },
    );
    expect(n).toBe(2);
    const crop = await IntelRecord.findOne({ topic: "crop_price" });
    const wx = await IntelRecord.findOne({ topic: "weather" });
    expect(crop.validUntil - crop.observedAt).toBe(14 * DAY);
    expect(wx.validUntil - wx.fetchedAt).toBe(VALIDITY_MS.weather);
    expect(wx.validUntil - wx.fetchedAt).toBe(DAY);
    expect(crop.origin).toBe("scheduled");
    expect(crop.corroborated).toBe(true);
  });

  it("reported records default to uncorroborated", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await saveRecords([price()], { origin: "reported" });
    const r = await IntelRecord.findOne();
    expect(r.corroborated).toBe(false);
    expect(r.origin).toBe("reported");
  });

  it("latestRecord returns the newest of three", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const now = Date.now();
    for (const [i, p] of [1000, 1100, 1050].entries()) {
      await IntelRecord.create({
        ...price({ payload: { price: p } }),
        origin: "scheduled",
        fetchedAt: new Date(now - (3 - i) * 1000 * 60),
        validUntil: new Date(now + DAY),
      });
    }
    // i=2 (price 1050) is newest
    const r = await latestRecord({ topic: "crop_price", item: "maize", place: "market:abc" });
    expect(r.payload.price).toBe(1050);
    expect(await latestRecord({ topic: "crop_price", item: "beans", place: "market:abc" })).toBeNull();
  });

  it("latestRecord works without an item (weather)", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await saveRecords([{ topic: "weather", place: "0.3,32.6", payload: { days: [] }, source: "open-meteo" }], {
      origin: "live",
    });
    const r = await latestRecord({ topic: "weather", place: "0.3,32.6" });
    expect(r.origin).toBe("live");
  });

  it("latestSeries returns records since a date, oldest first", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const now = Date.now();
    for (const d of [1, 10, 5]) {
      await IntelRecord.create({
        ...price(),
        origin: "scheduled",
        fetchedAt: new Date(now - d * DAY),
        validUntil: new Date(now + DAY),
        payload: { price: d },
      });
    }
    const s = await latestSeries({
      topic: "crop_price",
      item: "maize",
      place: "market:abc",
      since: new Date(now - 7 * DAY),
    });
    expect(s.map((r) => r.payload.price)).toEqual([5, 1]);
  });

  it("isFresh is false one ms after validUntil", () => {
    const validUntil = new Date("2026-01-02T00:00:00Z");
    expect(isFresh({ validUntil }, new Date(validUntil.getTime()))).toBe(true);
    expect(isFresh({ validUntil }, new Date(validUntil.getTime() + 1))).toBe(false);
    expect(isFresh(null)).toBe(false);
  });

  it("saveRecords dates a price's validity from when it was observed", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const observedAt = new Date(Date.now() - 60 * DAY);
    await saveRecords([price({ observedAt })], { origin: "scheduled" });
    const crop = await IntelRecord.findOne();
    expect(crop.validUntil.getTime()).toBe(observedAt.getTime() + 14 * DAY);
  });

  it("isFresh judges prices on observedAt (else fetchedAt), whatever validUntil says", () => {
    const now = new Date("2026-12-17T00:00:00Z");
    const ahead = new Date(now.getTime() + 10 * DAY);
    const crop = { topic: "crop_price", validUntil: ahead, fetchedAt: now };
    expect(isFresh({ ...crop, observedAt: new Date(now.getTime() - 14 * DAY) }, now)).toBe(true);
    expect(isFresh({ ...crop, observedAt: new Date(now.getTime() - 14 * DAY - 1) }, now)).toBe(false);
    expect(isFresh({ ...crop, topic: "input_price", observedAt: new Date(now.getTime() - 40 * DAY) }, now)).toBe(true);
    expect(isFresh({ ...crop, topic: "input_price", observedAt: new Date(now.getTime() - 46 * DAY) }, now)).toBe(false);
    expect(isFresh({ ...crop, fetchedAt: new Date(now.getTime() - 15 * DAY) }, now)).toBe(false);
  });

  it("pruneWeather deletes weather older than 30 days, keeps prices", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const now = new Date();
    const old = new Date(now.getTime() - 31 * DAY);
    const recent = new Date(now.getTime() - 29 * DAY);
    const base = { origin: "scheduled", validUntil: now, source: "x", observedAt: old };
    await IntelRecord.create([
      { ...base, topic: "weather", place: "a", fetchedAt: old, payload: {} },
      { ...base, topic: "weather", place: "b", fetchedAt: recent, payload: {} },
      { ...base, topic: "crop_price", item: "maize", place: "market:abc", fetchedAt: old, payload: {} },
      { ...base, topic: "input_price", item: "dap", place: "country:UG", fetchedAt: old, payload: {} },
    ]);
    expect(await pruneWeather(now)).toBe(1);
    const left = await IntelRecord.find().sort({ place: 1 });
    expect(left.map((r) => r.place)).toEqual(["b", "country:UG", "market:abc"]);
  });
});
