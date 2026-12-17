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

  const record = await getForecastForCell(resolved.cellId, { fetchImpl, now: () => now.getTime() });
  const asOfDate = record.observedAt || record.fetchedAt;
  return {
    place: placeName(resolved) ?? text,
    asOf: fmtDate(asOfDate),
    asOfIso: new Date(asOfDate).toISOString(),
    source: record.source,
    origin: record.origin,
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
  const filter = { topic, item, place, servedAt: null };
  if (await IntelRequest.exists(filter)) return;
  await IntelRequest.create({ topic, item, place });
}

function priceText(p) {
  const money = `${p.currency || "UGX"} ${formatNumber(p.price)}`;
  return p.unit ? `${money}/${p.unit}` : money;
}

export async function priceAnswer({ item, place, user }, { fetchImpl = globalThis.fetch, now = new Date() } = {}) {
  const { resolved, text } = await placeFor({ place, user }, { fetchImpl, now });
  const requestPlace = resolved?.cellId ?? resolved?.district ?? null;
  const found = await resolveItem(item);
  const found_ = found
    ? await priceFor({ item: found.key, place: resolved, topic: found.topic, now })
    : null;

  if (!found_) {
    const topic = found?.topic ?? "crop_price";
    const itemKey = found?.key ?? String(item ?? "").trim().toLowerCase();
    await recordRequest({ topic, item: itemKey, place: requestPlace });
    return { status: "not_available", item: found?.label ?? String(item ?? "").trim(), place: placeName(resolved) ?? text };
  }

  return {
    item: found_.item,
    label: found.label,
    price: priceText(found_),
    priceType: found_.priceType,
    market: found_.market?.name ?? "national",
    asOf: fmtDate(found_.asOf),
    asOfIso: new Date(found_.asOf).toISOString(),
    source: found_.source,
    reported: found_.reported,
    corroborated: found_.corroborated,
    changePct: found_.changePct == null ? null : Math.round(found_.changePct),
    fresh: found_.fresh,
  };
}
