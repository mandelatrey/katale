import Commodity from "../models/Commodity.js";
import IntelRecord from "../models/IntelRecord.js";
import IntelRequest from "../models/IntelRequest.js";
import Price from "../models/Price.js";
import { buildDemand } from "../intel/demand.js";
import { saveRecords } from "../intel/store.js";
import { wfpHdx } from "../intel/sources/wfpHdx.js";
import { africaFertilizer } from "../intel/sources/africaFertilizer.js";

const ADAPTERS = [wfpHdx, africaFertilizer];

// Demand = what scheduled farmers/networks need ∪ items farmers asked for that the store lacked.
async function buildItems(fetchImpl) {
  const demand = await buildDemand({ fetchImpl });
  const crops = new Set(demand.crops);
  const inputs = new Set(demand.inputs);
  const requests = await IntelRequest.find({ servedAt: null, topic: { $in: ["crop_price", "input_price"] } }).lean();
  for (const r of requests) if (r.item) (r.topic === "crop_price" ? crops : inputs).add(r.item);
  return { crop_price: [...crops], input_price: [...inputs] };
}

// Observations de-duplicated within the batch. Kind is part of the identity:
// same-day retail and wholesale (or kg vs bag) prices are distinct observations.
function uniqueObservations(observations) {
  const seen = new Set();
  return observations.filter((o) => {
    const key = `${o.item}|${o.place}|${o.observedAt.getTime()}|${o.priceType}|${o.unit}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Of those, the ones with no stored IntelRecord yet.
async function withoutRecord(topic, observations) {
  const fresh = [];
  for (const o of observations) {
    const exists = await IntelRecord.exists({
      topic,
      item: o.item,
      place: o.place,
      observedAt: o.observedAt,
      "payload.priceType": o.priceType,
      "payload.unit": o.unit,
    });
    if (!exists) fresh.push(o);
  }
  return fresh;
}

// One adapter per step. Cursor { i, items } — items are fixed on the first step.
export const pricesJob = {
  name: "prices",
  async step(cursor, { now = () => Date.now(), deps = {} } = {}) {
    const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
    const state = cursor ?? { i: 0, items: await buildItems(fetchImpl) };
    if (state.i >= ADAPTERS.length) return { cursor: state, done: true };
    const adapter = ADAPTERS[state.i];
    const next = { ...state, i: state.i + 1 };
    const done = next.i >= ADAPTERS.length;
    const key = `${adapter.name}_records`;
    const items = new Set(state.items[adapter.topic]);

    if (adapter.name === "africaFertilizer" && !process.env.AFRICAFERTILIZER_CSV_URL) {
      return { cursor: next, done, counts: { [key]: 0, skipped: ["africafertilizer: no URL configured"] } };
    }

    let observations;
    try {
      const commodities = adapter.topic === "crop_price" ? await Commodity.find().lean() : [];
      observations = await adapter.fetch({ items, fetchImpl, commodities, now: now() });
    } catch (err) {
      return { cursor: next, done, counts: { [key]: 0 }, errors: [`${adapter.name}: ${err?.message ?? err}`] };
    }

    const unique = uniqueObservations(observations);
    const fresh = await withoutRecord(adapter.topic, unique);
    const saved = await saveRecords(
      fresh.map((o) => ({
        topic: adapter.topic,
        item: o.item,
        place: o.place,
        payload: { price: o.price, unit: o.unit, currency: o.currency, priceType: o.priceType },
        source: o.source,
        sourceUrl: o.sourceUrl,
        observedAt: o.observedAt,
        district: o.district ?? undefined,
        ...(o.place.startsWith("market:") ? { market: o.place.slice("market:".length) } : {}),
      })),
      { origin: "scheduled" },
    );
    // Price rows are upserted for every observation, independent of the IntelRecord
    // dedupe, so a failure between the two writes heals on the next run.
    if (adapter.topic === "crop_price" && unique.length) {
      await Price.bulkWrite(
        unique.map((o) => {
          const key = {
            market: o.place.slice("market:".length),
            commodity: o.item,
            recordedAt: o.observedAt,
            priceType: o.priceType,
            unit: o.unit,
          };
          return {
            updateOne: {
              filter: key,
              update: { $setOnInsert: { ...key, price: o.price, currency: o.currency, source: o.source } },
              upsert: true,
            },
          };
        }),
      );
    }
    const served = [...new Set(observations.map((o) => o.item))];
    if (served.length) {
      await IntelRequest.updateMany(
        { servedAt: null, topic: adapter.topic, item: { $in: served } },
        { $set: { servedAt: new Date(now()) } },
      );
    }
    return { cursor: next, done, counts: { [key]: saved } };
  },
};
