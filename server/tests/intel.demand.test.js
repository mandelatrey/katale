import { describe, it, expect, vi } from "vitest";
import User from "../models/User.js";
import Commodity from "../models/Commodity.js";
import FarmerNetwork from "../models/FarmerNetwork.js";
import Place from "../models/Place.js";
import { buildDemand } from "../intel/demand.js";
import { farmerProfile, networkProfile } from "../intel/profiles.js";
import { cropKeyFor, CROP_INPUTS, INPUT_META } from "../intel/cropInputs.js";
import { seedPlaces, farmer } from "./helpers/intel.js";
import { hasMongo } from "./setup.js";

const noFetch = () => {
  throw new Error("network must not be used");
};

describe("cropInputs", () => {
  it("maps labels to keys and every input has seed metadata", () => {
    const cs = [{ key: "maize", label: "Maize" }, { key: "irish_potatoes", label: "Irish Potatoes" }];
    expect(cropKeyFor("  MAIZE ", cs)).toBe("maize");
    expect(cropKeyFor("irish potatoes", cs)).toBe("irish_potatoes");
    expect(cropKeyFor("cassava", cs)).toBeNull();
    for (const list of Object.values(CROP_INPUTS)) for (const i of list) expect(INPUT_META[i]).toBeTruthy();
  });
});

describe("demand", () => {
  it("batches farmers and networks into unique cells and items", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await seedPlaces({ luwero: "0.8,32.5", masaka: "-0.3,31.7" });
    await Commodity.create([{ key: "maize", label: "Maize" }, { key: "beans", label: "Beans" }]);
    await FarmerNetwork.create({
      name: "N1", location: "Luwero", crops: [{ crop: "Maize" }],
      contact: { name: "C", phoneE164: "+256700000001" },
    });
    await User.create([
      farmer("+256700000002", { location: "Luwero", crops: ["maize"] }),
      farmer("+256700000003", { location: "Masaka", crops: ["beans"] }),
      farmer("+256700000004", { location: "Masaka", optedIn: false, crops: ["coffee"] }),
      farmer("+256700000005", { location: "Masaka", crops: ["coffee"], active: false }),
      farmer("+256700000006", { location: "Masaka", crops: ["coffee"], blocked: true }),
    ]);
    const d = await buildDemand({ fetchImpl: noFetch });
    expect([...d.cells.keys()].sort()).toEqual(["-0.3,31.7", "0.8,32.5"]);
    expect(d.cells.get("0.8,32.5")).toEqual({ lat: 0.8, lng: 32.5 });
    expect([...d.crops].sort()).toEqual(["beans", "maize"]);
    expect(d.inputs.has("dap")).toBe(true);
    expect(d.inputs.has("coffee_fungicide")).toBe(false);
    expect(d.unresolved).toEqual([]);
  });

  it("farmerProfile merges own crops with network crops by phone", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await seedPlaces({ luwero: "0.8,32.5" });
    await Commodity.create([{ key: "maize", label: "Maize" }, { key: "beans", label: "Beans" }]);
    const soon = new Date(Date.now() + 5 * 86400000);
    const later = new Date(Date.now() + 60 * 86400000);
    await FarmerNetwork.create([
      {
        name: "N1", location: "Luwero",
        crops: [{ crop: "Maize", readyDate: soon }, { crop: "Beans", readyDate: later }, { crop: "Cassava" }],
        contact: { name: "C", phoneE164: "+256700000009" },
        members: [{ name: "M", phoneE164: "+256700000002" }, { name: "NoPhone" }],
      },
      { name: "Other", location: "Luwero", crops: [{ crop: "Beans" }], contact: { name: "D", phoneE164: "+256700000010" } },
    ]);
    const u = await User.create(farmer("+256700000002", { crops: ["beans"] })); // no own location
    const p = await farmerProfile(u, { fetchImpl: noFetch });
    expect(p.place.cellId).toBe("0.8,32.5");
    expect([...p.crops].sort()).toEqual(["beans", "maize"]);
    expect(p.inputs).toContain("can");
    expect(p.nearHarvest.map((h) => h.crop)).toEqual(["maize"]);
    expect(p.phoneE164).toBe("+256700000002");

    const np = await networkProfile((await FarmerNetwork.findOne({ name: "N1" })).toObject(), { fetchImpl: noFetch });
    expect([...np.crops].sort()).toEqual(["beans", "maize"]); // cassava unmapped, skipped
    expect(np.place.cellId).toBe("0.8,32.5");
  });

  it("unresolvable location lands in unresolved, not in cells", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await Place.create({ text: "nowhereville", status: "not_found" });
    await Commodity.create({ key: "maize", label: "Maize" });
    await FarmerNetwork.create({
      name: "N", location: "Nowhereville", crops: [{ crop: "Maize" }],
      contact: { name: "C", phoneE164: "+256700000001" },
    });
    await User.create(farmer("+256700000002", { location: "Nowhereville", crops: ["maize"] }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = await buildDemand({ fetchImpl: noFetch });
    expect(d.cells.size).toBe(0);
    expect(d.unresolved).toEqual(["Nowhereville"]); // deduplicated
    expect(d.crops.has("maize")).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
