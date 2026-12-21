// Read-only dashboard views over the intel store, plus staff confirmation of
// coordinator price reports. Never calls outside sources.
import Commodity from "../models/Commodity.js";
import Input from "../models/Input.js";
import JobRun from "../models/JobRun.js";
import { getFarmerNetworkById } from "./farmerNetworks.js";
import { networkProfile } from "../intel/profiles.js";
import { latestRecord, isFresh } from "../intel/store.js";
import { priceFor } from "../intel/prices.js";
import { evaluateAlerts, labelFor } from "../intel/rules.js";
import { INPUT_META } from "../intel/cropInputs.js";
import { confirmReport } from "../intel/reports.js";
import { JOB_ORDER } from "../jobs/index.js";
import { INTEL_CONFIG } from "../intel/config.js";

const WEATHER_FLAG_KINDS = new Set(["heavy_rain", "dry_spell"]);
const round = (n) => (Number.isFinite(n) ? Math.round(n) : null);

function priceEntry(p, kind, label) {
  return {
    item: p.item,
    label,
    kind,
    price: p.price,
    unit: p.unit,
    currency: p.currency,
    changePct: p.changePct == null ? null : Math.round(p.changePct),
    market: p.market?.name ?? null,
    source: p.source,
    asOf: p.asOf,
    fresh: p.fresh,
    reported: p.reported,
    corroborated: p.corroborated,
    recordId: p.recordId,
  };
}

async function weatherFor(place, now) {
  if (!place?.cellId) return null;
  const record = await latestRecord({ topic: "weather", place: place.cellId });
  if (!record) return null;
  const days = (record.payload?.days ?? []).map((d) => ({
    date: d.date,
    rainMm: round(d.rainMm),
    rainProb: round(d.rainProb),
    tMin: round(d.tMin),
    tMax: round(d.tMax),
  }));
  const flags = evaluateAlerts({ forecast: record.payload, today: now })
    .filter((a) => WEATHER_FLAG_KINDS.has(a.kind))
    .map((a) => a.line);
  // Days within the alert window that meet the heavy-rain threshold.
  const flaggedDates = days
    .slice(0, INTEL_CONFIG.heavyRainWithinDays)
    .filter((d) => (d.rainMm ?? 0) >= INTEL_CONFIG.heavyRainMmPerDay)
    .map((d) => d.date);
  return { asOf: record.observedAt || record.fetchedAt, source: record.source, days, flags, flaggedDates };
}

export async function getNetworkIntel(params, actor, { now = new Date() } = {}) {
  // Throws 404/403 for unknown ids and networks outside a coordinator's scope.
  const network = await getFarmerNetworkById(params, actor);
  const commodities = await Commodity.find().lean();
  const profile = await networkProfile(network, { commodities, cacheOnly: true, now });
  const { place } = profile;

  const labels = new Map(commodities.map((c) => [c.key, c.label]));
  const inputDocs = await Input.find({ key: { $in: profile.inputs } }).lean();
  for (const i of inputDocs) labels.set(i.key, i.label);
  const labelOf = (key) => labels.get(key) ?? INPUT_META[key]?.label ?? labelFor({ item: key });

  const wanted = [
    ...profile.crops.map((item) => ({ item, topic: "crop_price", kind: "crop" })),
    ...profile.inputs.map((item) => ({ item, topic: "input_price", kind: "input" })),
  ];
  const found = await Promise.all(
    wanted.map(async (w) => ({ ...w, p: await priceFor({ item: w.item, place, topic: w.topic, now }) })),
  );
  const hits = found.filter((f) => f.p);
  const prices = hits.map((f) => priceEntry(f.p, f.kind, labelOf(f.item)));
  const cropPrices = new Map(hits.filter((f) => f.kind === "crop").map((f) => [f.item, f.p]));

  const harvest = profile.nearHarvest.map((h) => {
    const p = cropPrices.get(h.crop);
    return {
      crop: h.crop,
      readyDate: h.readyDate,
      price: p?.price ?? null,
      avg8w: p?.avg8w == null ? null : Math.round(p.avg8w),
    };
  });

  return {
    networkId: String(network._id),
    place: place ? { name: place.district ?? null, cellId: place.cellId ?? null } : null,
    weather: await weatherFor(place, now),
    prices,
    harvest,
  };
}

export async function getFreshness() {
  return Promise.all(
    JOB_ORDER.map(async (job) => {
      const [lastDone, last] = await Promise.all([
        JobRun.findOne({ job, status: "done" }).sort({ startedAt: -1 }).lean(),
        JobRun.findOne({ job }).sort({ startedAt: -1 }).lean(),
      ]);
      return {
        job,
        lastSuccessAt: lastDone ? (lastDone.finishedAt ?? lastDone.updatedAt ?? lastDone.startedAt ?? null) : null,
        lastStatus: last?.status ?? null,
        lastErrors: last?.errors ?? null,
      };
    }),
  );
}

export async function confirmPriceReport(id, actor) {
  const r = await confirmReport(id, actor);
  return {
    id: String(r._id),
    topic: r.topic,
    item: r.item,
    place: r.place,
    price: r.payload?.price,
    unit: r.payload?.unit,
    currency: r.payload?.currency,
    source: r.source,
    asOf: r.observedAt || r.fetchedAt,
    reported: r.origin === "reported",
    corroborated: r.corroborated,
  };
}
