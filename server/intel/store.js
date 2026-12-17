import IntelRecord from "../models/IntelRecord.js";
import { INTEL_CONFIG, VALIDITY_MS } from "./config.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// Insert records, stamping fetchedAt=now and validUntil from the topic window.
export async function saveRecords(records, { origin }) {
  if (!records.length) return 0;
  const fetchedAt = new Date();
  const docs = records.map((r) => ({
    ...r,
    origin,
    fetchedAt,
    validUntil: new Date(fetchedAt.getTime() + VALIDITY_MS[r.topic]),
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

export function isFresh(record, now = new Date()) {
  return !!record && new Date(record.validUntil).getTime() >= now.getTime();
}

export async function pruneWeather(now = new Date()) {
  const cutoff = new Date(now.getTime() - INTEL_CONFIG.weatherPruneDays * DAY_MS);
  const res = await IntelRecord.deleteMany({ topic: "weather", fetchedAt: { $lt: cutoff } });
  return res.deletedCount;
}
