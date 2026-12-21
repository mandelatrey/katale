// Open-Meteo 7-day forecast adapter (free, no key). One request covers a batch of cells.
export const BATCH_SIZE = 50;
const BASE = "https://api.open-meteo.com/v1/forecast";
const DAILY = "precipitation_sum,precipitation_probability_max,temperature_2m_min,temperature_2m_max,wind_speed_10m_max";
const TIMEOUT_MS = 15000;

export function forecastUrl(cells) {
  const lat = cells.map((c) => c.lat).join(",");
  const lng = cells.map((c) => c.lng).join(",");
  return `${BASE}?latitude=${lat}&longitude=${lng}&daily=${DAILY}&timezone=Africa/Kampala&forecast_days=7`;
}

function toDays(daily = {}) {
  return (daily.time ?? []).map((date, i) => ({
    date,
    rainMm: daily.precipitation_sum?.[i] ?? null,
    rainProb: daily.precipitation_probability_max?.[i] ?? null,
    tMin: daily.temperature_2m_min?.[i] ?? null,
    tMax: daily.temperature_2m_max?.[i] ?? null,
    windMax: daily.wind_speed_10m_max?.[i] ?? null,
  }));
}

// cells: [{ id, lat, lng }] (at most BATCH_SIZE). Returns [{ id, days }] in input order.
export async function fetchForecasts(cells, { fetchImpl = globalThis.fetch } = {}) {
  if (!cells.length) return [];
  if (cells.length > BATCH_SIZE) throw new Error(`Open-Meteo batch too large: ${cells.length}`);
  const res = await fetchImpl(forecastUrl(cells), { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Open-Meteo request failed with status ${res.status}`);
  const body = await res.json();
  const list = Array.isArray(body) ? body : [body]; // one location → object, many → array
  if (list.length !== cells.length) {
    throw new Error(`Open-Meteo returned ${list.length} forecasts for ${cells.length} cells`);
  }
  return cells.map((c, i) => ({ id: c.id, days: toDays(list[i]?.daily) }));
}
