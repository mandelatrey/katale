import { describe, it, expect, vi } from "vitest";
import Commodity from "../models/Commodity.js";
import Input from "../models/Input.js";
import IntelRecord from "../models/IntelRecord.js";
import IntelRequest from "../models/IntelRequest.js";
import User from "../models/User.js";
import { weatherAnswer, priceAnswer } from "../intel/answers.js";
import { executeTool, openaiToolDeclarationsFor } from "../ai/tools.js";
import { seedPlaces, farmer } from "./helpers/intel.js";
import { hasMongo } from "./setup.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-17T08:00:00Z");
const days = (n) =>
  Array.from({ length: n }, (_, i) => ({ date: `2026-12-${17 + i}`, rainMm: 4.6, rainProb: 70.4, tMin: 17.2, tMax: 26.8, windMax: 9 }));

const weatherRec = (fetchedAt, validUntil) =>
  IntelRecord.create({
    topic: "weather", item: null, place: "0.8,32.5", payload: { days: days(8) }, source: "Open-Meteo",
    observedAt: fetchedAt, fetchedAt, validUntil, origin: "scheduled",
  });

const liveBody = {
  daily: {
    time: ["2026-12-17"], precipitation_sum: [1], precipitation_probability_max: [10],
    temperature_2m_min: [16], temperature_2m_max: [28], wind_speed_10m_max: [5],
  },
};

describe("weatherAnswer", () => {
  it("answers from a fresh record without fetching", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await seedPlaces({ luwero: "0.8,32.5" });
    await weatherRec(new Date(NOW.getTime() - 3600e3), new Date(NOW.getTime() + 20 * 3600e3));
    const fetchImpl = vi.fn();
    const out = await weatherAnswer({ place: "Luwero" }, { fetchImpl, now: NOW });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(out).toMatchObject({ place: "luwero", asOf: "17 Dec 2026", source: "Open-Meteo", origin: "scheduled" });
    expect(out.days).toHaveLength(7);
    expect(out.days[0]).toEqual({ date: "2026-12-17", rainMm: 5, rainProb: 70, tMin: 17, tMax: 27 });
  });

  it("fetches live when the record is stale", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await seedPlaces({ luwero: "0.8,32.5" });
    await weatherRec(new Date(NOW.getTime() - 3 * DAY), new Date(NOW.getTime() - 2 * DAY));
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => liveBody }));
    const out = await weatherAnswer({ place: "Luwero" }, { fetchImpl, now: NOW });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(out.origin).toBe("live");
    expect(out.days[0].rainMm).toBe(1);
  });

  it("uses the profile place when none is given, and reports unknown places", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await seedPlaces({ luwero: "0.8,32.5" });
    await weatherRec(new Date(NOW.getTime() - 3600e3), new Date(NOW.getTime() + 20 * 3600e3));
    const user = await User.create(farmer("+256700000002", { location: "Luwero" }));
    const fetchImpl = vi.fn();
    expect((await weatherAnswer({ user }, { fetchImpl, now: NOW })).place).toBe("luwero");

    const down = async () => ({ ok: false, status: 500 });
    expect(await weatherAnswer({ place: "Nowhereville", user }, { fetchImpl: down, now: NOW })).toEqual({
      status: "place_unknown", place: "Nowhereville",
    });
    const nobody = await User.create(farmer("+256700000009", {}));
    expect(await weatherAnswer({ user: nobody }, { fetchImpl: down, now: NOW })).toEqual({
      status: "place_unknown", place: null,
    });
  });
});

describe("weatherAnswer when the live fetch fails", () => {
  const down = async () => ({ ok: false, status: 503 });
  it("returns the stale stored forecast with fresh false", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await seedPlaces({ luwero: "0.8,32.5" });
    await weatherRec(new Date(NOW.getTime() - 3 * DAY), new Date(NOW.getTime() - 2 * DAY));
    const out = await weatherAnswer({ place: "Luwero" }, { fetchImpl: down, now: NOW });
    expect(out).toMatchObject({ fresh: false, asOf: "14 Dec 2026", origin: "scheduled" });
    expect(out.days.length).toBeGreaterThan(0);
  });
  it("returns not_available when nothing is stored", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await seedPlaces({ luwero: "0.8,32.5" });
    expect(await weatherAnswer({ place: "Luwero" }, { fetchImpl: down, now: NOW })).toEqual({
      status: "not_available", place: "luwero",
    });
  });
});

describe("priceAnswer", () => {
  it("returns place_unknown for unresolvable place text before any lookup", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await Commodity.create({ key: "maize", label: "Maize" });
    const down = async () => ({ ok: false, status: 500 });
    expect(await priceAnswer({ item: "maize", place: "Nowhereville" }, { fetchImpl: down, now: NOW })).toEqual({
      status: "place_unknown", place: "Nowhereville",
    });
    expect(await IntelRequest.countDocuments()).toBe(0);
  });

  it("records one request for an item with no records, and never fetches", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await Commodity.create({ key: "maize", label: "Maize" });
    const fetchImpl = vi.fn();
    const a = await priceAnswer({ item: "maize" }, { fetchImpl, now: NOW });
    await priceAnswer({ item: "maize" }, { fetchImpl, now: NOW });
    expect(a).toMatchObject({ status: "not_available", item: "Maize" });
    expect(await IntelRequest.find({ topic: "crop_price", item: "maize", place: null })).toHaveLength(1);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("treats an unknown item as a crop_price request", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const out = await priceAnswer({ item: "Dragonfruit" }, { now: NOW });
    expect(out).toMatchObject({ status: "not_available", item: "Dragonfruit" });
    expect(await IntelRequest.countDocuments({ topic: "crop_price", item: "dragonfruit" })).toBe(1);
  });

  it("resolves an input by label and returns the national record with asOf and source", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await Input.create({ key: "dap", label: "DAP", category: "fertilizer" });
    await IntelRecord.create({
      topic: "input_price", item: "dap", place: "country:UG",
      payload: { price: 1150, unit: "kg", currency: "UGX", priceType: "retail" },
      source: "AfricaFertilizer", observedAt: new Date("2026-12-15T00:00:00Z"),
      fetchedAt: new Date(NOW.getTime() - DAY), validUntil: new Date(NOW.getTime() + 30 * DAY), origin: "scheduled",
    });
    const fetchImpl = vi.fn();
    const out = await priceAnswer({ item: "dap" }, { fetchImpl, now: NOW });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(out).toMatchObject({
      item: "dap", label: "DAP", price: "UGX 1,150/kg", market: "national", asOf: "15 Dec 2026",
      source: "AfricaFertilizer", reported: false, fresh: true, changePct: null,
    });
  });
});

describe("tools", () => {
  it("are offered to read-only farmers and execute", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const names = openaiToolDeclarationsFor({ role: "farmer" }).map((t) => t.function.name);
    expect(names).toEqual(expect.arrayContaining(["get_weather_forecast", "get_stored_prices"]));
    const out = await executeTool("get_stored_prices", { item: "beans" }, { user: null });
    expect(out.status).toBe("not_available");
  });
});
