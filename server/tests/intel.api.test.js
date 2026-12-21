// Dashboard API: network intel, freshness, and staff confirmation of reports.
import { describe, it, expect, vi, afterEach } from "vitest";
import express from "express";
import request from "supertest";
import User from "../models/User.js";
import Commodity from "../models/Commodity.js";
import FarmerNetwork from "../models/FarmerNetwork.js";
import IntelRecord from "../models/IntelRecord.js";
import JobRun from "../models/JobRun.js";
import Place from "../models/Place.js";
import Market from "../models/Market.js";
import { signToken } from "../lib/jwt.js";
import { seedPlaces } from "./helpers/intel.js";
import { hasMongo } from "./setup.js";

const { default: intelRoutes } = await import("../routes/intel.js");

const app = express();
app.use(express.json());
app.use("/api/intel", intelRoutes);

const authFor = (u) => ({ Authorization: `Bearer ${signToken({ userId: String(u._id) })}` });
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const isoDay = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

async function seed() {
  await Commodity.create({ key: "maize", label: "Maize" });
  await seedPlaces({ luwero: "0.8,32.5" });
  const market = await Market.create({
    name: "Luwero Market",
    region: "Central",
    district: "Luwero",
    location: { type: "Point", coordinates: [32.5, 0.8] },
  });
  const now = Date.now();
  await IntelRecord.create({
    topic: "weather",
    item: null,
    place: "0.8,32.5",
    payload: {
      days: [
        { date: isoDay(1), rainMm: 41.2, rainProb: 90, tMin: 17, tMax: 27 },
        { date: isoDay(2), rainMm: 1, rainProb: 20, tMin: 17, tMax: 28 },
      ],
    },
    source: "Open-Meteo",
    fetchedAt: new Date(now - HOUR),
    validUntil: new Date(now + 23 * HOUR),
    origin: "scheduled",
  });
  const price = await IntelRecord.create({
    topic: "crop_price",
    item: "maize",
    place: `market:${market._id}`,
    market: market._id,
    payload: { price: 1200, unit: "kg", currency: "UGX", priceType: "retail" },
    source: "WFP",
    observedAt: new Date(now - 2 * DAY),
    fetchedAt: new Date(now - DAY),
    validUntil: new Date(now + 10 * DAY),
    origin: "scheduled",
  });
  const network = await FarmerNetwork.create({
    name: "Luwero Maize",
    location: "Luwero",
    crops: [{ crop: "Maize", readyDate: new Date(now + 5 * DAY) }],
    contact: { name: "Sarah", phoneE164: "+256772000111" },
  });
  return { network, price };
}

describe("intel dashboard API", () => {
  // No test here may reach the network.
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled in tests"));
  afterEach(() => expect(fetchSpy).not.toHaveBeenCalled());

  it("returns weather, prices and harvest for a network", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const { network, price } = await seed();
    const staff = await User.create({ name: "Staff", phoneE164: "+256701000001", role: "staff" });
    const res = await request(app).get(`/api/intel/networks/${network._id}`).set(authFor(staff));
    expect(res.status).toBe(200);
    expect(res.body.networkId).toBe(String(network._id));
    expect(res.body.place).toEqual({ name: "luwero", cellId: "0.8,32.5" });
    expect(res.body.weather).toMatchObject({ source: "Open-Meteo" });
    expect(res.body.weather.days).toHaveLength(2);
    expect(res.body.weather.flags.some((f) => /Heavy rain/.test(f))).toBe(true);
    expect(res.body.weather.flaggedDates).toEqual([res.body.weather.days.find((d) => d.rainMm >= 30).date]);
    const maize = res.body.prices.find((p) => p.item === "maize");
    expect(maize).toMatchObject({
      kind: "crop",
      label: "Maize",
      price: 1200,
      unit: "kg",
      currency: "UGX",
      market: "Luwero Market",
      source: "WFP",
      fresh: true,
      reported: false,
      corroborated: true,
      recordId: String(price._id),
    });
    expect(maize.asOf).toBeTruthy();
    expect(res.body.prices.every((p) => p.item === "maize")).toBe(true); // no input prices stored
    expect(res.body.harvest).toEqual([
      expect.objectContaining({ crop: "maize", price: 1200, avg8w: 1200 }),
    ]);
  });

  it("returns null place, weather and empty lists for an uncached location, without geocoding", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const staff = await User.create({ name: "Staff", phoneE164: "+256701000001", role: "staff" });
    const network = await FarmerNetwork.create({
      name: "Nowhere",
      location: "Unknownville",
      contact: { name: "A", phoneE164: "+256772000222" },
    });
    const res = await request(app).get(`/api/intel/networks/${network._id}`).set(authFor(staff));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ place: null, weather: null, prices: [], harvest: [] });
    expect(await Place.countDocuments()).toBe(0); // no geocode cache write either
  });

  it("scopes coordinators to their own networks", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const { network } = await seed();
    const other = await User.create({ name: "Other", phoneE164: "+256701000009", role: "coordinator" });
    const mine = await User.create({ name: "Sarah", phoneE164: "+256772000111", role: "coordinator" });
    const denied = await request(app).get(`/api/intel/networks/${network._id}`).set(authFor(other));
    expect([403, 404]).toContain(denied.status);
    const ok = await request(app).get(`/api/intel/networks/${network._id}`).set(authFor(mine));
    expect(ok.status).toBe(200);
    expect((await request(app).get(`/api/intel/networks/${network._id}`)).status).toBe(401);
  });

  it("lists the last done run and last status per job", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const staff = await User.create({ name: "Staff", phoneE164: "+256701000001", role: "staff" });
    const t = (d) => new Date(Date.now() - d * DAY);
    await JobRun.create({ job: "weather", status: "done", startedAt: t(3), finishedAt: t(3) });
    await JobRun.create({ job: "weather", status: "done", startedAt: t(1), finishedAt: t(1) });
    await JobRun.create({ job: "weather", status: "failed", startedAt: t(0.5), errors: ["boom"] });
    await JobRun.create({ job: "prices", status: "partial", startedAt: t(2) });
    const res = await request(app).get("/api/intel/freshness").set(authFor(staff));
    expect(res.status).toBe(200);
    expect(res.body.map((j) => j.job)).toEqual(["weather", "prices", "alerts"]);
    const [weather, prices, alerts] = res.body;
    expect(new Date(weather.lastSuccessAt).getTime()).toBeCloseTo(t(1).getTime(), -4);
    expect(weather).toMatchObject({ lastStatus: "failed", lastErrors: ["boom"] });
    expect(prices).toMatchObject({ lastSuccessAt: null, lastStatus: "partial" });
    expect(alerts).toEqual({ job: "alerts", lastSuccessAt: null, lastStatus: null, lastErrors: null });
  });

  it("lets staff confirm a report, and refuses coordinators and non-reports", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const staff = await User.create({ name: "Staff", phoneE164: "+256701000001", role: "staff" });
    const coord = await User.create({ name: "Coord", phoneE164: "+256701000002", role: "coordinator" });
    const base = {
      topic: "input_price",
      item: "dap",
      payload: { price: 165000, unit: "50 kg", currency: "UGX", priceType: "retail" },
      fetchedAt: new Date(),
      validUntil: new Date(Date.now() + DAY),
    };
    const report = await IntelRecord.create({
      ...base, place: "district:luwero", source: "Coordinator report", origin: "reported", corroborated: false, reportedBy: coord._id,
    });
    const scheduled = await IntelRecord.create({ ...base, place: "country:UG", source: "AF", origin: "scheduled" });

    const asCoord = await request(app).post(`/api/intel/reports/${report._id}/confirm`).set(authFor(coord));
    expect(asCoord.status).toBe(403);
    expect((await IntelRecord.findById(report._id)).corroborated).toBe(false);

    const ok = await request(app).post(`/api/intel/reports/${report._id}/confirm`).set(authFor(staff));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ id: String(report._id), reported: true, corroborated: true, price: 165000, source: "Coordinator report" });

    expect((await request(app).post(`/api/intel/reports/${scheduled._id}/confirm`).set(authFor(staff))).status).toBe(404);
    expect((await request(app).post(`/api/intel/reports/000000000000000000000000/confirm`).set(authFor(staff))).status).toBe(404);
    expect((await request(app).post(`/api/intel/reports/not-an-id/confirm`).set(authFor(staff))).status).toBe(404);
  });
});
