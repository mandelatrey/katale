// Demo data for the network intel card, so it can be seen without outside
// sources: npm run seed && npm run seed:inputs && npm run seed:intel-demo
// Idempotent: records and job runs it wrote (source "demo" / counts.demo) are
// replaced on every run. Never calls the geocoder. Refuses an Atlas URI
// unless FORCE_SEED=1 (same guard as the other seed scripts).
//
// Only touches its own demo data: the two "Demo: ..." networks, Places for
// their "(demo)" location texts (insert-only), and a demo market per network
// placed 0.5 deg north of the district centre so demo weather and crop prices
// never share a cell or market with real data. Two things are NOT isolated:
// input prices are national (country:UG), and the "done" job runs feed the
// freshness footer, so on a DB with real data the demo ones are newer. Use a
// dev database.
import "dotenv/config";
import mongoose from "mongoose";
import FarmerNetwork from "../models/FarmerNetwork.js";
import Market from "../models/Market.js";
import Place from "../models/Place.js";
import IntelRecord from "../models/IntelRecord.js";
import JobRun from "../models/JobRun.js";
import Commodity from "../models/Commodity.js";
import { networkProfile } from "../intel/profiles.js";
import { cellId } from "../intel/cells.js";
import { saveRecords } from "../intel/store.js";
import { JOB_ORDER } from "../jobs/index.js";
import { assertNotProd } from "../lib/seedGuard.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
const SOURCE = "demo";

// Approximate district centres. Anything else falls back to Kampala.
// Demo places are shifted north by DEMO_LAT_OFFSET so their weather cell is
// never a real one.
const DEMO_LAT_OFFSET = 0.5;
const DISTRICTS = {
  kampala: { district: "Kampala", lat: 0.3476, lng: 32.5825 },
  wakiso: { district: "Wakiso", lat: 0.4044, lng: 32.4594 },
  luwero: { district: "Luwero", lat: 0.8491, lng: 32.4731 },
  masaka: { district: "Masaka", lat: -0.3136, lng: 31.7413 },
  mbarara: { district: "Mbarara", lat: -0.6072, lng: 30.6545 },
  jinja: { district: "Jinja", lat: 0.4244, lng: 33.2042 },
  mbale: { district: "Mbale", lat: 1.0821, lng: 34.1751 },
  gulu: { district: "Gulu", lat: 2.7746, lng: 32.299 },
  lira: { district: "Lira", lat: 2.2499, lng: 32.8998 },
  arua: { district: "Arua", lat: 3.0201, lng: 30.9111 },
  hoima: { district: "Hoima", lat: 1.4356, lng: 31.3524 },
  kabale: { district: "Kabale", lat: -1.2486, lng: 29.9899 },
  kasese: { district: "Kasese", lat: 0.1833, lng: 30.0833 },
  soroti: { district: "Soroti", lat: 1.7147, lng: 33.6111 },
};

const DEMO_NETWORKS = [
  {
    name: "Demo: Luwero Maize & Beans Growers",
    location: "Luwero (demo)",
    contact: { name: "Demo Coordinator", phoneE164: "+256700000101", role: "Chairperson" },
    crops: [{ crop: "Maize", daysToReady: 9 }, { crop: "Beans", daysToReady: 16 }, { crop: "Coffee" }],
  },
  {
    name: "Demo: Masaka Coffee & Matooke Farmers",
    location: "Masaka (demo)",
    contact: { name: "Demo Coordinator 2", phoneE164: "+256700000102", role: "Secretary" },
    crops: [{ crop: "Coffee", daysToReady: 12 }, { crop: "Matooke" }, { crop: "Maize" }],
  },
];

// Crops priced only by a coordinator report (uncorroborated), not by a market.
// priceFor falls back to the district report when a crop has no market record.
const REPORTED_CROPS = new Set(["matooke"]);

// [price today, unit, change vs a week earlier in %]
const CROP_PRICES = {
  maize: [1150, "kg", +10.5],
  beans: [3400, "kg", -5.6],
  coffee: [6800, "kg", +3],
  matooke: [28000, "bunch", +7.7],
  irish_potatoes: [1900, "kg", -4],
};
const INPUT_PRICES = {
  dap: [185000, "50 kg bag", +2.8],
  can: [118000, "50 kg bag", 0],
  urea: [132000, "50 kg bag", -3.7],
  npk_17_17_17: [176000, "50 kg bag", +1.5],
  fall_armyworm_pesticide: [38000, "litre", +5],
  bean_fungicide: [24000, "litre", 0],
  coffee_fungicide: [42000, "litre", +4],
  banana_weevil_pesticide: [31000, "litre", 0],
  potato_fungicide: [27000, "litre", +2],
};

const eatDate = (t) => new Date(t + EAT_OFFSET_MS).toISOString().slice(0, 10);

function demoForecast(now) {
  const rain = [2, 34, 12, 0, 6, 1, 0];
  const prob = [30, 95, 70, 10, 40, 20, 5];
  return {
    days: rain.map((rainMm, i) => ({
      date: eatDate(now + i * DAY_MS),
      rainMm,
      rainProb: prob[i],
      tMin: 16 + (i % 3),
      tMax: 26 + ((i * 2) % 5),
      windMax: 12 + i,
    })),
  };
}

async function ensurePlace(text) {
  const key = text.trim().toLowerCase();
  const hit = Object.entries(DISTRICTS).find(([name]) => key.includes(name))?.[1] ?? DISTRICTS.kampala;
  const lat = hit.lat + DEMO_LAT_OFFSET;
  // Insert-only: an existing Place is never modified.
  return Place.findOneAndUpdate(
    { text: key },
    {
      $setOnInsert: {
        text: key, status: "ok", lat, lng: hit.lng, district: hit.district, country: "UG",
        cellId: cellId(lat, hit.lng), resolvedAt: new Date(),
      },
    },
    { upsert: true, new: true },
  );
}

async function ensureDemoMarket(place) {
  const name = `Demo market · ${place.district}`;
  return Market.findOneAndUpdate(
    { name },
    {
      $setOnInsert: {
        name, region: "Demo", district: place.district, marketType: "wholesale",
        location: { type: "Point", coordinates: [place.lng, place.lat] },
      },
    },
    { upsert: true, new: true },
  ).lean();
}

// Two observations a week apart so the card shows a change %.
function observations({ topic, item, place, market }, [price, unit, changePct], now) {
  const before = Math.round(price / (1 + changePct / 100));
  const mk = (p, daysAgo) => ({
    topic, item, place,
    ...(market ? { market } : {}),
    payload: { price: p, unit, currency: "UGX", priceType: topic === "crop_price" ? "wholesale" : "retail" },
    source: SOURCE,
    observedAt: new Date(now - daysAgo * DAY_MS),
  });
  return [mk(before, 8), mk(price, 1)];
}

async function seed() {
  const uri = process.env.MONGODB_URI || "mongodb://localhost:27017/uganda-markets";
  assertNotProd(uri, { scriptName: "seed:intel-demo" });
  await mongoose.connect(uri);
  await Market.init();
  const now = Date.now();

  // Replace what an earlier run wrote.
  await IntelRecord.deleteMany({ source: SOURCE });
  await JobRun.deleteMany({ "counts.demo": true });

  for (const n of DEMO_NETWORKS) {
    const crops = n.crops.map((c) => ({
      crop: c.crop,
      ...(c.daysToReady != null ? { readyDate: new Date(Math.floor(now / DAY_MS) * DAY_MS + c.daysToReady * DAY_MS) } : {}),
    }));
    await FarmerNetwork.updateOne(
      { name: n.name },
      { $set: { location: n.location, contact: n.contact, crops, notes: "Demo network for the intel card." } },
      { upsert: true },
    );
  }

  const commodities = await Commodity.find().lean();
  const networks = await FarmerNetwork.find({ name: { $in: DEMO_NETWORKS.map((n) => n.name) } }).lean();
  const cells = new Map(); // cellId -> forecast written once
  const scheduled = [];
  const reported = [];
  const written = new Set(); // "item@place" keys so shared crops are written once

  for (const network of networks) {
    if (!network.location) continue;
    const place = await ensurePlace(network.location);
    const profile = await networkProfile(network, { commodities, cacheOnly: true });

    if (!cells.has(place.cellId)) {
      cells.set(place.cellId, true);
      scheduled.push({
        topic: "weather", place: place.cellId, source: SOURCE,
        observedAt: new Date(now), payload: demoForecast(now),
      });
    }

    const market = await ensureDemoMarket(place);

    const priced = profile.crops.filter((c) => CROP_PRICES[c]);
    for (const crop of priced) {
      if (REPORTED_CROPS.has(crop)) {
        const key = `${crop}@district:${place.district}`;
        if (written.has(key)) continue;
        written.add(key);
        const [price, unit] = CROP_PRICES[crop];
        reported.push({
          topic: "crop_price", item: crop, place: `district:${place.district}`, district: place.district,
          payload: { price: Math.round(price * 1.04), unit, currency: "UGX", priceType: "wholesale" },
          source: SOURCE, observedAt: new Date(now - DAY_MS),
        });
      } else {
        const key = `${crop}@${market._id}`;
        if (written.has(key)) continue;
        written.add(key);
        scheduled.push(...observations(
          { topic: "crop_price", item: crop, place: `market:${market._id}`, market: market._id },
          CROP_PRICES[crop], now,
        ));
      }
    }
    for (const input of profile.inputs) {
      const key = `${input}@UG`;
      if (written.has(key) || !INPUT_PRICES[input]) continue;
      written.add(key);
      scheduled.push(...observations({ topic: "input_price", item: input, place: "country:UG" }, INPUT_PRICES[input], now));
    }
  }

  const inserted = await saveRecords(scheduled, { origin: "scheduled" });
  const insertedReports = await saveRecords(reported, { origin: "reported" });

  const finished = new Date(now);
  await JobRun.insertMany(
    JOB_ORDER.map((job) => ({
      job, status: "done", startedAt: finished, finishedAt: finished, counts: { demo: true }, errors: [],
    })),
  );

  console.log(
    `Seeded demo intel for ${networks.length} networks: ${inserted} scheduled records, ` +
      `${insertedReports} reported, ${JOB_ORDER.length} job runs` +
      ". Input prices are national: they shadow real input prices on this DB.",
  );
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error("Seed error:", err);
  process.exit(1);
});
