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

// Observations not already stored (same topic/item/place/observedAt), de-duplicated within the batch.
async function newObservations(topic, observations) {
  const seen = new Set();
  const fresh = [];
  for (const o of observations) {
    const key = `${o.item}|${o.place}|${o.observedAt.getTime()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const exists = await IntelRecord.exists({ topic, item: o.item, place: o.place, observedAt: o.observedAt });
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

    const fresh = await newObservations(adapter.topic, observations);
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
    if (adapter.topic === "crop_price" && fresh.length) {
      await Price.insertMany(
        fresh.map((o) => ({
          market: o.place.slice("market:".length),
          commodity: o.item,
          price: o.price,
          unit: o.unit,
          currency: o.currency,
          priceType: o.priceType,
          recordedAt: o.observedAt,
          source: o.source,
        })),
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
