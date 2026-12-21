import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Commodity from "../models/Commodity.js";
import User from "../models/User.js";
import IntelRecord from "../models/IntelRecord.js";
import Market from "../models/Market.js";
import AlertLog from "../models/AlertLog.js";
import { alertsJob } from "../jobs/alerts.js";
import { JOBS } from "../jobs/index.js";
import { metaProvider } from "../whatsapp/providers/meta.js";
import { intelAlertParams, weeklyIntelParams } from "../whatsapp/templates.js";
import { seedPlaces, farmer } from "./helpers/intel.js";
import { hasMongo } from "./setup.js";

const MONDAY = Date.parse("2026-12-21T06:00:00Z");
const TUESDAY = Date.parse("2026-12-22T06:00:00Z");
const DAY_MS = 86400000;

const forecastDays = (start, rains) =>
  rains.map((rainMm, i) => ({
    date: new Date(Date.parse(start) + i * DAY_MS).toISOString().slice(0, 10),
    rainMm, rainProb: 80, tMin: 16, tMax: 25, windMax: 10,
  }));

async function seedWeather(cell, rains, nowMs, start = "2026-12-21") {
  await IntelRecord.create({
    topic: "weather", place: cell, payload: { days: forecastDays(start, rains) }, source: "open-meteo",
    origin: "scheduled", fetchedAt: new Date(nowMs - 3600_000), validUntil: new Date(nowMs + 12 * 3600_000),
  });
}

async function runAll(now, deps) {
  let cursor = null;
  const total = { counts: {}, errors: [] };
  for (;;) {
    const r = await alertsJob.step(cursor, { now: () => now, deps });
    for (const [k, v] of Object.entries(r.counts ?? {})) total.counts[k] = (total.counts[k] ?? 0) + v;
    total.errors.push(...(r.errors ?? []));
    if (r.done) return total;
    cursor = r.cursor;
  }
}

const HEAVY = [0, 40, 0, 0, 0, 0, 0];

// A 20 % move for each item at one market, observed a week apart and
// both fetched an hour ago (as on a first prices run that brings in history).
async function seedMoves(observed, { items = ["maize"], prices = [1000, 1200], source = "WFP/HDX", user = {} } = {}) {
  await Market.init();
  for (const key of items) await Commodity.updateOne({ key }, { $set: { label: key[0].toUpperCase() + key.slice(1) } }, { upsert: true });
  const mkt = (await Market.findOne({ name: "Owino" })) ??
    (await Market.create({ name: "Owino", region: "Central", district: "Kampala", location: { type: "Point", coordinates: [32.5, 0.8] } }));
  const fetchedAt = new Date(MONDAY - 3600_000);
  for (const item of items) {
    for (const [i, price] of prices.entries()) {
      await IntelRecord.create({
        topic: "crop_price", item, place: `market:${mkt._id}`, market: mkt._id,
        payload: { price, unit: "kg", currency: "UGX", priceType: "retail" }, source,
        observedAt: new Date(observed.getTime() - (prices.length - 1 - i) * 7 * DAY_MS), origin: "scheduled",
        fetchedAt, validUntil: new Date(fetchedAt.getTime() + 14 * DAY_MS),
      });
    }
  }
  if (!(await User.exists({ phoneE164: "+256700000002" }))) {
    await User.create(farmer("+256700000002", { location: "Luwero", crops: items, ...user }));
  }
}

describe("alerts job", () => {
  beforeEach(async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await seedPlaces({ luwero: "0.8,32.5" });
  });

  it("is registered", () => {
    expect(JOBS.alerts).toBe(alertsJob);
  });

  it("sends a farm update once for a heavy-rain forecast, params single-line", async () => {
    await User.create(farmer("+256700000002", { location: "Luwero" }));
    await seedWeather("0.8,32.5", HEAVY, MONDAY);
    const send = vi.fn(async () => {});
    const out = await runAll(MONDAY, { send });
    expect(send).toHaveBeenCalledTimes(1);
    const msg = send.mock.calls[0][0];
    expect(msg.name).toBe("agribridge_farm_update");
    expect(msg.to).toBe("+256700000002");
    expect(msg.params[0]).toBe("luwero");
    expect(msg.params[1]).toMatch(/Heavy rain/);
    for (const p of msg.params) expect(p).not.toMatch(/[\n\t]/);
    expect(out.counts).toMatchObject({ users: 1, sent: 1, weekly: 0, skipped: 0 });
    const logs = await AlertLog.find().lean();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ day: "2026-12-21", kind: "alert" });
  });

  it("does not send again when run a second time the same day", async () => {
    await User.create(farmer("+256700000002", { location: "Luwero" }));
    await seedWeather("0.8,32.5", HEAVY, MONDAY);
    const send = vi.fn(async () => {});
    await runAll(MONDAY, { send });
    const out = await runAll(MONDAY + 3600_000, { send });
    expect(send).toHaveBeenCalledTimes(1);
    expect(out.counts.sent).toBe(0);
    expect(await AlertLog.countDocuments()).toBe(1);
  });

  it("uses the EAT calendar day for the guard", async () => {
    await User.create(farmer("+256700000002", { location: "Luwero" }));
    await seedWeather("0.8,32.5", HEAVY, Date.parse("2026-12-21T21:00:00Z"));
    const send = vi.fn(async () => {});
    await runAll(Date.parse("2026-12-21T20:30:00Z"), { send }); // 23:30 EAT Mon
    // A newer forecast with rain on another day, so the alert is not a repeat.
    await seedWeather("0.8,32.5", HEAVY, Date.parse("2026-12-21T21:20:00Z"), "2026-12-22");
    await runAll(Date.parse("2026-12-21T21:30:00Z"), { send }); // 00:30 EAT Tue = next day
    expect(send).toHaveBeenCalledTimes(2);
    expect((await AlertLog.find().lean()).map((l) => l.day).sort()).toEqual(["2026-12-21", "2026-12-22"]);
  });

  it("does not send to a user deactivated, blocked or opted out", async () => {
    const [a, b, c] = await User.create([
      farmer("+256700000002", { location: "Luwero" }),
      farmer("+256700000003", { location: "Luwero" }),
      farmer("+256700000004", { location: "Luwero" }),
    ]);
    await seedWeather("0.8,32.5", HEAVY, MONDAY);
    await User.updateOne({ _id: a._id }, { active: false });
    await User.updateOne({ _id: b._id }, { blocked: true });
    await User.updateOne({ _id: c._id }, { "messagingConsent.optedIn": false });
    const send = vi.fn(async () => {});
    await runAll(MONDAY, { send });
    expect(send).not.toHaveBeenCalled();
    expect(await AlertLog.countDocuments()).toBe(0);
  });

  it("re-reads the user right before sending (STOP after the batch was read)", async () => {
    const u = await User.create(farmer("+256700000002", { location: "Luwero" }));
    await seedWeather("0.8,32.5", HEAVY, MONDAY);
    const send = vi.fn(async () => {});
    const realFind = User.find.bind(User);
    // After the batch query returns, the farmer sends STOP.
    vi.spyOn(User, "find").mockImplementation((...args) => {
      const q = realFind(...args);
      const realThen = q.then.bind(q);
      q.then = (res, rej) => realThen(async (docs) => {
        await User.updateOne({ _id: u._id }, { active: false });
        return docs;
      }).then(res, rej);
      return q;
    });
    try {
      await runAll(MONDAY, { send });
    } finally {
      vi.restoreAllMocks();
    }
    expect(send).not.toHaveBeenCalled();
    expect(await AlertLog.countDocuments()).toBe(0);
  });

  it("sends nothing and logs nothing when no alert fires", async () => {
    await User.create(farmer("+256700000002", { location: "Luwero" }));
    await seedWeather("0.8,32.5", [1, 1, 1, 1, 1, 1, 1], MONDAY);
    const send = vi.fn(async () => {});
    const out = await runAll(MONDAY, { send });
    expect(send).not.toHaveBeenCalled();
    expect(await AlertLog.countDocuments()).toBe(0);
    expect(out.counts.skipped).toBe(1);
  });

  it("ignores a stale forecast", async () => {
    await User.create(farmer("+256700000002", { location: "Luwero" }));
    await IntelRecord.create({
      topic: "weather", place: "0.8,32.5", payload: { days: forecastDays("2026-12-21", HEAVY) }, source: "open-meteo",
      origin: "scheduled", fetchedAt: new Date(MONDAY - 3 * DAY_MS), validUntil: new Date(MONDAY - 2 * DAY_MS),
    });
    const send = vi.fn(async () => {});
    await runAll(MONDAY, { send });
    expect(send).not.toHaveBeenCalled();
  });

  it("stops at the daily cap and records how many were held back", async () => {
    await User.create([
      farmer("+256700000002", { location: "Luwero" }),
      farmer("+256700000003", { location: "Luwero" }),
    ]);
    await seedWeather("0.8,32.5", HEAVY, MONDAY);
    const send = vi.fn(async () => {});
    const out = await runAll(MONDAY, { send, dailySendCap: 1 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(out.counts.capped).toBe(1);
    expect(out.counts.sent).toBe(1);
  });

  it("counts earlier sends today (weekly included) towards the cap", async () => {
    const [u1] = await User.create([
      farmer("+256700000002", { location: "Luwero" }),
      farmer("+256700000003", { location: "Luwero" }),
    ]);
    await seedWeather("0.8,32.5", HEAVY, MONDAY);
    await AlertLog.create({ user: u1._id, day: "2026-12-21", kind: "weekly", lines: ["x"] });
    const send = vi.fn(async () => {});
    const out = await runAll(MONDAY, { send, dailySendCap: 1 });
    expect(send).not.toHaveBeenCalled();
    expect(out.counts.capped).toBe(2);
  });

  it("sends the weekly summary on Monday only, to opted-in weekly users", async () => {
    await Commodity.create({ key: "maize", label: "Maize" });
    await User.create([
      farmer("+256700000002", { location: "Luwero", intelPrefs: { weekly: true } }),
      farmer("+256700000003", { location: "Luwero" }),
    ]);
    await seedWeather("0.8,32.5", [2, 2, 2, 2, 2, 2, 2], MONDAY);
    const mon = vi.fn(async () => {});
    await runAll(MONDAY, { send: mon });
    expect(mon).toHaveBeenCalledTimes(1);
    const msg = mon.mock.calls[0][0];
    expect(msg.name).toBe("agribridge_weekly_summary");
    expect(msg.to).toBe("+256700000002");
    expect(msg.params[1]).toBe("Rain next 7 days: 14 mm (Open-Meteo)");
    expect(await AlertLog.countDocuments({ kind: "weekly" })).toBe(1);

    const tue = vi.fn(async () => {});
    await seedWeather("0.8,32.5", [2, 2, 2, 2, 2, 2, 2], TUESDAY);
    await runAll(TUESDAY, { send: tue });
    expect(tue).not.toHaveBeenCalled();
  });

  it("sends weekly and alert on the same Monday as two messages; weekly once per day", async () => {
    await User.create(farmer("+256700000002", { location: "Luwero", intelPrefs: { weekly: true } }));
    await seedWeather("0.8,32.5", HEAVY, MONDAY);
    const send = vi.fn(async () => {});
    await runAll(MONDAY, { send });
    await runAll(MONDAY, { send });
    expect(send.mock.calls.map((c) => c[0].name).sort()).toEqual(["agribridge_farm_update", "agribridge_weekly_summary"]);
  });

  describe("send failures", () => {
    const savedEnv = { id: process.env.META_PHONE_NUMBER_ID, tok: process.env.META_ACCESS_TOKEN };
    beforeEach(() => {
      process.env.META_PHONE_NUMBER_ID = "123";
      process.env.META_ACCESS_TOKEN = "tok";
      vi.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => {
      vi.restoreAllMocks();
      for (const [k, v] of [["META_PHONE_NUMBER_ID", savedEnv.id], ["META_ACCESS_TOKEN", savedEnv.tok]]) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
    const realSend = (msg) => metaProvider.sendTemplate(msg);

    async function failWith(fetchMock) {
      await User.create([
        farmer("+256700000002", { location: "Luwero" }),
        farmer("+256700000003", { location: "Luwero" }),
      ]);
      await seedWeather("0.8,32.5", HEAVY, MONDAY);
      vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
        const to = JSON.parse(init.body).to;
        return to === "256700000002" ? fetchMock() : { ok: true, status: 200, json: async () => ({}) };
      });
      const out = await runAll(MONDAY, { send: realSend });
      expect(globalThis.fetch).toHaveBeenCalledTimes(2); // continued with the next user
      expect(out.errors).toHaveLength(1);
      expect(out.errors[0]).toMatch(/^\+2567\*+\d{3}: /);
      expect(out.errors[0]).not.toContain("+256700000002");
      expect(out.counts).toMatchObject({ sent: 1, failed: 1, skipped: 0 });
      return (await AlertLog.find().populate("user").lean()).map((l) => l.user.phoneE164).sort();
    }

    it("deletes the log on a Meta 4xx so a later run can retry", async () => {
      const logged = await failWith(async () => ({ ok: false, status: 400, text: async () => "bad" }));
      expect(logged).toEqual(["+256700000003"]);
    });

    it("keeps the log on a Meta 5xx (may have been delivered)", async () => {
      const logged = await failWith(async () => ({ ok: false, status: 503, text: async () => "down" }));
      expect(logged).toEqual(["+256700000002", "+256700000003"]);
    });

    it("keeps the log on a timeout/abort", async () => {
      const logged = await failWith(async () => {
        throw new DOMException("The operation timed out", "TimeoutError");
      });
      expect(logged).toEqual(["+256700000002", "+256700000003"]);
    });

    it("keeps the log on a network error", async () => {
      const logged = await failWith(async () => {
        throw new TypeError("fetch failed");
      });
      expect(logged).toEqual(["+256700000002", "+256700000003"]);
    });

    it("deletes the log when params fail validation before any request", async () => {
      await User.create(farmer("+256700000002", { location: "bad\nplace" }));
      await seedPlaces({ "bad\nplace": "0.8,32.5" }).catch(() => {});
      await seedWeather("0.8,32.5", HEAVY, MONDAY);
      const send = vi.fn(async () => {
        throw Object.assign(new Error("Template parameter must not contain newlines or tabs"), { code: "invalid_params" });
      });
      const out = await runAll(MONDAY, { send });
      expect(out.counts.failed).toBe(1);
      expect(await AlertLog.countDocuments()).toBe(0);
    });
  });

  it("weekly summary parts carry source and date, skip uncorroborated reports, rain carries source", async () => {
    await Market.init();
    await Commodity.create([{ key: "maize", label: "Maize" }, { key: "beans", label: "Beans" }]);
    const mkt = await Market.create({ name: "Owino", region: "Central", district: "Kampala", location: { type: "Point", coordinates: [32.5, 0.8] } });
    const base = { topic: "crop_price", fetchedAt: new Date(MONDAY - 3600_000), validUntil: new Date(MONDAY + 7 * DAY_MS) };
    await IntelRecord.create({
      ...base, item: "maize", place: `market:${mkt._id}`, market: mkt._id, payload: { price: 1150, unit: "kg", currency: "UGX", priceType: "retail" },
      source: "WFP", observedAt: new Date("2026-12-15T10:00:00Z"), origin: "scheduled",
    });
    await IntelRecord.create({
      ...base, item: "beans", place: `market:${mkt._id}`, market: mkt._id, payload: { price: 3000, unit: "kg", currency: "UGX", priceType: "retail" },
      source: "coordinator", observedAt: new Date("2026-12-16T10:00:00Z"), origin: "reported", corroborated: false,
    });
    await User.create(farmer("+256700000002", { location: "Luwero", crops: ["maize", "beans"], intelPrefs: { weekly: true } }));
    await seedWeather("0.8,32.5", [2, 2, 2, 2, 2, 2, 2], MONDAY);
    const send = vi.fn(async () => {});
    await runAll(MONDAY, { send });
    const weekly = send.mock.calls.map((c) => c[0]).find((m) => m.name === "agribridge_weekly_summary");
    expect(weekly.params[1]).toBe("Maize 1,150/kg at Owino (WFP, 15 Dec) · Rain next 7 days: 14 mm (Open-Meteo)");
  });

  describe("price alerts", () => {

    it("a price move line carries source and observation date", async () => {
      await seedMoves(new Date("2026-12-15T10:00:00Z"));
      const send = vi.fn(async () => {});
      await runAll(MONDAY, { send });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0].params[1]).toBe("Maize 1,200/kg at Owino, up 20% (WFP/HDX, 15 Dec)");
    });

    it("does not alert on a move observed months ago, even if just fetched", async () => {
      await seedMoves(new Date("2026-09-15T10:00:00Z"));
      const send = vi.fn(async () => {});
      await runAll(MONDAY, { send });
      expect(send).not.toHaveBeenCalled();
    });
  });

  describe("repeats", () => {
    const WEDNESDAY = Date.parse("2026-12-23T06:00:00Z");

    it("does not repeat a heavy-rain warning for the same day, and sends a new one", async () => {
      await User.create(farmer("+256700000002", { location: "Luwero" }));
      const send = vi.fn(async () => {});
      await seedWeather("0.8,32.5", [0, 0, 40, 0, 0, 0, 0], MONDAY); // rain Wed 23 Dec
      await runAll(MONDAY, { send });
      expect(send).toHaveBeenCalledTimes(1);
      expect((await AlertLog.findOne().lean()).keys).toEqual(["rain:0.8,32.5:2026-12-23"]);

      await seedWeather("0.8,32.5", [0, 40, 0, 0, 0, 0, 0], TUESDAY, "2026-12-22"); // still Wed 23 Dec
      const out = await runAll(TUESDAY, { send });
      expect(send).toHaveBeenCalledTimes(1);
      expect(out.counts).toMatchObject({ sent: 0, skipped: 1, repeats: 1 });
      expect(await AlertLog.countDocuments({ day: "2026-12-22" })).toBe(0); // no log for a day with no send

      await seedWeather("0.8,32.5", [0, 45, 0, 0, 0, 0, 0], WEDNESDAY, "2026-12-23"); // now Thu 24 Dec
      await runAll(WEDNESDAY, { send });
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1][0].params[1]).toMatch(/^Heavy rain Thu/);
    });

    it("sends a price move once, and again when a new observation moves", async () => {
      await seedMoves(new Date("2026-12-15T10:00:00Z"));
      const send = vi.fn(async () => {});
      await runAll(MONDAY, { send });
      await runAll(TUESDAY, { send });
      expect(send).toHaveBeenCalledTimes(1);

      await seedMoves(new Date("2026-12-22T10:00:00Z"), { prices: [1500] }); // +25 % on the 15 Dec price
      await runAll(WEDNESDAY, { send });
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1][0].params[1]).toBe("Maize 1,500/kg at Owino, up 25% (WFP/HDX, 22 Dec)");
    });

    it("forgets keys after 30 days", async () => {
      const user = await User.create(farmer("+256700000002", { location: "Luwero" }));
      await seedWeather("0.8,32.5", HEAVY, MONDAY);
      const key = "rain:0.8,32.5:2026-12-22";
      await AlertLog.create({ user: user._id, day: "2026-11-22", kind: "alert", keys: [key], lines: ["x"] }); // 29 days ago
      const send = vi.fn(async () => {});
      await runAll(MONDAY, { send });
      expect(send).not.toHaveBeenCalled();

      await AlertLog.updateOne({ day: "2026-11-22" }, { $set: { day: "2026-11-20" } }); // 31 days ago
      await runAll(MONDAY, { send });
      expect(send).toHaveBeenCalledTimes(1);
    });

    it("caps a farm update at 4 lines, weather first; the rest go the next day", async () => {
      const items = ["maize", "beans", "sorghum", "cassava", "rice"];
      await seedMoves(new Date("2026-12-15T10:00:00Z"), { items });
      await seedWeather("0.8,32.5", HEAVY, MONDAY);
      const send = vi.fn(async () => {});
      await runAll(MONDAY, { send });
      const first = send.mock.calls[0][0].params[1].split(" · ");
      expect(first).toHaveLength(4);
      expect(first[0]).toMatch(/^Heavy rain/);
      const log = await AlertLog.findOne({ day: "2026-12-21" }).lean();
      expect(log.keys).toHaveLength(4);
      expect(log.lines).toEqual(first);

      await runAll(TUESDAY, { send });
      const second = send.mock.calls[1][0].params[1].split(" · ");
      expect(second).toHaveLength(2);
      expect(second.every((l) => !first.includes(l))).toBe(true);
    });

    it("after LESS (priceAlerts off) sends weather warnings only", async () => {
      await seedMoves(new Date("2026-12-15T10:00:00Z"), { user: { intelPrefs: { priceAlerts: false } } });
      const send = vi.fn(async () => {});
      await runAll(MONDAY, { send });
      expect(send).not.toHaveBeenCalled();

      await seedWeather("0.8,32.5", HEAVY, TUESDAY, "2026-12-22");
      await runAll(TUESDAY, { send });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0].params[1]).toMatch(/^Heavy rain [^·]*$/);
    });
  });

  it("rain total counts only days from today (EAT) onward", async () => {
    await User.create(farmer("+256700000002", { location: "Luwero", intelPrefs: { weekly: true } }));
    await seedWeather("0.8,32.5", [50, 2, 2, 2, 2, 2, 2], MONDAY, "2026-12-20"); // Sunday's 50 mm is past
    const send = vi.fn(async () => {});
    await runAll(MONDAY, { send });
    const weekly = send.mock.calls.map((c) => c[0]).find((m) => m.name === "agribridge_weekly_summary");
    expect(weekly.params[1]).toBe("Rain next 7 days: 12 mm (Open-Meteo)");
  });

  it("falls back to a readable label when no Commodity doc exists", async () => {
    await User.create(farmer("+256700000002", { location: "Luwero", crops: ["finger_millet"], intelPrefs: { weekly: true } }));
    await IntelRecord.create({
      topic: "crop_price", item: "finger_millet", place: "district:luwero", payload: { price: 2000, unit: "kg", currency: "UGX", priceType: "retail" },
      source: "WFP", observedAt: new Date("2026-12-15T10:00:00Z"), origin: "scheduled",
      fetchedAt: new Date(MONDAY - 3600_000), validUntil: new Date(MONDAY + 7 * DAY_MS),
    });
    const send = vi.fn(async () => {});
    await runAll(MONDAY, { send });
    const weekly = send.mock.calls.map((c) => c[0]).find((m) => m.name === "agribridge_weekly_summary");
    expect(weekly.params[1]).toContain("Finger millet 2,000/kg");
    expect(weekly.params[1]).not.toContain("undefined");
  });

  it("returns early when the step time budget is spent, and the next step continues", async () => {
    await User.create(Array.from({ length: 3 }, (_, i) => farmer(`+25670000020${i}`, { location: "Luwero" })));
    await seedWeather("0.8,32.5", HEAVY, MONDAY);
    const send = vi.fn(async () => {});
    let t = MONDAY;
    const now = () => (t += 1000);
    const deps = { send, stepBudgetMs: 500 };
    const first = await alertsJob.step(null, { now, deps });
    expect(first.done).toBe(false);
    expect(first.counts.users).toBe(1);
    const firstUser = await User.findOne({ phoneE164: "+256700000200" }).lean();
    expect(first.cursor.lastUserId).toBe(String(firstUser._id));
    const second = await alertsJob.step(first.cursor, { now, deps });
    expect(second.counts.users).toBe(1);
    expect(second.done).toBe(false);
    let cursor = second.cursor;
    for (let i = 0; i < 5; i++) {
      const r = await alertsJob.step(cursor, { now, deps });
      cursor = r.cursor;
      if (r.done) break;
    }
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("falls back to 'your area' for a farmer with no resolvable place and sends no weather", async () => {
    await User.create(farmer("+256700000002", {}));
    const send = vi.fn(async () => {});
    const out = await runAll(MONDAY, { send });
    expect(send).not.toHaveBeenCalled();
    expect(out.counts.skipped).toBe(1);
  });

  it("pages through more than 50 users with the cursor", async () => {
    await User.create(Array.from({ length: 55 }, (_, i) => farmer(`+2567000100${String(i).padStart(2, "0")}`, { location: "Luwero" })));
    await seedWeather("0.8,32.5", HEAVY, MONDAY);
    const send = vi.fn(async () => {});
    const first = await alertsJob.step(null, { now: () => MONDAY, deps: { send } });
    expect(first.done).toBe(false);
    expect(first.counts.users).toBe(50);
    const second = await alertsJob.step(first.cursor, { now: () => MONDAY, deps: { send } });
    expect(second.done).toBe(true);
    expect(second.counts.users).toBe(5);
    expect(send).toHaveBeenCalledTimes(55);
  });
});

describe("template params", () => {
  it("builds alert and weekly params", () => {
    expect(intelAlertParams({ placeName: "Luwero", alerts: [{ line: "A." }, { line: "B." }] })).toEqual(["Luwero", "A. · B."]);
    expect(weeklyIntelParams({ placeName: "Luwero", summary: "S" })).toEqual(["Luwero", "S"]);
  });
});

describe("metaProvider.sendTemplate", () => {
  const saved = { id: process.env.META_PHONE_NUMBER_ID, tok: process.env.META_ACCESS_TOKEN };
  beforeEach(() => {
    process.env.META_PHONE_NUMBER_ID = "123";
    process.env.META_ACCESS_TOKEN = "tok";
  });
  afterEach(() => {
    vi.restoreAllMocks();
    for (const [k, v] of [["META_PHONE_NUMBER_ID", saved.id], ["META_ACCESS_TOKEN", saved.tok]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("rejects newline, tab and empty params without calling fetch", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    await expect(metaProvider.sendTemplate({ to: "+256700000002", name: "t", params: ["a\nb"] })).rejects.toMatchObject({ code: "invalid_params" });
    await expect(metaProvider.sendTemplate({ to: "+256700000002", name: "t", params: ["a\tb"] })).rejects.toThrow();
    await expect(metaProvider.sendTemplate({ to: "+256700000002", name: "t", params: ["ok", " "] })).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });

  it("posts the template payload", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    await metaProvider.sendTemplate({ to: "+256700000002", name: "agribridge_farm_update", params: ["Luwero", "Heavy rain"], lang: "en" });
    const [url, init] = spy.mock.calls[0];
    expect(url).toMatch(/\/123\/messages$/);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body)).toEqual({
      messaging_product: "whatsapp",
      to: "256700000002",
      type: "template",
      template: {
        name: "agribridge_farm_update",
        language: { code: "en" },
        components: [{ type: "body", parameters: [{ type: "text", text: "Luwero" }, { type: "text", text: "Heavy rain" }] }],
      },
    });
  });

  it("throws on a non-ok response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: false, status: 400, text: async () => "bad" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(metaProvider.sendTemplate({ to: "+256700000002", name: "t", params: ["a"] })).rejects.toMatchObject({ status: 400 });
  });
});
