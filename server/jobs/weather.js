import { buildDemand } from "../intel/demand.js";
import { cellCenter } from "../intel/cells.js";
import { saveRecords, latestRecord, isFresh, pruneWeather } from "../intel/store.js";
import { BATCH_SIZE, fetchForecasts, forecastUrl } from "../intel/sources/openMeteo.js";

const SOURCE = "Open-Meteo";

function weatherRecords(cells, forecasts, observedAt) {
  const sourceUrl = forecastUrl(cells); // the actual batch request
  return forecasts.map((f) => ({
    topic: "weather",
    item: null,
    place: f.id,
    payload: { days: f.days },
    source: SOURCE,
    sourceUrl,
    observedAt,
  }));
}

// One batched fetch per step. Cursor { cells: [{id,lat,lng}], i } is built on the first step.
export const weatherJob = {
  name: "weather",
  resumeAcrossDays: true, // an unfinished run carries on the next day
  async step(cursor, { now = () => Date.now(), deps = {} } = {}) {
    const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
    let state = cursor;
    if (!state) {
      const demand = await buildDemand({ fetchImpl });
      state = { cells: [...demand.cells.keys()].map((id) => ({ id, ...cellCenter(id) })), i: 0 };
    }
    if (state.i >= state.cells.length) {
      await pruneWeather(new Date(now()));
      return { cursor: state, done: true, counts: { cells: 0 } };
    }
    const batch = state.cells.slice(state.i, state.i + BATCH_SIZE);
    const forecasts = await fetchForecasts(batch, { fetchImpl });
    const saved = await saveRecords(weatherRecords(batch, forecasts, new Date(now())), { origin: "scheduled" });
    const next = { cells: state.cells, i: state.i + batch.length };
    const done = next.i >= next.cells.length;
    if (done) await pruneWeather(new Date(now()));
    return { cursor: next, done, counts: { cells: batch.length, saved } };
  },
};

// Stored forecast if still valid, otherwise one live fetch (saved as origin "live").
export async function getForecastForCell(cellId, { fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const place = cellId;
  const stored = await latestRecord({ topic: "weather", item: null, place });
  if (isFresh(stored, new Date(now()))) return stored;
  const cell = { id: cellId, ...cellCenter(cellId) };
  const forecasts = await fetchForecasts([cell], { fetchImpl });
  await saveRecords(weatherRecords([cell], forecasts, new Date(now())), { origin: "live" });
  return latestRecord({ topic: "weather", item: null, place });
}
