import mongoose from "mongoose";
import Input from "../models/Input.js";
import Commodity from "../models/Commodity.js";
import IntelRecord from "../models/IntelRecord.js";
import { HttpError } from "../lib/errors.js";
import { resolvePlace } from "./places.js";
import { saveRecords } from "./store.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const CORROBORATION_DAYS = 14;
const CORROBORATION_TOLERANCE = 0.15;
const STAFF_ROLES = ["admin", "staff"];

// "<item words> <qty><unit> <price> <place words>", e.g. "DAP 50kg 165000 Luwero".
const REPORT = /^(.+?)\s+(\d+(?:\.\d+)?)\s*(kg|g|ml|l|bag)\s+(?:ugx\s*)?(\d[\d,]*)\s+(.+)$/i;

export function parseReport(text) {
  const raw = String(text ?? "").trim().replace(/[.!]+$/, "");
  const m = REPORT.exec(raw);
  if (!m) return null;
  const price = Number(m[4].replace(/,/g, ""));
  if (!Number.isFinite(price) || price <= 0 || !(Number(m[2]) > 0)) return null;
  return {
    itemText: m[1].trim(),
    unit: `${Number(m[2])} ${m[3].toLowerCase()}`,
    price,
    placeText: m[5].trim(),
  };
}

const normalise = (s) => String(s).toLowerCase().replace(/[\s_-]+/g, " ").trim();

async function resolveItem(itemText) {
  const wanted = normalise(itemText);
  const matches = (doc) => normalise(doc.key) === wanted || normalise(doc.label) === wanted;
  const input = (await Input.find({ active: true }).lean()).find(matches);
  if (input) return { topic: "input_price", key: input.key, label: input.label };
  const commodity = (await Commodity.find({ active: true }).lean()).find(matches);
  if (commodity) return { topic: "crop_price", key: commodity.key, label: commodity.label };
  throw new HttpError(400, "Unknown item");
}

// True when the item text names an active Input or Commodity.
export async function itemResolves(itemText) {
  try {
    await resolveItem(itemText);
    return true;
  } catch (err) {
    if (err instanceof HttpError) return false;
    throw err;
  }
}

export async function recordReport({ parsed, user, fetchImpl }) {
  // Resolve the item first so a bad item never costs a geocode call.
  const item = await resolveItem(parsed.itemText);
  const place = await resolvePlace(parsed.placeText, fetchImpl ? { fetchImpl } : undefined);
  if (!place) throw new HttpError(400, "Unknown place");

  const district = place.district;
  const observedAt = new Date();
  const placeKey = `district:${district.toLowerCase()}`;
  await saveRecords(
    [
      {
        topic: item.topic,
        item: item.key,
        place: placeKey,
        payload: { price: parsed.price, unit: parsed.unit, currency: "UGX", priceType: "retail" },
        source: "Coordinator report",
        observedAt,
        reportedBy: user._id,
        district,
      },
    ],
    { origin: "reported" },
  );
  const record = await IntelRecord.findOne({
    origin: "reported",
    reportedBy: user._id,
    topic: item.topic,
    item: item.key,
    place: placeKey,
    observedAt,
  }).sort({ _id: -1 });
  if (!record) throw new Error("Price report was saved but could not be read back");
  await corroborate(record);
  // Plain object (re-read so `corroborated` is current) plus the item's label for the reply.
  const fresh = await IntelRecord.findById(record._id).lean();
  return { ...fresh, itemLabel: item.label };
}

// Another coordinator reporting the same item, place and unit within 14 days at a
// price within ±15 % confirms both records.
export async function corroborate(record) {
  const since = new Date(Date.now() - CORROBORATION_DAYS * DAY_MS);
  const others = await IntelRecord.find({
    _id: { $ne: record._id },
    origin: "reported",
    topic: record.topic,
    item: record.item,
    place: record.place,
    "payload.unit": record.payload.unit,
    reportedBy: { $ne: record.reportedBy },
    observedAt: { $gte: since },
  });
  const match = others.find((other) => {
    const earlier = other.observedAt <= record.observedAt ? other : record;
    const later = earlier === other ? record : other;
    const base = earlier.payload.price;
    return base > 0 && Math.abs(later.payload.price - base) / base <= CORROBORATION_TOLERANCE;
  });
  if (!match) return false;
  await IntelRecord.updateMany({ _id: { $in: [record._id, match._id] } }, { $set: { corroborated: true } });
  return true;
}

export async function confirmReport(id, actor) {
  if (!STAFF_ROLES.includes(actor?.role)) throw new HttpError(403, "Forbidden");
  const record = mongoose.isValidObjectId(id)
    ? await IntelRecord.findOneAndUpdate({ _id: id, origin: "reported" }, { $set: { corroborated: true } }, { new: true })
    : null;
  if (!record) throw new HttpError(404, "Report not found");
  return record;
}
