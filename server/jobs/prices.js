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

// Identity of an observation. Kind is part of it: same-day retail and
// wholesale (or kg vs bag) prices are distinct observations.
const obsKey = (o) => `${o.item}|${o.place}|${new Date(o.observedAt).getTime()}|${o.priceType}|${o.unit}`;

// Observations de-duplicated within the batch.
function uniqueObservations(observations) {
  const seen = new Set();
  return observations.filter((o) => {
    const key = obsKey(o);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Of a chunk of observations, the ones with no stored IntelRecord yet: one query per chunk.
async function withoutRecord(topic, observations) {
  if (!observations.length) return [];
  const stored = await IntelRecord.find(
    {
      topic,
      item: { $in: [...new Set(observations.map((o) => o.item))] },
      place: { $in: [...new Set(observations.map((o) => o.place))] },
      observedAt: { $in: [...new Set(observations.map((o) => o.observedAt.getTime()))].map((ms) => new Date(ms)) },
    },
    "item place observedAt payload.unit payload.priceType",
  ).lean();
  const have = new Set(
    stored.map((r) => obsKey({ ...r, unit: r.payload?.unit, priceType: r.payload?.priceType })),
  );
  return observations.filter((o) => !have.has(obsKey(o)));
}

const DEFAULT_CHUNK = 250;
const DOWNLOAD_REUSE_MS = 15 * 60 * 1000;

// The last download, so the chunks of one adapter in one warm process don't
// download the source again. A new process (e.g. the next hop) downloads it again.
let lastDownload = null;

async function observationsFor(adapter, state, { fetchImpl, now }) {
  const items = state.items[adapter.topic];
  const sig = `${adapter.name}|${[...items].sort().join(",")}`;
  if (state.offset > 0 && lastDownload?.sig === sig && now - lastDownload.at < DOWNLOAD_REUSE_MS) {
    return lastDownload.observations;
  }
  const commodities = adapter.topic === "crop_price" ? await Commodity.find().lean() : [];
  const observations = uniqueObservations(await adapter.fetch({ items: new Set(items), fetchImpl, commodities, now }));
  lastDownload = { sig, at: now, observations };
  return observations;
}

async function persist(adapter, chunk) {
  const fresh = await withoutRecord(adapter.topic, chunk);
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
  if (adapter.topic === "crop_price" && chunk.length) {
    await Price.bulkWrite(
      chunk.map((o) => {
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
      { ordered: false },
    );
  }
  return saved;
}

// One chunk of one adapter per step, so the runner saves the cursor (and checks
// its time budget) between chunks: a killed invocation loses at most one chunk,
// which the next call redoes without duplicates.
// Cursor { i: adapter index, offset: observations done, items } — items are fixed on the first step.
export const pricesJob = {
  name: "prices",
  resumeAcrossDays: true, // an unfinished run carries on the next day
  async step(cursor, { now = () => Date.now(), deps = {} } = {}) {
    const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
    const chunkSize = deps.priceChunkSize ?? DEFAULT_CHUNK;
    const state = cursor ? { offset: 0, ...cursor } : { i: 0, offset: 0, items: await buildItems(fetchImpl) };
    if (state.i >= ADAPTERS.length) return { cursor: state, done: true };
    const adapter = ADAPTERS[state.i];
    const nextAdapter = { ...state, i: state.i + 1, offset: 0 };
    const lastAdapter = nextAdapter.i >= ADAPTERS.length;
    const key = `${adapter.name}_records`;

    if (adapter.name === "africaFertilizer" && !process.env.AFRICAFERTILIZER_CSV_URL) {
      return { cursor: nextAdapter, done: lastAdapter, counts: { [key]: 0, skipped: ["africafertilizer: no URL configured"] } };
    }

    let observations;
    try {
      observations = await observationsFor(adapter, state, { fetchImpl, now: now() });
    } catch (err) {
      return { cursor: nextAdapter, done: lastAdapter, counts: { [key]: 0 }, errors: [`${adapter.name}: ${err?.message ?? err}`] };
    }

    const end = Math.min(state.offset + chunkSize, observations.length);
    const saved = await persist(adapter, observations.slice(state.offset, end));
    if (end < observations.length) {
      return { cursor: { ...state, offset: end }, done: false, counts: { [key]: saved } };
    }

    const served = [...new Set(observations.map((o) => o.item))];
    if (served.length) {
      await IntelRequest.updateMany(
        { servedAt: null, topic: adapter.topic, item: { $in: served } },
        { $set: { servedAt: new Date(now()) } },
      );
    }
    return { cursor: nextAdapter, done: lastAdapter, counts: { [key]: saved } };
  },
};
