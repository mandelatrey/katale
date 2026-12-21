import { describe, it, expect, beforeEach } from "vitest";
import IntelRecord from "../models/IntelRecord.js";
import Market from "../models/Market.js";
import { priceFor } from "../intel/prices.js";
import { hasMongo } from "./setup.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-17T08:00:00Z");
const place = { lat: 0.3476, lng: 32.5825, district: "Kampala" };

const mkMarket = (name, lng, lat, district = "Kampala") =>
  Market.create({ name, region: "Central", district, location: { type: "Point", coordinates: [lng, lat] } });

async function rec(extra = {}) {
  const { price = 1200, unit = "kg", priceType = "retail", ...rest } = extra;
  return IntelRecord.create({
    topic: "crop_price",
    item: "maize",
    place: rest.market ? `market:${rest.market}` : "country:UG",
    payload: { price, unit, currency: "UGX", priceType },
    source: "wfp",
    observedAt: new Date(NOW.getTime() - 2 * DAY),
    fetchedAt: new Date(NOW.getTime() - 1 * DAY),
    validUntil: new Date(NOW.getTime() + 10 * DAY),
    origin: "scheduled",
    ...rest,
  });
}

describe("priceFor", () => {
  beforeEach(async () => {
    if (hasMongo()) await Market.init();
  });

  it("returns the nearest market that has the item", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const near = await mkMarket("Owino", 32.6, 0.35); // ~2 km
    const far = await mkMarket("Masaka", 31.7, 0.34); // ~100 km
    await rec({ market: far._id, price: 900 });
    await rec({ market: near._id, price: 1300 });
    const r = await priceFor({ item: "maize", place, topic: "crop_price", now: NOW });
    expect(r.market).toEqual({ id: String(near._id), name: "Owino", district: "Kampala" });
    expect(r.price).toBe(1300);
    expect(r.fresh).toBe(true);
    expect(r.reported).toBe(false);
    expect(r.corroborated).toBe(true);
    expect(r.asOf).toEqual(new Date(NOW.getTime() - 2 * DAY));
    expect(r.source).toBe("wfp");
  });

  it("skips a stale near market for a fresh far one, else falls back to stale", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const near = await mkMarket("Owino", 32.6, 0.35);
    const far = await mkMarket("Masaka", 31.7, 0.34);
    // Fetched yesterday (validUntil ahead) but observed 20 days ago: stale.
    await rec({ market: near._id, price: 1300, observedAt: new Date(NOW.getTime() - 20 * DAY) });
    await rec({ market: far._id, price: 900 });
    let r = await priceFor({ item: "maize", place, topic: "crop_price", now: NOW });
    expect(r.market.name).toBe("Masaka");
    expect(r.fresh).toBe(true);

    await IntelRecord.updateOne({ "payload.price": 900 }, { observedAt: new Date(NOW.getTime() - 15 * DAY) });
    r = await priceFor({ item: "maize", place, topic: "crop_price", now: NOW });
    expect(r.market.name).toBe("Owino");
    expect(r.fresh).toBe(false);
  });

  it("changePct is null across units or price types, computed within a series", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const m = await mkMarket("Owino", 32.6, 0.35);
    await rec({ market: m._id, price: 100000, unit: "100 kg bag", observedAt: new Date(NOW.getTime() - 9 * DAY) });
    await rec({ market: m._id, price: 1000, priceType: "wholesale", observedAt: new Date(NOW.getTime() - 8 * DAY) });
    await rec({ market: m._id, price: 1200 });
    let r = await priceFor({ item: "maize", place, topic: "crop_price", now: NOW });
    expect(r.changePct).toBeNull();

    await rec({ market: m._id, price: 1000, observedAt: new Date(NOW.getTime() - 7 * DAY) });
    r = await priceFor({ item: "maize", place, topic: "crop_price", now: NOW });
    expect(r.changePct).toBeCloseTo(20);
  });

  it("orders by observedAt even when records share one fetchedAt", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const m = await mkMarket("Owino", 32.6, 0.35);
    const fetchedAt = new Date(NOW.getTime() - DAY);
    await rec({ market: m._id, price: 1500, fetchedAt, observedAt: new Date(NOW.getTime() - 3 * DAY) });
    await rec({ market: m._id, price: 1000, fetchedAt, observedAt: new Date(NOW.getTime() - 10 * DAY) });
    const r = await priceFor({ item: "maize", place, topic: "crop_price", now: NOW });
    expect(r.price).toBe(1500);
    expect(r.changePct).toBeCloseTo(50);
  });

  it("avg8w covers 56 days back from the latest observation and excludes older", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const m = await mkMarket("Owino", 32.6, 0.35);
    const latest = new Date(NOW.getTime() - 20 * DAY);
    await rec({ market: m._id, price: 1000, observedAt: latest });
    await rec({ market: m._id, price: 2000, observedAt: new Date(latest.getTime() - 56 * DAY) }); // inclusive
    await rec({ market: m._id, price: 9000, observedAt: new Date(latest.getTime() - 57 * DAY) }); // out
    await rec({ market: m._id, price: 5000, priceType: "wholesale", observedAt: new Date(latest.getTime() - DAY) }); // other series
    const r = await priceFor({ item: "maize", place, topic: "crop_price", now: NOW });
    expect(r.avg8w).toBe(1500);
  });

  it("without a place returns the most recent record anywhere", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const a = await mkMarket("Owino", 32.6, 0.35);
    const b = await mkMarket("Masaka", 31.7, 0.34);
    await rec({ market: a._id, price: 1000, observedAt: new Date(NOW.getTime() - 5 * DAY) });
    await rec({ market: b._id, price: 1100, observedAt: new Date(NOW.getTime() - 1 * DAY) });
    const r = await priceFor({ item: "maize", place: null, topic: "crop_price", now: NOW });
    expect(r.market.name).toBe("Masaka");
  });

  it("falls back to a district report (case-insensitive) when no market has the item", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await rec({ place: "district:Kampala", district: "Kampala", origin: "reported", corroborated: false, price: 1400 });
    const r = await priceFor({ item: "maize", place: { ...place, district: "KAMPALA" }, topic: "crop_price", now: NOW });
    expect(r).toMatchObject({ price: 1400, market: null, reported: true, corroborated: false });
    expect(await priceFor({ item: "beans", place, topic: "crop_price", now: NOW })).toBeNull();
  });

  it("unconfirmed reports never feed changePct or avg8w", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const base = { topic: "input_price", item: "dap", place: "district:Luwero", district: "Luwero", origin: "reported" };
    const payload = (price) => ({ price, unit: "50 kg bag", currency: "UGX", priceType: "retail" });
    // Coordinator A mistypes 16500 and it is never confirmed; B's 165000 is confirmed.
    await rec({ ...base, payload: payload(16500), corroborated: false, observedAt: new Date(NOW.getTime() - 3 * DAY) });
    await rec({ ...base, payload: payload(165000), corroborated: true });
    let r = await priceFor({ item: "dap", place: { ...place, district: "Luwero" }, topic: "input_price", now: NOW });
    expect(r).toMatchObject({ price: 165000, corroborated: true });
    expect(r.changePct).toBeNull();
    expect(r.avg8w).toBe(165000);

    // A confirmed earlier report counts.
    await rec({ ...base, payload: payload(150000), corroborated: true, observedAt: new Date(NOW.getTime() - 5 * DAY) });
    r = await priceFor({ item: "dap", place: { ...place, district: "Luwero" }, topic: "input_price", now: NOW });
    expect(r.changePct).toBeCloseTo(10);
    expect(r.avg8w).toBe(157500);
  });

  it("input prices: country record first, else district report", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const base = { topic: "input_price", item: "dap", payload: { price: 150000, unit: "50 kg bag", currency: "UGX", priceType: "retail" } };
    await rec({ ...base, place: "district:Kampala", district: "Kampala", origin: "reported", corroborated: false });
    let r = await priceFor({ item: "dap", place, topic: "input_price", now: NOW });
    expect(r.reported).toBe(true);
    await rec({ ...base, place: "country:UG", payload: { ...base.payload, price: 140000 } });
    r = await priceFor({ item: "dap", place, topic: "input_price", now: NOW });
    expect(r).toMatchObject({ price: 140000, reported: false, market: null });
    expect(await priceFor({ item: "urea", place, topic: "input_price", now: NOW })).toBeNull();
  });
});
