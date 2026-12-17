// Store-backed answers for the WhatsApp AI tools.
// Weather may fetch live on a store miss; prices NEVER do. A price miss is
// recorded as an IntelRequest so the next job run can include it in demand.
import Commodity from "../models/Commodity.js";
import Input from "../models/Input.js";
import IntelRequest from "../models/IntelRequest.js";
import { resolvePlace } from "./places.js";
import { farmerProfile } from "./profiles.js";
import { priceFor } from "./prices.js";
import { formatNumber } from "./format.js";
import { getForecastForCell } from "../jobs/weather.js";
import { latestRecord, isFresh } from "./store.js";
import { fmtDate } from "../ai/present.js";

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const round = (n) => (Number.isFinite(n) ? Math.round(n) : null);

async function placeFor({ place, user }, { fetchImpl, now }) {
  const text = typeof place === "string" ? place.trim() : "";
  if (text) return { resolved: await resolvePlace(text, { fetchImpl }), text };
  if (!user) return { resolved: null, text: null };
  const profile = await farmerProfile(user, { fetchImpl, now });
  return { resolved: profile.place ?? null, text: null };
}

const placeName = (p) => p?.district ?? p?.text ?? null;

export async function weatherAnswer({ place, user }, { fetchImpl = globalThis.fetch, now = new Date() } = {}) {
  const { resolved, text } = await placeFor({ place, user }, { fetchImpl, now });
  if (!resolved?.cellId) return { status: "place_unknown", place: text };

  let record;
  try {
    record = await getForecastForCell(resolved.cellId, { fetchImpl, now: () => now.getTime() });
  } catch {
    // Live fetch failed: fall back to whatever is stored, and say how old it is.
    record = await latestRecord({ topic: "weather", item: null, place: resolved.cellId });
    if (!record) return { status: "not_available", place: placeName(resolved) ?? text };
  }
  const asOfDate = record.observedAt || record.fetchedAt;
  return {
    place: placeName(resolved) ?? text,
    asOf: fmtDate(asOfDate),
    asOfIso: new Date(asOfDate).toISOString(),
    source: record.source,
    origin: record.origin,
    fresh: isFresh(record, now),
    days: (record.payload?.days ?? []).slice(0, 7).map((d) => ({
      date: d.date,
      rainMm: round(d.rainMm),
      rainProb: round(d.rainProb),
      tMin: round(d.tMin),
      tMax: round(d.tMax),
    })),
  };
}

async function resolveItem(text) {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const exact = (v) => ({ $regex: `^${escapeRegex(v)}$`, $options: "i" });
  const key = t.toLowerCase().replace(/[\s-]+/g, "_");
  for (const [Model, topic] of [[Commodity, "crop_price"], [Input, "input_price"]]) {
    const doc = await Model.findOne({ $or: [{ key }, { label: exact(t) }] }).lean();
    if (doc) return { key: doc.key, label: doc.label, topic };
  }
  return null;
}

async function recordRequest({ topic, item, place }) {
  await IntelRequest.findOneAndUpdate(
    { topic, item, place, servedAt: null },
    { $setOnInsert: { topic, item, place, requestedAt: new Date() } },
    { upsert: true },
  );
}

function priceText(p) {
  const money = `${p.currency || "UGX"} ${formatNumber(p.price)}`;
  return p.unit ? `${money}/${p.unit}` : money;
}

export async function priceAnswer({ item, place, user }, { fetchImpl = globalThis.fetch, now = new Date() } = {}) {
  const { resolved, text } = await placeFor({ place, user }, { fetchImpl, now });
  if (text && !resolved) return { status: "place_unknown", place: text };
  const requestPlace = resolved?.cellId ?? resolved?.district ?? null;
  const found = await resolveItem(item);
  const match = found
    ? await priceFor({ item: found.key, place: resolved, topic: found.topic, now })
    : null;

  if (!match) {
    const topic = found?.topic ?? "crop_price";
    const itemKey = found?.key ?? String(item ?? "").trim().toLowerCase();
    await recordRequest({ topic, item: itemKey, place: requestPlace });
    return { status: "not_available", item: found?.label ?? String(item ?? "").trim(), place: placeName(resolved) ?? text };
  }

  return {
    item: match.item,
    label: found.label,
    price: priceText(match),
    priceType: match.priceType,
    market: match.market?.name ?? "national",
    asOf: fmtDate(match.asOf),
    asOfIso: new Date(match.asOf).toISOString(),
    source: match.source,
    reported: match.reported,
    corroborated: match.corroborated,
    changePct: match.changePct == null ? null : Math.round(match.changePct),
    fresh: match.fresh,
  };
}
