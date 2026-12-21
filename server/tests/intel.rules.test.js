import { describe, it, expect } from "vitest";
import { evaluateAlerts, capAlerts } from "../intel/rules.js";
import { formatNumber } from "../intel/format.js";

const OCT = new Date("2026-10-05T06:00:00Z");
const JUL = new Date("2026-07-05T06:00:00Z");
const mkDays = (rains, start = "2026-10-05") =>
  rains.map((rainMm, i) => ({
    date: new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10),
    rainMm, rainProb: 50, tMin: 15, tMax: 27, windMax: 10,
  }));
const dry7 = [0, 0, 0, 0, 0, 0, 0];
const price = (o = {}) => ({
  item: "maize", label: "Maize", price: 1150, unit: "kg", currency: "UGX", priceType: "retail",
  market: { id: "k", name: "Kalerwe", district: "Kampala" }, source: "WFP", asOf: new Date("2026-10-02T22:00:00Z"),
  fresh: true, reported: false, corroborated: null, changePct: null, avg8w: null, ...o,
});
const run = (o) => evaluateAlerts({ forecast: null, prices: [], nearHarvest: [], today: OCT, cellId: "0.8,32.5", ...o });
const kinds = (a) => a.map((x) => x.kind);

describe("formatNumber", () => {
  it("formats", () => {
    expect(formatNumber(1150)).toBe("1,150");
    expect(formatNumber(165000)).toBe("165,000");
    expect(formatNumber(2.5)).toBe("2.5");
    expect(formatNumber(2)).toBe("2");
    expect(formatNumber(1.234)).toBe("1.23");
    expect(formatNumber(99.999)).toBe("100");
  });
});

describe("heavy_rain", () => {
  it("does not fire at 29.9 mm, fires at 30 mm", () => {
    expect(kinds(run({ forecast: { days: mkDays([29.9, 0, 0, 0, 0, 0, 0]) } }))).not.toContain("heavy_rain");
    const a = run({ forecast: { days: mkDays([0, 30, 0, 0, 0, 0, 0]) } });
    expect(a[0]).toMatchObject({ kind: "heavy_rain", line: "Heavy rain Tue (≈30 mm). Hold off spraying and drying." });
  });
  it("only looks at the first 3 days and names the weekday of the date", () => {
    expect(kinds(run({ forecast: { days: mkDays([0, 0, 0, 40, 0, 0, 0]) } }))).not.toContain("heavy_rain");
    const a = run({ forecast: { days: mkDays([0, 0, 40.4, 0, 0, 0, 0]) } });
    expect(a[0].line).toBe("Heavy rain Wed (≈40 mm). Hold off spraying and drying.");
  });
});

describe("dry_spell", () => {
  it("fires in a growing month when under 2 mm", () => {
    const a = run({ forecast: { days: mkDays([0.5, 0.5, 0.5, 0, 0, 0, 0]) } });
    expect(a).toMatchObject([{ kind: "dry_spell", line: "Dry week ahead (under 2 mm). Plan watering." }]);
  });
  it("does not fire at 2 mm total, in July, or with fewer than 7 days", () => {
    expect(run({ forecast: { days: mkDays([2, 0, 0, 0, 0, 0, 0]) } })).toEqual([]);
    expect(run({ today: JUL, forecast: { days: mkDays(dry7, "2026-07-05") } })).toEqual([]);
    expect(run({ forecast: { days: mkDays([0, 0, 0, 0, 0, 0]) } })).toEqual([]);
  });
  it("uses the EAT month (Aug 31 22:00 UTC is already September)", () => {
    const a = run({ today: new Date("2026-08-31T22:00:00Z"), forecast: { days: mkDays(dry7, "2026-09-01") } });
    expect(kinds(a)).toEqual(["dry_spell"]);
  });
});

describe("price_move", () => {
  it("does not fire at 9.9 %, fires at 10 % with exact line", () => {
    expect(run({ prices: [price({ changePct: 9.9 })] })).toEqual([]);
    expect(run({ prices: [price({ changePct: 10 })] })).toMatchObject([
      { kind: "price_move", line: "Maize 1,150/kg at Kalerwe, up 10% (WFP, 3 Oct)" },
    ]);
  });
  it("handles down moves, label fallback and national input prices", () => {
    const a = run({ prices: [
      price({ changePct: -12.4 }),
      price({ item: "dap_fertilizer", label: undefined, price: 165000, unit: "50 kg", market: null, changePct: 12 }),
    ] });
    expect(a.map((x) => x.line)).toEqual([
      "Maize 1,150/kg at Kalerwe, down 12% (WFP, 3 Oct)",
      "Dap fertilizer 165,000/50 kg nationally, up 12% (WFP, 3 Oct)",
    ]);
  });
  it("ignores null changePct and uncorroborated reports", () => {
    expect(run({ prices: [price({ changePct: null })] })).toEqual([]);
    expect(run({ prices: [price({ changePct: 40, reported: true, corroborated: false })] })).toEqual([]);
    expect(run({ prices: [price({ changePct: 40, reported: true, corroborated: true })] })).toHaveLength(1);
  });
});

describe("price freshness", () => {
  const DAY = 86400000;
  it("price_move fires only while the observation is inside its validity window", () => {
    const at = (days) => new Date(OCT.getTime() - days * DAY);
    expect(run({ prices: [price({ changePct: 20, asOf: at(14) })] })).toHaveLength(1);
    expect(run({ prices: [price({ changePct: 20, asOf: at(15) })] })).toEqual([]);
    expect(run({ prices: [price({ changePct: 20, fresh: false })] })).toEqual([]);
    // Inputs keep 45 days.
    expect(run({ prices: [price({ topic: "input_price", changePct: 20, asOf: at(40) })] })).toHaveLength(1);
    expect(run({ prices: [price({ topic: "input_price", changePct: 20, asOf: at(46) })] })).toEqual([]);
  });
  it("harvest_price needs a fresh observation too", () => {
    const nearHarvest = (asOf) => [{ crop: "maize", readyDate: new Date("2026-10-10T00:00:00Z"), price: price({ avg8w: 1000, asOf }) }];
    expect(run({ nearHarvest: nearHarvest(new Date(OCT.getTime() - 10 * DAY)) })).toHaveLength(1);
    expect(run({ nearHarvest: nearHarvest(new Date(OCT.getTime() - 60 * DAY)) })).toEqual([]);
  });
});

describe("harvest_price", () => {
  const ready = (days) => new Date(Date.parse("2026-10-05T00:00:00Z") + days * 86400000);
  const hp = (days, p = price({ avg8w: 1000 })) => run({ nearHarvest: [{ crop: "maize", readyDate: ready(days), price: p }] });
  it("fires 14 days out, not 15 or in the past", () => {
    expect(hp(14)).toMatchObject([{ kind: "harvest_price", line: "Your maize is ready soon; price at Kalerwe is above its 8-week average (WFP, 3 Oct)" }]);
    expect(hp(15)).toEqual([]);
    expect(hp(0)).toHaveLength(1);
    expect(hp(-1)).toEqual([]);
  });
  it("needs price >= avg8w, an avg8w, and a trusted price", () => {
    expect(hp(5, price({ price: 999, avg8w: 1000 }))).toEqual([]);
    expect(hp(5, price({ price: 1000, avg8w: 1000 }))).toHaveLength(1);
    expect(hp(5, price({ avg8w: null }))).toEqual([]);
    expect(hp(5, null)).toEqual([]);
    expect(hp(5, price({ avg8w: 1000, reported: true, corroborated: false }))).toEqual([]);
  });
  it("says nationally when no market", () => {
    expect(hp(5, price({ avg8w: 1000, market: null }))[0].line)
      .toBe("Your maize is ready soon; price nationally is above its 8-week average (WFP, 3 Oct)");
  });
});

describe("evaluateAlerts", () => {
  it("puts dry_spell before price_move", () => {
    const a = run({ forecast: { days: mkDays(dry7) }, prices: [price({ changePct: 20 })] });
    expect(kinds(a)).toEqual(["dry_spell", "price_move"]);
  });
  it("null forecast does not throw and yields no weather alerts", () => {
    expect(() => run({ forecast: null })).not.toThrow();
    expect(run({ forecast: null })).toEqual([]);
  });
  it("orders weather, then price_move, then harvest_price (heavy rain and dry spell cannot co-occur)", () => {
    const a = run({
      forecast: { days: mkDays([31, 0, 0, 0, 0, 0, 0]) },
      prices: [price({ changePct: 20 })],
      nearHarvest: [{ crop: "maize", readyDate: new Date("2026-10-10T00:00:00Z"), price: price({ avg8w: 1 }) }],
    });
    expect(kinds(a)).toEqual(["heavy_rain", "price_move", "harvest_price"]);
  });
});

describe("alert keys", () => {
  it("change only when the underlying data changes", () => {
    const rain = run({ forecast: { days: mkDays([0, 0, 40, 0, 0, 0, 0]) } });
    expect(rain[0].key).toBe("rain:0.8,32.5:2026-10-07");
    // The same Wednesday rain seen from Tuesday's forecast has the same key.
    expect(run({ today: new Date("2026-10-06T06:00:00Z"), forecast: { days: mkDays([0, 40, 0, 0, 0, 0, 0], "2026-10-06") } })[0].key)
      .toBe("rain:0.8,32.5:2026-10-07");

    // Dry spell: ISO week of the window's first day (2026-10-05 is a Monday, week 41).
    expect(run({ forecast: { days: mkDays(dry7) } })[0].key).toBe("dry:0.8,32.5:2026-W41");
    expect(run({ today: new Date("2026-10-11T06:00:00Z"), forecast: { days: mkDays(dry7, "2026-10-11") } })[0].key)
      .toBe("dry:0.8,32.5:2026-W41");
    expect(run({ today: new Date("2026-10-12T06:00:00Z"), forecast: { days: mkDays(dry7, "2026-10-12") } })[0].key)
      .toBe("dry:0.8,32.5:2026-W42");

    expect(run({ prices: [price({ changePct: 20 })] })[0].key).toBe("price:maize:kg:retail:2026-10-03");
    expect(run({ nearHarvest: [{ crop: "maize", readyDate: new Date("2026-10-10T00:00:00Z"), price: price({ avg8w: 1 }) }] })[0].key)
      .toBe("harvest:maize:2026-10-10");
    expect(run({ nearHarvest: [{ crop: "maize", readyDate: "2026-10-10", price: price({ avg8w: 1 }) }] })[0].key)
      .toBe("harvest:maize:2026-10-10");
  });

  it("ISO week uses the ISO year at a year boundary", () => {
    // 2027-01-01 is a Friday in ISO week 53 of 2026. (`today` is in October so the growing-month check passes.)
    const a = evaluateAlerts({ forecast: { days: mkDays(dry7, "2027-01-01") }, today: OCT, cellId: "c" });
    expect(a[0].key).toBe("dry:c:2026-W53");
  });
});

describe("capAlerts", () => {
  const a = (kind, n, len = 10) => ({ kind, key: `${kind}:${n}`, line: `${kind}${n}`.padEnd(len, "x") });
  it("keeps at most 4 lines, highest priority first", () => {
    const out = capAlerts([a("harvest_price", 1), a("price_move", 1), a("price_move", 2), a("dry_spell", 1), a("price_move", 3), a("heavy_rain", 1)]);
    expect(out.map((x) => x.key)).toEqual(["heavy_rain:1", "dry_spell:1", "price_move:1", "price_move:2"]);
  });
  it("trims at a line boundary so the joined text stays within 900 characters", () => {
    const out = capAlerts([a("heavy_rain", 1, 400), a("price_move", 1, 400), a("price_move", 2, 400)]);
    expect(out.map((x) => x.key)).toEqual(["heavy_rain:1", "price_move:1"]);
    expect(out.map((x) => x.line).join(" · ").length).toBeLessThanOrEqual(900);
    expect(capAlerts([a("heavy_rain", 1, 901)])).toEqual([]);
    expect(capAlerts([])).toEqual([]);
  });
});
