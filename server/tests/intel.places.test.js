import { describe, it, expect, vi } from "vitest";
import { cellId, cellCenter } from "../intel/cells.js";
import { resolvePlace } from "../intel/places.js";
import { INTEL_CONFIG, VALIDITY_MS } from "../intel/config.js";
import Place from "../models/Place.js";
import { okJson } from "./helpers/http.js";
import { hasMongo } from "./setup.js";

describe("cells", () => {
  it("cellId rounds to 0.1°", () => {
    expect(cellId(0.3476, 32.5825)).toBe("0.3,32.6");
    expect(cellId(-0.05, 30.04)).toBe("-0.1,30.0");
    expect(cellCenter("0.3,32.6")).toEqual({ lat: 0.3, lng: 32.6 });
  });
});

describe("config", () => {
  it("exposes thresholds and validity windows", () => {
    expect(INTEL_CONFIG.heavyRainMmPerDay).toBe(30);
    expect(INTEL_CONFIG.heavyRainWithinDays).toBe(3);
    expect(INTEL_CONFIG.drySpellMm).toBe(2);
    expect(INTEL_CONFIG.drySpellDays).toBe(7);
    expect(INTEL_CONFIG.growingMonths).toEqual([3, 4, 5, 9, 10, 11]);
    expect(INTEL_CONFIG.priceMovePct).toBe(10);
    expect(INTEL_CONFIG.harvestWithinDays).toBe(14);
    expect(INTEL_CONFIG.harvestPriceAvgWeeks).toBe(8);
    expect(INTEL_CONFIG.harvestPriceMinPct).toBe(100);
    expect(INTEL_CONFIG.dailySendCap).toBe(500);
    expect(INTEL_CONFIG.cellDecimals).toBe(1);
    expect(INTEL_CONFIG.weatherPruneDays).toBe(30);
    const h = 3600 * 1000;
    expect(VALIDITY_MS).toEqual({
      weather: 24 * h,
      crop_price: 14 * 24 * h,
      input_price: 45 * 24 * h,
    });
  });
});

describe("resolvePlace", () => {
  it("geocodes once and caches", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const fetchImpl = vi.fn().mockResolvedValue(
      okJson({
        results: [
          { latitude: 0.8, longitude: 32.5, admin2: "Luwero", country_code: "UG" },
        ],
      }),
    );
    const a = await resolvePlace("  Luwero ", { fetchImpl });
    const b = await resolvePlace("luwero", { fetchImpl });
    expect(a.cellId).toBe("0.8,32.5");
    expect(a.district).toBe("Luwero");
    expect(a.country).toBe("UG");
    expect(b.cellId).toBe("0.8,32.5");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toContain("countryCode=UG");
  });

  it("returns null for unknown places and caches the miss", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const fetchImpl = vi.fn().mockResolvedValue(okJson({}));
    expect(await resolvePlace("Xyzzyville", { fetchImpl })).toBeNull();
    expect(await resolvePlace("xyzzyville", { fetchImpl })).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const doc = await Place.findOne({ text: "xyzzyville" });
    expect(doc.status).toBe("not_found");
  });

  it("retries with the last comma segment when the full text has no result", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(okJson({}))
      .mockResolvedValueOnce(
        okJson({
          results: [{ latitude: 0.3476, longitude: 32.5825, admin2: "Kampala" }],
        }),
      );
    const p = await resolvePlace("Kalerwe, Kampala", { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][0]).toMatch(/name=kampala&/i);
    expect(p.cellId).toBe("0.3,32.6");
    expect(p.text).toBe("kalerwe, kampala");
  });

  it("does not retry when the text has no comma", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const fetchImpl = vi.fn().mockResolvedValue(okJson({}));
    await resolvePlace("Nowhere", { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("returns null without caching on network errors, with a timeout and one log line each", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const thrower = vi.fn().mockRejectedValue(new Error("boom"));
    expect(await resolvePlace("Gulu", { fetchImpl: thrower })).toBeNull();
    expect(thrower.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/geocod.*boom/i);
    const notOk = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    expect(await resolvePlace("Gulu", { fetchImpl: notOk })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[1][0]).toMatch(/503/);
    warn.mockRestore();
    expect(await Place.countDocuments()).toBe(0);
    const good = vi.fn().mockResolvedValue(
      okJson({ results: [{ latitude: 2.77, longitude: 32.3, admin1: "Northern" }] }),
    );
    const p = await resolvePlace("Gulu", { fetchImpl: good });
    expect(p.district).toBe("Northern");
  });

  it("returns null for blank text without fetching", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const fetchImpl = vi.fn();
    expect(await resolvePlace("   ", { fetchImpl })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
