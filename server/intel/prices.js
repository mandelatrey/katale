import IntelRecord from "../models/IntelRecord.js";
import Market from "../models/Market.js";
import { isFresh, freshPriceFilter } from "./store.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const AVG_WINDOW_DAYS = 56;
const COUNTRY_PLACE = "country:UG";

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasCoords = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

// Newest observation first. Sources publish many observations per fetch, so
// fetchedAt cannot order a series; observedAt (then _id) does.
const NEWEST_FIRST = { observedAt: -1, fetchedAt: -1, _id: -1 };

function newest(filter) {
  return IntelRecord.findOne(filter).sort(NEWEST_FIRST).lean();
}

function districtPlaceFilter(district) {
  return { $regex: `^district:${escapeRegex(district.trim())}$`, $options: "i" };
}

// Markets that hold crop records for the item, nearest first.
async function marketsByDistance({ item, place }) {
  const ids = await IntelRecord.distinct("market", { topic: "crop_price", item, market: { $ne: null } });
  if (!ids.length) return [];
  return Market.find({
    _id: { $in: ids },
    location: { $near: { $geometry: { type: "Point", coordinates: [place.lng, place.lat] } } },
  }).lean();
}

async function findCropRecord({ item, place, now }) {
  if (hasCoords(place)) {
    const ordered = await marketsByDistance({ item, place });
    if (ordered.length) {
      const freshIds = new Set(
        (
          await IntelRecord.distinct("market", {
            topic: "crop_price",
            item,
            market: { $in: ordered.map((m) => m._id) },
            ...freshPriceFilter("crop_price", now),
          })
        ).map(String),
      );
      const market = ordered.find((m) => freshIds.has(String(m._id))) || ordered[0];
      const record = await newest({ topic: "crop_price", item, market: market._id });
      if (record) return { record, market };
    }
  } else {
    // No place: the most recent scheduled observation anywhere.
    const record = await newest({ topic: "crop_price", item, market: { $ne: null } });
    if (record) {
      const market = await Market.findById(record.market).lean();
      return { record, market };
    }
  }
  if (place?.district) {
    const record = await newest({ topic: "crop_price", item, place: districtPlaceFilter(place.district) });
    if (record) return { record, market: null };
  }
  return null;
}

async function findInputRecord({ item, place }) {
  const national = await newest({ topic: "input_price", item, place: COUNTRY_PLACE });
  if (national) return { record: national, market: null };
  if (place?.district) {
    const record = await newest({ topic: "input_price", item, place: districtPlaceFilter(place.district) });
    if (record) return { record, market: null };
  }
  return null;
}

// Comparable series = same place, item, unit and priceType as `latest`.
// Coordinator reports that nobody has confirmed are left out: a typo must not
// become the "previous" price or skew the 8-week average.
async function seriesStats(latest) {
  const same = {
    topic: latest.topic,
    item: latest.item,
    place: latest.place,
    "payload.unit": latest.payload?.unit ?? null,
    "payload.priceType": latest.payload?.priceType ?? null,
    $nor: [{ _id: { $ne: latest._id }, origin: "reported", corroborated: { $ne: true } }],
  };
  if (!latest.observedAt) return { changePct: null, avg8w: latest.payload.price };

  const observedAt = new Date(latest.observedAt);
  const [previous, window] = await Promise.all([
    IntelRecord.findOne({
      ...same,
      $or: [{ observedAt: { $lt: observedAt } }, { observedAt: observedAt, _id: { $lt: latest._id } }],
    })
      .sort({ observedAt: -1, _id: -1 })
      .lean(),
    IntelRecord.find({
      ...same,
      observedAt: { $gte: new Date(observedAt.getTime() - AVG_WINDOW_DAYS * DAY_MS), $lte: observedAt },
    }).lean(),
  ]);

  const prevPrice = previous?.payload?.price;
  const changePct = Number.isFinite(prevPrice) && prevPrice !== 0
    ? ((latest.payload.price - prevPrice) / prevPrice) * 100
    : null;
  const prices = window.map((r) => r.payload.price).filter(Number.isFinite);
  const avg8w = prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null;
  return { changePct, avg8w };
}

// Latest known price for an item near a place, or null. `place` is a Place doc
// ({ lat, lng, district }) or null.
export async function priceFor({ item, place, topic, now = new Date() }) {
  const found =
    topic === "input_price" ? await findInputRecord({ item, place }) : await findCropRecord({ item, place, now });
  if (!found) return null;

  const { record, market } = found;
  const { changePct, avg8w } = await seriesStats(record);
  return {
    recordId: String(record._id),
    item,
    price: record.payload.price,
    unit: record.payload.unit,
    currency: record.payload.currency,
    priceType: record.payload.priceType,
    market: market ? { id: String(market._id), name: market.name, district: market.district } : null,
    source: record.source,
    asOf: record.observedAt || record.fetchedAt,
    fresh: isFresh(record, now),
    reported: record.origin === "reported",
    corroborated: record.corroborated ?? true,
    changePct,
    avg8w,
  };
}
