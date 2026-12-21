import Market from "../../models/Market.js";
import { cropKeyFor } from "../cropInputs.js";
import { csvRecords } from "./csv.js";

export const WFP_DEFAULT_URL =
  "https://data.humdata.org/dataset/883929b1-521e-4834-97f5-0ccc2df75b89/resource/e082d683-cad5-4dcd-bf54-db76ae254d33/download/wfp_food_prices_uga.csv";
const WINDOW_DAYS = 120;
const DAY_MS = 24 * 60 * 60 * 1000;

// WFP commodity names that map to a crop. Anything not listed falls back to
// cropKeyFor on the name without a trailing "(...)". Flours are not crops, so
// "Maize flour" is deliberately absent and does not match.
const COMMODITY_ALIASES = {
  "maize (white)": "maize",
  maize: "maize",
  beans: "beans",
  sorghum: "sorghum",
  "cassava (fresh)": "cassava",
};

export function cropKeyForWfp(name, commodities) {
  const lower = String(name ?? "").trim().toLowerCase();
  if (Object.hasOwn(COMMODITY_ALIASES, lower)) return COMMODITY_ALIASES[lower];
  return cropKeyFor(lower.replace(/\s*\([^)]*\)\s*$/, ""), commodities);
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Blank/non-numeric -> null (Number("") would be 0).
const num = (v) => (String(v ?? "").trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

async function marketIdFor(row, cache) {
  const district = row.admin2 || row.admin1;
  const key = `${row.market.toLowerCase()}|${district.toLowerCase()}`;
  if (cache.has(key)) return cache.get(key);
  let market = await Market.findOne({
    name: new RegExp(`^${escapeRegex(row.market)}$`, "i"),
    district: new RegExp(`^${escapeRegex(district)}$`, "i"),
  });
  if (!market) {
    const lat = num(row.latitude);
    const lng = num(row.longitude);
    if (lat === null || lng === null) return null; // cannot create a Market without coordinates
    market = await Market.create({
      name: row.market,
      location: { type: "Point", coordinates: [lng, lat] },
      region: row.admin1 || district,
      district,
      marketType: "retail",
    });
  }
  const place = `market:${market._id}`;
  cache.set(key, place);
  return place;
}

export const wfpHdx = {
  name: "wfpHdx",
  topic: "crop_price",
  // items: Set of crop keys. `commodities` ([{key,label}]) and `now` (ms) come from the job.
  async fetch({ items, fetchImpl = globalThis.fetch, commodities = [], now = Date.now() }) {
    const url = process.env.WFP_UGA_CSV_URL || WFP_DEFAULT_URL;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`WFP HDX responded ${res.status}`);
    const rows = csvRecords(await res.text());
    const since = now - WINDOW_DAYS * DAY_MS;
    const cache = new Map();
    const out = [];
    for (const row of rows) {
      // Only observed prices: "aggregate" rows are monthly means and "forecast"
      // rows are not observations, so neither may sit in a weekly series.
      if (String(row.priceflag ?? "").trim().toLowerCase() !== "actual") continue;
      if (row.currency !== "UGX") continue;
      const item = cropKeyForWfp(row.commodity, commodities);
      if (!item || !items.has(item)) continue;
      const observedAt = new Date(`${row.date}T00:00:00Z`);
      if (Number.isNaN(observedAt.getTime()) || observedAt.getTime() < since) continue;
      const priceType = row.pricetype.toLowerCase();
      const price = Number(row.price);
      if (!["retail", "wholesale"].includes(priceType) || !Number.isFinite(price) || price <= 0) continue;
      if (!row.market) continue;
      const place = await marketIdFor(row, cache);
      if (!place) continue;
      out.push({
        item,
        place,
        district: row.admin2 || row.admin1,
        marketName: row.market,
        lat: num(row.latitude),
        lng: num(row.longitude),
        price,
        unit: row.unit.toLowerCase(),
        currency: "UGX",
        priceType,
        observedAt,
        source: "WFP/HDX",
        sourceUrl: url,
      });
    }
    return out;
  },
};
