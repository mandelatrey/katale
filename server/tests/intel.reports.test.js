import { describe, it, expect, beforeEach } from "vitest";
import User from "../models/User.js";
import Input from "../models/Input.js";
import Commodity from "../models/Commodity.js";
import IntelRecord from "../models/IntelRecord.js";
import { parseReport, recordReport, confirmReport } from "../intel/reports.js";
import { route } from "../whatsapp/router.js";
import { formatReply } from "../whatsapp/formatter.js";
import { classifyIntent } from "../whatsapp/intents/classify.js";
import { seedPlaces } from "./helpers/intel.js";
import { hasMongo } from "./setup.js";

const DAY = 24 * 60 * 60 * 1000;

describe("parseReport", () => {
  it("parses the documented shapes", () => {
    const want = { itemText: "DAP", unit: "50 kg", price: 165000, placeText: "Luwero" };
    expect(parseReport("DAP 50kg 165000 Luwero")).toEqual(want);
    expect(parseReport("DAP 50 kg 165,000 Luwero")).toEqual(want);
    expect(parseReport("DAP 50kg UGX 165000 Luwero")).toEqual(want);
    expect(parseReport("dap 50kg ugx165,000 Luwero")).toEqual({ ...want, itemText: "dap" });
  });
  it("normalises units and keeps multi-word items and places", () => {
    expect(parseReport("Roundup 1L 28000 Mbarara")).toMatchObject({ unit: "1 l" });
    expect(parseReport("Roundup 1 L 28000 Mbarara")).toMatchObject({ unit: "1 l" });
    expect(parseReport("NPK 17-17-17 50kg 150000 Kampala Central")).toMatchObject({
      itemText: "NPK 17-17-17",
      placeText: "Kampala Central",
    });
    expect(parseReport("Seed maize 2kg 12000 Gulu")).toMatchObject({ itemText: "Seed maize", unit: "2 kg" });
  });
  it("rejects non-reports, bag without a quantity, and bad prices", () => {
    expect(parseReport("maize price?")).toBeNull();
    expect(parseReport("DAP bag 165000 Luwero")).toBeNull();
    expect(parseReport("DAP 50kg Luwero")).toBeNull();
    expect(parseReport("DAP 0kg 165000 Luwero")).toBeNull();
    expect(parseReport("")).toBeNull();
    expect(parseReport(undefined)).toBeNull();
  });
  it("is picked up by the keyword classifier", () => {
    expect(classifyIntent("DAP 50kg 165000 Luwero").intent).toBe("report_price");
    expect(classifyIntent("maize price?").intent).toBe("price_check");
  });
});

async function setup() {
  await seedPlaces({ luwero: "0.8,32.5" });
  await Input.create([
    { key: "dap", label: "DAP", category: "fertilizer" },
    { key: "npk_17_17_17", label: "NPK 17-17-17", category: "fertilizer" },
  ]);
  await Commodity.create({ key: "maize", label: "Maize" });
  const mk = (n, role) => User.create({ name: `${role} ${n}`, phoneE164: `+25677000000${n}`, role });
  return {
    c1: await mk(1, "coordinator"),
    c2: await mk(2, "coordinator"),
    farmer: await mk(3, "farmer"),
    staff: await mk(4, "staff"),
  };
}

describe("coordinator price reports", () => {
  let u;
  beforeEach(async () => {
    if (hasMongo()) u = await setup();
  });
  const report = (user, text) => recordReport({ parsed: parseReport(text), user });

  it("records an input report as uncorroborated and labelled", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const rec = await report(u.c1, "DAP 50kg 165000 Luwero");
    expect(rec.corroborated).toBe(false);
    expect(rec).toMatchObject({
      topic: "input_price",
      item: "dap",
      place: "district:luwero",
      district: "luwero",
      origin: "reported",
      source: "Coordinator report",
      itemLabel: "DAP",
      payload: { price: 165000, unit: "50 kg", currency: "UGX", priceType: "retail" },
    });
    expect(String(rec.reportedBy)).toBe(String(u.c1._id));
  });

  it("resolves inputs with normalised spacing and commodities second", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    expect(await report(u.c1, "npk 17-17-17 50kg 150000 Luwero")).toMatchObject({ item: "npk_17_17_17" });
    expect(await report(u.c1, "Maize 1kg 1200 Luwero")).toMatchObject({ topic: "crop_price", item: "maize" });
  });

  it("rejects unknown items and places with 400", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await expect(report(u.c1, "Unobtainium 1kg 10 Luwero")).rejects.toMatchObject({ status: 400, message: "Unknown item" });
    await expect(report(u.c1, "DAP 50kg 165000 Nowhereville")).rejects.toMatchObject({ status: 400, message: "Unknown place" });
    expect(await IntelRecord.countDocuments()).toBe(0);
  });

  it("corroborates when a different coordinator is within 15%", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await report(u.c1, "DAP 50kg 165000 Luwero");
    const second = await report(u.c2, "DAP 50kg 170000 Luwero");
    expect(second.corroborated).toBe(true);
    expect(await IntelRecord.countDocuments({ corroborated: true })).toBe(2);
  });

  it("does not corroborate the same coordinator, big gaps, other units, or old reports", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await report(u.c1, "DAP 50kg 165000 Luwero");
    expect((await report(u.c1, "DAP 50kg 165000 Luwero")).corroborated).toBe(false);
    expect((await report(u.c2, "DAP 50kg 200000 Luwero")).corroborated).toBe(false);
    expect((await report(u.c2, "DAP 25kg 165000 Luwero")).corroborated).toBe(false);
    await IntelRecord.updateMany({}, { $set: { observedAt: new Date(Date.now() - 15 * DAY) } });
    expect((await report(u.c2, "DAP 50kg 165000 Luwero")).corroborated).toBe(false);
    expect(await IntelRecord.countDocuments({ corroborated: true })).toBe(0);
  });

  it("confirmReport: staff confirm, coordinator 403, unknown id 404", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const rec = await report(u.c1, "DAP 50kg 165000 Luwero");
    await expect(confirmReport(rec._id, u.c2)).rejects.toMatchObject({ status: 403 });
    await expect(confirmReport("507f1f77bcf86cd799439011", u.staff)).rejects.toMatchObject({ status: 404 });
    await expect(confirmReport("nope", u.staff)).rejects.toMatchObject({ status: 404 });
    expect((await confirmReport(rec._id, u.staff)).corroborated).toBe(true);
  });

  it("router: coordinator gets the exact reply", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const ok = await route({ message: { text: "DAP 50kg 165000 Luwero" }, user: u.c1, session: null, actor: {} });
    expect(formatReply(ok)).toBe(
      'Thanks. Recorded DAP 50 kg at 165,000 in Luwero. It shows as "reported" until confirmed.',
    );
  });

  it("router: a farmer's or unknown-item report-shaped message is not recorded", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const farmer = await route({ message: { text: "DAP 50kg 165000 Luwero" }, user: u.farmer, session: null, actor: {} });
    expect(farmer.kind).toBe("unknown");
    const sold = await route({ message: { text: "sold 50kg 20000 in Kampala" }, user: u.c1, session: null, actor: {} });
    expect(sold.kind).toBe("unknown");
    expect(await IntelRecord.countDocuments()).toBe(0);
  });

  it("router: 'what's the price of maize 1kg 1200 Kampala' is a price question for everyone", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const text = "what's the price of maize 1kg 1200 Kampala";
    expect(classifyIntent(text).intent).toBe("price_check");
    for (const user of [u.c1, u.farmer]) {
      const r = await route({ message: { text }, user, session: null, actor: {} });
      // Handled as price_check (its extractor asks which commodity for this phrasing), not recorded.
      expect(r.kind).toBe("prompt_commodity");
    }
    expect(await IntelRecord.countDocuments()).toBe(0);
  });

  it("router: keyword path handles a staff report; unknown place is explained", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const via = await route({ message: { text: "DAP 50kg 165000 Luwero" }, user: u.staff, session: null, actor: {} });
    expect(via.kind).toBe("report_recorded");
    const bad = await route({ message: { text: "DAP 50kg 165000 Nowhereville" }, user: u.c1, session: null, actor: {} });
    expect(formatReply(bad)).toBe('I couldn\'t find "Nowhereville". Try the district name, e.g. *Luwero*.');
  });
});
