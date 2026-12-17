import { csvRecords } from "./csv.js";

// ASSUMPTION (unverified): the AfricaFertilizer CSV at AFRICAFERTILIZER_CSV_URL has
// the columns `country,product,date,price,currency,unit`, with Uganda rows marked
// `country === "Uganda"`, ISO dates, and prices in UGX per `unit` (e.g. "50 kg bag").
// Confirm against the real export when a URL is configured and adjust here.

const WINDOW_DAYS = 120;
const DAY_MS = 24 * 60 * 60 * 1000;

// Product name (lowercased) -> Input.key
const PRODUCT_KEYS = {
  dap: "dap",
  urea: "urea",
  can: "can",
  "npk 17-17-17": "npk_17_17_17",
};

export const africaFertilizer = {
  name: "africaFertilizer",
  topic: "input_price",
  // items: Set of input keys. `now` (ms) comes from the job.
  async fetch({ items, fetchImpl = globalThis.fetch, now = Date.now() }) {
    const url = process.env.AFRICAFERTILIZER_CSV_URL;
    if (!url) return [];
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`AfricaFertilizer responded ${res.status}`);
    const since = now - WINDOW_DAYS * DAY_MS;
    const out = [];
    for (const row of csvRecords(await res.text())) {
      if (row.country !== "Uganda" || row.currency !== "UGX") continue;
      const item = PRODUCT_KEYS[row.product.toLowerCase()];
      if (!item || !items.has(item)) continue;
      const observedAt = new Date(`${row.date}T00:00:00Z`);
      const price = Number(row.price);
      if (Number.isNaN(observedAt.getTime()) || observedAt.getTime() < since) continue;
      if (!Number.isFinite(price) || price <= 0 || !row.unit) continue;
      out.push({
        item,
        place: "country:UG",
        district: null,
        marketName: null,
        lat: null,
        lng: null,
        price,
        unit: row.unit.toLowerCase(),
        currency: "UGX",
        priceType: "retail",
        observedAt,
        source: "AfricaFertilizer",
        sourceUrl: url,
      });
    }
    return out;
  },
};
