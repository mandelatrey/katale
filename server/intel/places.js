import Place from "../models/Place.js";
import { cellId } from "./cells.js";

const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
const COUNTRY = "UG";
const GEOCODE_TIMEOUT_MS = 5000;

// Returns { ok: true, hit } (hit is null for no result) or { ok: false } on a
// network/HTTP error or timeout, which must not be cached. Never throws, so a
// slow or broken geocoder cannot stall or fail a job.
async function geocode(name, fetchImpl) {
  const url = `${GEOCODE_URL}?name=${encodeURIComponent(name)}&count=1&countryCode=${COUNTRY}`;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS) });
    if (!res.ok) {
      console.warn(`[intel] geocoding failed: HTTP ${res.status}`);
      return { ok: false };
    }
    const body = await res.json();
    return { ok: true, hit: body?.results?.[0] ?? null };
  } catch (err) {
    console.warn(`[intel] geocoding failed: ${err?.message ?? err}`);
    return { ok: false };
  }
}

// `cacheOnly`: return the cached Place or null; never fetch and never write.
export async function resolvePlace(text, { fetchImpl = globalThis.fetch, cacheOnly = false } = {}) {
  const key = String(text ?? "").trim().toLowerCase();
  if (!key) return null;

  const cached = await Place.findOne({ text: key });
  if (cached) return cached.status === "ok" ? cached : null;
  if (cacheOnly) return null;

  let found = await geocode(key, fetchImpl);
  if (found.ok && !found.hit && key.includes(",")) {
    const last = key.split(",").pop().trim();
    if (last) found = await geocode(last, fetchImpl);
  }
  if (!found.ok) return null;

  const hit = found.hit;
  const fields = hit
    ? {
        status: "ok",
        lat: hit.latitude,
        lng: hit.longitude,
        district: hit.admin2 ?? hit.admin1 ?? hit.name,
        country: hit.country_code ?? COUNTRY,
        cellId: cellId(hit.latitude, hit.longitude),
      }
    : { status: "not_found" };

  const doc = await Place.findOneAndUpdate(
    { text: key },
    { $set: { ...fields, resolvedAt: new Date() }, $setOnInsert: { text: key } },
    { upsert: true, new: true },
  );
  return doc.status === "ok" ? doc : null;
}
