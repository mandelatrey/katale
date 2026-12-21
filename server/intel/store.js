import IntelRecord from "../models/IntelRecord.js";
import { INTEL_CONFIG, VALIDITY_MS } from "./config.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const isPriceTopic = (topic) => topic === "crop_price" || topic === "input_price";

// When a record's validity window starts. A price is as old as its observation,
// not its fetch (a first fetch brings in months of history); weather is as old
// as its fetch.
function validFrom(record) {
  const at = isPriceTopic(record.topic) && record.observedAt ? record.observedAt : record.fetchedAt;
  return new Date(at).getTime();
}

// Insert records, stamping fetchedAt=now and validUntil from the topic window.
export async function saveRecords(records, { origin }) {
  if (!records.length) return 0;
  const fetchedAt = new Date();
  const docs = records.map((r) => ({
    ...r,
    origin,
    fetchedAt,
    validUntil: new Date(validFrom({ ...r, fetchedAt }) + VALIDITY_MS[r.topic]),
    ...(origin === "reported" ? { corroborated: r.corroborated ?? false } : {}),
  }));
  const inserted = await IntelRecord.insertMany(docs);
  return inserted.length;
}

function filter({ topic, item, place }) {
  const q = { topic, place };
  if (item !== undefined) q.item = item;
  return q;
}

export function latestRecord({ topic, item, place }) {
  return IntelRecord.findOne(filter({ topic, item, place })).sort({ fetchedAt: -1 }).lean();
}

// Records fetched at or after `since`, oldest first.
export function latestSeries({ topic, item, place, since }) {
  return IntelRecord.find({ ...filter({ topic, item, place }), fetchedAt: { $gte: since } })
    .sort({ fetchedAt: 1 })
    .lean();
}

// Prices are judged on observedAt (fetchedAt if missing), so records stored
// before validUntil followed observedAt are judged the same way.
export function isFresh(record, now = new Date()) {
  if (!record) return false;
  if (isPriceTopic(record.topic)) return validFrom(record) + VALIDITY_MS[record.topic] >= now.getTime();
  return new Date(record.validUntil).getTime() >= now.getTime();
}

/** Query condition: price records still inside their validity window at `now`. */
export function freshPriceFilter(topic, now = new Date()) {
  const since = new Date(now.getTime() - VALIDITY_MS[topic]);
  return {
    $or: [{ observedAt: { $gte: since } }, { observedAt: null, fetchedAt: { $gte: since } }],
  };
}

export async function pruneWeather(now = new Date()) {
  const cutoff = new Date(now.getTime() - INTEL_CONFIG.weatherPruneDays * DAY_MS);
  const res = await IntelRecord.deleteMany({ topic: "weather", fetchedAt: { $lt: cutoff } });
  return res.deletedCount;
}
