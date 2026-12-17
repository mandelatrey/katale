# Farm Intel Feed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Scheduled jobs keep a labeled store of weather forecasts and crop/input prices for Ugandan farmers, fetched once per group; farmers get actionable WhatsApp alerts and store-backed answers, coordinators get a per-network dashboard card.

**Architecture:** New `server/intel/` module: geocoded places → demand builder (unique cells and items) → source adapters → `IntelRecord` store. Jobs are plain async functions run by a resumable runner, exposed at `GET /api/jobs/:name` for Vercel Cron (secret-guarded), an npm script, and an opt-in local timer. Alerts, AI tools, WhatsApp commands and the dashboard API all read the store, never the sources (except live weather on a miss).

**Tech Stack:** Node 20 ESM, Express 4, Mongoose 8, vitest + mongodb-memory-server, global `fetch`, Meta WhatsApp Cloud API (template messages), Vercel Cron, React (client).

**Spec:** `docs/superpowers/specs/2026-12-17-farm-intel-feed-design.md`

## Global Constraints

- Uganda only in v1: geocoding uses `countryCode=UG`; currency `UGX`; `Place.country` stored for later.
- Weather cell = lat/lng each rounded to 0.1°; cell id string `"<lat>,<lng>"` with one decimal, e.g. `"0.3,32.6"`.
- Validity: weather `fetchedAt + 24h`; crop prices `+14d`; input prices `+45d`. Weather records older than 30 days are pruned.
- Every price or forecast returned by a tool, API or message carries `asOf` (fetchedAt or observedAt) and `source`.
- Alert thresholds live in `server/intel/config.js`, not inline: heavy rain ≥ 30 mm/day within 3 days; dry spell < 2 mm over 7 days in growing months (Mar–May, Sep–Nov — my call, Uganda's two seasons); price move ≥ 10 %; harvest within 14 days with price ≥ 8-week average; daily send cap 500.
- At most one alert message per farmer per calendar day (EAT, UTC+3).
- Recipients: `role: "farmer"`, `active: true`, `blocked != true`, `messagingConsent.optedIn: true`. Re-checked at send time.
- Coordinator reports: shown immediately with `reported: true`; excluded from alert rules until `corroborated: true` (second report same item + district within ±15 % inside 14 days, or staff confirm).
- WhatsApp outbound alerts and invites use Meta templates (Utility). Template body parameters must be single-line (no `\n`, no tabs) and non-empty.
- Template copy follows `server/whatsapp/templates.js` rules: who/why first line, ≤ 6 lines, numbers as `1,200 kg · 2,400/kg`, reply keywords not links.
- Jobs: `GET /api/jobs/:name` requires `Authorization: Bearer ${CRON_SECRET}`; 401 otherwise, including when `CRON_SECRET` is unset. Each call works for at most `JOB_TIME_BUDGET_MS` (default 8000) then saves a cursor.
- Local scheduler (`JOBS_EVERY`) never runs when `NODE_ENV=production`.
- Never touch production Mongo in tests or scripts (existing rule; `npm run job` refuses `mongodb+srv://` URIs unless `FORCE_JOB=1`).
- All outside HTTP calls go through an injectable `fetchImpl` parameter (default `globalThis.fetch`) so tests never hit the network.
- Commit messages end with the session's co-author trailer lines.

## Review Focus

1. A free-text location that geocodes to nothing (typo, village not in the gazetteer) → that farmer/network gets no weather and is logged once; the job does not fail. (Task 1)
2. An outside source returns non-200, times out, or returns malformed data → the job records the error in `JobRun`, keeps previous records, and WhatsApp answers still state the old data's age. (Tasks 5, 6)
3. The alerts job is invoked twice the same day (cron retry, manual curl, resume after time budget) → no farmer gets a second alert. (Task 9)
4. A farmer sends STOP, or is blocked, after the demand was built but before sending → nothing is sent to them. (Task 9)
5. Two price observations in different units or price types (kg vs 100 kg bag, retail vs wholesale) → never compared for a price-move alert. (Task 8)

---

## File Structure

```
server/intel/
  config.js            thresholds, validity windows, cron schedules
  cells.js             cellId(lat,lng), cellCenter(id)
  places.js            resolvePlace(text) with geocode cache
  cropInputs.js        static crop → input keys map
  store.js             saveRecords, latestRecord, latestSeries, isFresh
  profiles.js          farmerProfile(user), networkProfile(network)
  demand.js            buildDemand() → { cells, crops, inputs }
  sources/openMeteo.js weather adapter (multi-coordinate)
  sources/wfpHdx.js    crop price adapter (WFP Uganda CSV)
  sources/africaFertilizer.js  input price adapter (CSV, URL from env)
  rules.js             pure alert rules
  reports.js           parseReport(text), recordReport(), corroborate()
  invites.js           sendNetworkInvites(), acceptInvite()
server/jobs/
  runner.js            runJob(name, {budgetMs}) with JobRun cursor
  weather.js prices.js alerts.js
  index.js             JOBS registry
  scheduler.js         local JOBS_EVERY timer
server/models/  Place.js IntelRecord.js Input.js JobRun.js IntelRequest.js AlertLog.js NetworkInvite.js
server/routes/  jobs.js intel.js
server/scripts/runJob.js
server/tests/   intel.*.test.js, jobs.*.test.js, fixtures/intel/*
client/src/api/intel.js
client/src/components/NetworkIntelCard.jsx
```

Modified: `server/models/User.js`, `server/index.js`, `server/package.json`, `vercel.json`, `server/whatsapp/{templates.js,signup.js,index.js,intents/parse.js,intents/registry.js,providers/meta.js}`, `server/ai/tools.js`, `server/ai/systemPrompt.js`, `client/src/components/FarmerNetworksView.jsx`, `server/.env.example`.

---

### Task 1: Cells and geocoded places

**Files:**
- Create: `server/intel/config.js`, `server/intel/cells.js`, `server/intel/places.js`, `server/models/Place.js`
- Test: `server/tests/intel.places.test.js`

**Interfaces:**
- Produces:
  - `cellId(lat: number, lng: number) → string` and `cellCenter(id: string) → { lat, lng }`
  - `Place` model: `{ text (lowercased, trimmed, unique), lat, lng, district, country, cellId, status: "ok"|"not_found", resolvedAt }`
  - `resolvePlace(text: string, { fetchImpl? }) → Promise<Place | null>` (null when not found; cached either way)
  - `config.js` exports `INTEL_CONFIG` with every threshold in Global Constraints plus `VALIDITY_MS = { weather, crop_price, input_price }`.

- [ ] **Step 1: Write the failing tests**

```js
it("cellId rounds to 0.1°", () => {
  expect(cellId(0.3476, 32.5825)).toBe("0.3,32.6");
  expect(cellId(-0.05, 30.04)).toBe("-0.1,30.0");   // Math.round on x*10, then toFixed(1)
  expect(cellCenter("0.3,32.6")).toEqual({ lat: 0.3, lng: 32.6 });
});
it("resolvePlace geocodes once and caches", async (ctx) => {
  if (!hasMongo()) return ctx.skip();
  const fetchImpl = vi.fn().mockResolvedValue(okJson({ results: [
    { latitude: 0.8, longitude: 32.5, admin2: "Luwero", country_code: "UG" } ] }));
  const a = await resolvePlace("  Luwero ", { fetchImpl });
  const b = await resolvePlace("luwero", { fetchImpl });
  expect(a.cellId).toBe("0.8,32.5");
  expect(b.cellId).toBe("0.8,32.5");
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(fetchImpl.mock.calls[0][0]).toContain("countryCode=UG");
});
it("resolvePlace returns null for unknown places and caches the miss", async (ctx) => {
  if (!hasMongo()) return ctx.skip();
  const fetchImpl = vi.fn().mockResolvedValue(okJson({}));
  expect(await resolvePlace("Xyzzyville", { fetchImpl })).toBeNull();
  expect(await resolvePlace("xyzzyville", { fetchImpl })).toBeNull();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
it("resolvePlace tries the part before the comma's last segment", async (ctx) => {
  // "Kalerwe, Kampala" → search "Kalerwe, Kampala"; on no result, search "Kampala"
});
```
Shared test helpers live in `server/tests/helpers/` (not matched by the `*.test.js` include): `okJson(body)` is a small helper in `server/tests/helpers/http.js` returning `{ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }`.

- [ ] **Step 2: Run — expect FAIL (modules missing)**
Run: `cd server && npx vitest run tests/intel.places.test.js`

- [ ] **Step 3: Implement** `cells.js`, `config.js`, `Place` model, `resolvePlace`. Geocode URL: `https://geocoding-api.open-meteo.com/v1/search?name=<encoded>&count=1&countryCode=UG`. District = `results[0].admin2 ?? admin1 ?? name`. A network error (fetch throws or `!ok`) returns null **without** caching a miss.

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat(intel): geocoded places and 0.1° weather cells`

---

### Task 2: The store and its models

**Files:**
- Create: `server/models/{IntelRecord,Input,JobRun,IntelRequest}.js`, `server/intel/store.js`
- Test: `server/tests/intel.store.test.js`

**Interfaces:**
- Produces:
  - `IntelRecord`: `{ topic: "weather"|"crop_price"|"input_price", item: String|null, place: String, payload: Mixed, source, sourceUrl, observedAt: Date, fetchedAt: Date, validUntil: Date, origin: "scheduled"|"live"|"reported", reportedBy: ObjectId, district: String, corroborated: Boolean (default true; false for reported), market: ObjectId }`. Index `{ topic:1, item:1, place:1, fetchedAt:-1 }`. Price payload: `{ price, unit, currency, priceType }`. Weather payload: `{ days: [{ date, rainMm, rainProb, tMin, tMax, windMax }] }`.
  - `Input`: `{ key (same rules as Commodity.key), label, category: "fertilizer"|"pesticide"|"seed"|"other", defaultUnit, active }`.
  - `JobRun`: `{ job, startedAt, finishedAt, status: "running"|"partial"|"done"|"failed", cursor: Mixed, counts: Mixed, errors: [String] }`.
  - `IntelRequest`: `{ topic, item, place, requestedAt, servedAt }`.
  - `saveRecords(records: Partial<IntelRecord>[], { origin }) → Promise<number>` — fills `fetchedAt=now`, `validUntil` from `VALIDITY_MS[topic]`.
  - `latestRecord({ topic, item?, place }) → Promise<IntelRecord|null>`
  - `latestSeries({ topic, item, place, since: Date }) → Promise<IntelRecord[]>` oldest first
  - `isFresh(record, now = new Date()) → boolean`
  - `pruneWeather(now) → Promise<number>`

- [ ] **Step 1: Write failing tests** — `saveRecords` sets `validUntil` to exactly `fetchedAt + 14d` for `crop_price`, `+24h` for weather; `latestRecord` returns the newest of three; `isFresh` false one ms after `validUntil`; `pruneWeather` deletes weather older than 30 days and keeps prices of any age.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement** models and `store.js`.
- [ ] **Step 4: Run — expect PASS**
- [ ] **Step 5: Commit** `feat(intel): labeled intel store`

---

### Task 3: Farmer crops, crop→inputs, profiles and demand

**Files:**
- Modify: `server/models/User.js` — add `crops: [String]` (commodity keys, default `[]`), `cropsAskedAt: Date`, `intelPrefs: { weekly: { type: Boolean, default: false } }`
- Create: `server/intel/cropInputs.js`, `server/intel/profiles.js`, `server/intel/demand.js`, `server/seedInputs.js` (+ `"seed:inputs"` script)
- Test: `server/tests/intel.demand.test.js`

**Interfaces:**
- Consumes: `resolvePlace` (Task 1).
- Produces:
  - `CROP_INPUTS: Record<cropKey, inputKey[]>` — seed at least: maize → `dap, can, urea, fall_armyworm_pesticide`; beans → `dap, npk_17_17_17, bean_fungicide`; coffee → `npk_17_17_17, coffee_fungicide`; matooke → `npk_17_17_17, banana_weevil_pesticide`; irish_potatoes → `npk_17_17_17, potato_fungicide`. `seedInputs.js` upserts an `Input` for every key used.
  - `cropKeyFor(label: string, commodities) → string|null` — matches `Commodity.key` or `label` case-insensitively ("Maize" → "maize").
  - `farmerProfile(user, { networks? }) → Promise<{ userId, phoneE164, place: Place|null, crops: string[], inputs: string[], nearHarvest: [{ crop, readyDate }] }>` — place from `user.location`, else first network's `location`; crops = `user.crops` ∪ crops of networks whose `contact.phoneE164` or `members.phoneE164` equals the user's phone; near-harvest = network crops with `readyDate` within 21 days.
  - `networkProfile(network) → Promise<{ networkId, place, crops, inputs, nearHarvest }>`
  - `buildDemand() → Promise<{ cells: Map<cellId, {lat,lng}>, crops: Set<string>, inputs: Set<string>, unresolved: string[] }>` over all farmer recipients (Global Constraints) and all networks; members without a phone contribute nothing.

- [ ] **Step 1: Write failing tests**

```js
it("batches farmers and networks into unique cells and items", async (ctx) => {
  if (!hasMongo()) return ctx.skip();
  await seedPlaces({ luwero: "0.8,32.5", masaka: "-0.3,31.7" });    // helpers/intel.js: Place docs, no fetch
  // helpers/intel.js also exports farmer(phone, { location, crops, optedIn = true }) → User fields
  await Commodity.create([{ key: "maize", label: "Maize" }, { key: "beans", label: "Beans" }]);
  await FarmerNetwork.create({ name: "N1", location: "Luwero", crops: [{ crop: "Maize" }],
    contact: { name: "C", phoneE164: "+256700000001" } });
  await User.create([
    farmer("+256700000002", { location: "Luwero", crops: ["maize"] }),
    farmer("+256700000003", { location: "Masaka", crops: ["beans"] }),
    farmer("+256700000004", { location: "Masaka", optedIn: false, crops: ["coffee"] }), // ignored
  ]);
  const d = await buildDemand();
  expect([...d.cells.keys()].sort()).toEqual(["-0.3,31.7", "0.8,32.5"]);
  expect([...d.crops].sort()).toEqual(["beans", "maize"]);
  expect(d.inputs.has("dap")).toBe(true);
  expect(d.inputs.has("coffee_fungicide")).toBe(false);
});
it("farmerProfile merges own crops with network crops by phone", ...);
it("unresolvable location lands in unresolved, not in cells", ...);
```

- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run — expect PASS** (also run `npx vitest run tests/signup.test.js tests/auth.test.js` to confirm the User change breaks nothing)
- [ ] **Step 5: Commit** `feat(intel): farmer crops, crop inputs and batched demand`

---

### Task 4: Job runner, routes, script, local scheduler, Vercel crons

**Files:**
- Create: `server/jobs/runner.js`, `server/jobs/index.js`, `server/jobs/scheduler.js`, `server/routes/jobs.js`, `server/scripts/runJob.js`
- Modify: `server/index.js` (mount `/api/jobs` **before** any auth middleware; start scheduler when `JOBS_EVERY` set and not production), `server/package.json` (`"job": "node scripts/runJob.js"`), root `package.json` (`"job": "npm --prefix server run job --"`), `vercel.json`, `server/.env.example` (`CRON_SECRET`, `JOB_TIME_BUDGET_MS`, `JOBS_EVERY`, `AFRICAFERTILIZER_CSV_URL`, `WFP_UGA_CSV_URL`, `META_TEMPLATE_LANG`)
- Test: `server/tests/jobs.runner.test.js`

**Interfaces:**
- Produces:
  - A job is `{ name, step: async (cursor, ctx) => ({ cursor, done: boolean, counts?: object }) }`. `step` does one chunk.
  - `runJob(name, { budgetMs = Number(process.env.JOB_TIME_BUDGET_MS) || 8000, now = () => Date.now(), deps = {} }) → Promise<JobRun>` — resumes the latest `partial` run of that job from today (UTC) or starts one; loops `step` until `done` or budget spent; saves `cursor`, merges `counts`, sets status `done`/`partial`; a thrown error appends to `errors`, sets `failed`, and is not rethrown.
  - `JOBS: Record<"weather"|"prices"|"alerts", Job>` (filled by Tasks 5, 6, 9; Task 4 registers a `noop` job for tests only via `deps`).
  - Route `GET /api/jobs/:name` → `{ job, status, counts, errors }`; 401 without the bearer secret; 404 unknown job.
  - `vercel.json` gains:
    ```json
    "crons": [
      { "path": "/api/jobs/weather", "schedule": "0 2 * * *" },
      { "path": "/api/jobs/prices",  "schedule": "0 3 * * 1" },
      { "path": "/api/jobs/alerts",  "schedule": "30 3 * * *" }
    ]
    ```
  - Self-continuation (spec: "re-invokes itself once if work remains, best effort"): when a route call ends `partial` and `hop < 5` (query `?hop=n`, default 0), the route schedules `fetch(<own origin>/api/jobs/:name?hop=n+1, { headers: { Authorization: Bearer … } })` inside `waitUntil` from `@vercel/functions` (already a dependency) and does not await it. Otherwise the next scheduled run resumes from the cursor.
  - `scheduler.js`: `startLocalScheduler(every: string)` parses `"2m"`/`"30s"`/`"1h"`; runs weather → prices → alerts in sequence each tick; returns a stop function.
  - `runJob.js`: `npm run job -- weather` connects with `MONGODB_URI`, refuses `mongodb+srv://` unless `FORCE_JOB=1`, runs `runJob` with a large budget, prints the JobRun, exits.

- [ ] **Step 1: Write failing tests** — a fake 3-chunk job with `budgetMs: 0` produces `partial` after one chunk and `done` after three calls with the cursor carried; a throwing step yields `failed` with the message in `errors`; route returns 401 with no header, 401 with wrong secret, 401 when `CRON_SECRET` unset even with `Bearer undefined`, 200 with the right one (supertest); a `partial` result with `hop=0` triggers one self-fetch to `?hop=1` (inject the fetch), `hop=5` triggers none.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run — expect PASS**; also `node -e "JSON.parse(require('fs').readFileSync('vercel.json'))"` from repo root.
- [ ] **Step 5: Commit** `feat(jobs): resumable job runner, cron routes and local triggers`

---

### Task 5: Weather adapter and weather job

**Files:**
- Create: `server/intel/sources/openMeteo.js`, `server/jobs/weather.js`
- Test: `server/tests/jobs.weather.test.js`, fixture `server/tests/fixtures/intel/open-meteo-2cells.json`

**Interfaces:**
- Consumes: `buildDemand`, `saveRecords`, `pruneWeather`, `cellCenter`.
- Produces:
  - `fetchForecasts(cells: {id,lat,lng}[], { fetchImpl }) → Promise<{ id, days }[]>` — one request per batch of ≤ 50 cells: `https://api.open-meteo.com/v1/forecast?latitude=a,b&longitude=c,d&daily=precipitation_sum,precipitation_probability_max,temperature_2m_min,temperature_2m_max,wind_speed_10m_max&timezone=Africa/Kampala&forecast_days=7`. Response is an array when >1 location, an object when 1 — normalise. Maps to `days: [{ date, rainMm, rainProb, tMin, tMax, windMax }]`.
  - `JOBS.weather.step(cursor)` — cursor `{ cells: string[], i }` built on first step from `buildDemand()`; each step fetches one batch, saves `topic: "weather", place: cellId, source: "Open-Meteo"`; last step calls `pruneWeather`.
  - `getForecastForCell(cellId, { fetchImpl }) → Promise<IntelRecord>` — store if fresh, else live fetch one cell, save with `origin: "live"`, return it (used by Task 10).

- [ ] **Step 1: Write failing tests** — two demand cells → exactly one fetch call containing both latitudes, two `IntelRecord`s saved with 7 days each; single-cell response object normalised; `fetchImpl` returning `{ ok:false, status:503 }` → JobRun `failed`, existing older weather record still returned by `latestRecord`; `getForecastForCell` makes no fetch when a fresh record exists and one fetch (saved `origin:"live"`) when stale.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**; register in `JOBS`.
- [ ] **Step 4: Run — expect PASS**
- [ ] **Step 5: Commit** `feat(intel): daily batched weather job and live cell lookup`

---

### Task 6: Price adapters and prices job

**Files:**
- Create: `server/intel/sources/wfpHdx.js`, `server/intel/sources/africaFertilizer.js`, `server/jobs/prices.js`
- Test: `server/tests/jobs.prices.test.js`, fixtures `server/tests/fixtures/intel/wfp_uga_sample.csv`, `africafertilizer_ug_sample.csv`

**Interfaces:**
- Consumes: `buildDemand`, `saveRecords`, `IntelRequest`, `Market`, `Price`, `Commodity`, `Input`.
- Produces:
  - Adapter shape: `{ name, topic, fetch({ items: Set<string>, fetchImpl }) → Promise<Observation[]> }` where `Observation = { item, place, district, marketName, lat, lng, price, unit, currency, priceType, observedAt, source, sourceUrl }`.
  - `wfpHdx`: downloads `process.env.WFP_UGA_CSV_URL` (default: the HDX "wfp_food_prices_uga.csv" resource URL — the implementer copies the current link from data.humdata.org and records it in `.env.example`). Parses columns `date, admin1, admin2, market, latitude, longitude, category, commodity, unit, priceflag, pricetype, currency, price`. Keeps rows whose commodity maps via `cropKeyFor` to a demanded crop, `currency === "UGX"`, and date within the last 120 days. Skips the HDX tag row (second line starting with `#`). `place` = `market:<Market _id>`, matching an existing `Market` by case-insensitive name within the same district, else creating a `Market` (`marketType: "retail"`, coordinates from the row, `region: admin1`, `district: admin2`).
  - `africaFertilizer`: if `AFRICAFERTILIZER_CSV_URL` unset, returns `[]` and the job records `"africafertilizer: no URL configured"` in `counts.skipped`. Otherwise parses product + price per unit + date for Uganda; product names map to input keys through a table in the adapter (`DAP→dap`, `Urea→urea`, `CAN→can`, `NPK 17-17-17→npk_17_17_17`); `place = "country:UG"`, `topic: "input_price"`.
  - CSV parsing: a small quoted-field parser in `server/intel/sources/csv.js` (`parseCsv(text) → string[][]`); no new dependency.
  - `JOBS.prices.step` — one adapter per step (cursor `{ i }`); demand = `buildDemand()` items ∪ unserved `IntelRequest` items; saves `IntelRecord`s (dedupe: skip if a record with same topic/item/place/observedAt exists) and, for crop prices, inserts `Price` rows `{ market, commodity, price, unit, currency, priceType, recordedAt: observedAt, source }` with the same dedupe; marks served `IntelRequest`s.
  - A failed adapter is recorded in `errors` and the job moves to the next adapter (it does not stop the run).

- [ ] **Step 1: Write failing tests** — fixture with maize (demanded), coffee (not demanded), a USD row and an old row → only the recent UGX maize rows saved, as both `IntelRecord` and `Price`; running the job twice creates no duplicates; a CSV market whose name and district match an existing `Market` (case-insensitive) reuses it, an unmatched one creates a new `Market`; fertilizer fixture yields `input_price` records at `country:UG`; WFP adapter throwing still lets AfricaFertilizer run and `errors` has one entry.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**; register in `JOBS`.
- [ ] **Step 4: Run — expect PASS**
- [ ] **Step 5: Commit** `feat(intel): weekly price job with WFP and AfricaFertilizer adapters`

---

### Task 7: Nearest-market price lookup

**Files:**
- Create: `server/intel/prices.js`
- Test: `server/tests/intel.prices.test.js`

**Interfaces:**
- Consumes: `IntelRecord`, `Market` (2dsphere), `isFresh`.
- Produces:
  - `priceFor({ item, place: Place|null, topic }) → Promise<null | { item, price, unit, currency, priceType, market: {id,name,district}|null, source, asOf, fresh, reported, corroborated, changePct: number|null, avg8w: number|null }>`
    - crop: nearest `Market` (by `$near` from `place`) having a `crop_price` record for `item` within its validity window; if none fresh, the nearest with any record (`fresh:false`). Without a place: the most recent record anywhere.
    - crop fallback: if no market has a record, the newest `district:<farmer's district>` reported record (`reported:true`).
    - input: `country:UG` record, else the newest corroborated-or-reported record in the farmer's district.
    - `changePct` vs the previous record at the **same place with same unit and priceType**; null if none. `avg8w` over the same series for the last 56 days.

- [ ] **Step 1: Write failing tests** — two markets 5 km and 60 km from the place, both with maize → returns the 5 km one; 5 km market only stale → returns 60 km fresh one; previous record in `"100 kg bag"` and current in `"kg"` → `changePct: null`; `avg8w` excludes records older than 56 days.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run — expect PASS**
- [ ] **Step 5: Commit** `feat(intel): nearest-market price lookup with change and 8-week average`

---

### Task 8: Alert rules

**Files:**
- Create: `server/intel/rules.js`
- Test: `server/tests/intel.rules.test.js`

**Interfaces:**
- Consumes: `INTEL_CONFIG`.
- Produces: `evaluateAlerts({ forecast: {days}|null, prices: PriceFor[], nearHarvest: [{crop, readyDate, price: PriceFor|null}], today: Date }) → Alert[]` where `Alert = { kind: "heavy_rain"|"dry_spell"|"price_move"|"harvest_price", line: string }`. Pure function, no DB.
  - `heavy_rain`: first day in `days[0..2]` with `rainMm ≥ 30` → `"Heavy rain Thu (≈40 mm). Hold off spraying and drying."`
  - `dry_spell`: sum of 7 days `< 2` and `today`'s month (EAT) in growing months → `"Dry week ahead (under 2 mm). Plan watering."`
  - `price_move`: `|changePct| ≥ 10` and `corroborated !== false` → `"Maize 1,150/kg at Kalerwe, up 9%."` style: `"<Label> <price>/<unit> at <market>, up|down <n>%."`
  - `harvest_price`: `readyDate` within 14 days and `price.price ≥ price.avg8w` → `"Your maize is ready soon; price at Kalerwe is above its 8-week average."`
  - Numbers formatted with the shared formatter in `server/whatsapp/textFormat.js` (thousands separators).

- [ ] **Step 1: Write failing tests** — one per rule firing and not firing at its boundary (29.9 mm no, 30 mm yes; 9.9 % no, 10 % yes; dry spell in July no, in October yes; harvest 15 days out no, 14 yes); a `reported`, uncorroborated price with +40 % change → no alert; `forecast: null` → no weather alerts and no throw.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run — expect PASS**
- [ ] **Step 5: Commit** `feat(intel): alert rules`

---

### Task 9: Alerts job and template sending

**Files:**
- Create: `server/models/AlertLog.js`, `server/jobs/alerts.js`
- Modify: `server/whatsapp/providers/meta.js` (add `sendTemplate`), `server/whatsapp/templates.js` (add `intelAlertParams`, `weeklyIntelParams`)
- Test: `server/tests/jobs.alerts.test.js`

**Interfaces:**
- Consumes: `farmerProfile`, `latestRecord`/`getForecastForCell` (store only here — no live fetch in the job), `priceFor`, `evaluateAlerts`.
- Produces:
  - `metaProvider.sendTemplate({ to, name, params: string[], lang = process.env.META_TEMPLATE_LANG || "en" }) → Promise<void>` posting `{ messaging_product: "whatsapp", to, type: "template", template: { name, language: { code: lang }, components: [{ type: "body", parameters: params.map(text => ({ type: "text", text })) }] } }` to `/{PHONE_NUMBER_ID}/messages`. Throws if any param contains `\n`/`\t` or is empty.
  - Meta templates (submitted by the team; names fixed here):
    - `agribridge_farm_update` (Utility): `Agribridge update for {{1}}` / `{{2}}` / `Reply PRICES for more, LESS for fewer alerts.`
    - `agribridge_weekly_summary` (Utility): `Agribridge weekly summary for {{1}}` / `{{2}}` / `Reply LESS to stop weekly summaries.`
  - `intelAlertParams({ placeName, alerts }) → [placeName, alerts.map(a => a.line).join(" · ")]`.
  - `AlertLog`: `{ user: ObjectId, day: "YYYY-MM-DD" (EAT), kind: "alert"|"weekly", sentAt, lines: [String] }`, unique index `{ user:1, day:1, kind:1 }`.
  - `JOBS.alerts.step` — cursor `{ lastUserId }`, 50 users per step ordered by `_id`; for each: re-read the user and skip unless recipient criteria hold; build profile, evaluate; if alerts, **insert AlertLog first** (duplicate key → skip, already sent), then `sendTemplate`; on Mondays (EAT) users with `intelPrefs.weekly` also get the weekly summary (top 3 price lines for their crops + 7-day rain total). Stop sending once today's `AlertLog` count reaches `dailySendCap`; record `counts.capped`.
  - The job takes `deps.send` (defaults to `metaProvider.sendTemplate`) so tests inject a spy.

- [ ] **Step 1: Write failing tests**
  - farmer with heavy-rain forecast in their cell → `send` called once with name `agribridge_farm_update` and params without `\n`.
  - running the job a second time the same day → `send` not called again.
  - user set `active:false` after seeding (simulating STOP) → not sent.
  - no alerts firing → not sent, no AlertLog.
  - `dailySendCap: 1` with two eligible farmers → one send, `counts.capped === 1`.
  - Monday + `intelPrefs.weekly` → weekly template sent; Tuesday → not.
  - `sendTemplate` rejects `"a\nb"`.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**; register in `JOBS`.
- [ ] **Step 4: Run — expect PASS**
- [ ] **Step 5: Commit** `feat(intel): daily alerts job with one-per-day guard and send cap`

---

### Task 10: AI tools that answer from the store

**Files:**
- Modify: `server/ai/tools.js`, `server/ai/systemPrompt.js`
- Create: `server/intel/answers.js`
- Test: `server/tests/intel.answers.test.js` (+ extend `tests/agent.test.js` only if it enumerates tool names)

**Interfaces:**
- Consumes: `resolvePlace`, `farmerProfile`, `getForecastForCell`, `priceFor`, `IntelRequest`.
- Produces:
  - `weatherAnswer({ place?: string, user }) → Promise<{ place, asOf, source, origin, days } | { status: "place_unknown", place }>` — place text defaults to the user's profile place.
  - `priceAnswer({ item: string, place?: string, user }) → Promise<{ ...PriceFor, label } | { status: "not_available", item, place }>` — resolves `item` against `Commodity` then `Input` (key or label, case-insensitive); never fetches; on miss inserts an `IntelRequest` (dedupe unserved same topic/item/place) and returns `not_available`.
  - Tools: `get_weather_forecast` (`{ place?: string }`) and `get_stored_prices` (`{ item: string, place?: string }`), descriptions telling the model these cover crops **and** farm inputs (fertilizer, pesticide, seed) and that results include `asOf`/`source`.
  - System prompt addition (verbatim): `When you answer with data from get_stored_prices or get_weather_forecast, say where it came from and when, e.g. "Based on prices gathered 15 Dec from WFP:". If a price is marked reported, say "reported by a coordinator". If a tool returns not_available, say you don't have a recent price for it in their area yet and that you've added it to the next update.`

- [ ] **Step 1: Write failing tests** — `priceAnswer` for an item with no records → `not_available` and exactly one `IntelRequest` after two calls; `priceAnswer("DAP")` resolves the input and returns the `country:UG` record with `asOf`; `weatherAnswer` with a stale record calls the live fetch (inject `fetchImpl`), with a fresh one does not; `priceAnswer` never calls `fetchImpl`.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run — expect PASS**; full suite `cd server && npx vitest run`.
- [ ] **Step 5: Commit** `feat(ai): weather and stored-price tools with source and date`

---

### Task 11: Crops on WhatsApp (sign-up step, ask-once, WEEKLY/LESS)

**Files:**
- Modify: `server/whatsapp/signup.js`, `server/whatsapp/templates.js`, `server/whatsapp/index.js`, `server/whatsapp/intents/parse.js`, `server/whatsapp/router.js`
- Create: `server/intel/crops.js`
- Test: extend `server/tests/signup.test.js`, new `server/tests/whatsapp.crops.test.js`

**Interfaces:**
- Produces:
  - `parseCrops(text, commodities) → string[]` — splits on `,`, `;`, ` and `, `&`; matches each part to a commodity key/label case-insensitively; returns unique keys; `[]` if none.
  - Sign-up: after the consent answer, new state `signup_crops`; reply `t.signupAskCrops()` = `What do you grow? For example *maize, beans*.\nReply *SKIP* if you'd rather not say.`; then create the farmer with `crops` (SKIP → `[]`). Unrecognised answer → `t.signupAskCropsAgain()` once, then create with `[]`.
  - Ask-once: in `processInboundMessage`, after the reply is built for a `farmer` with `crops.length === 0` and no `cropsAskedAt`, if `classifyIntent(text).intent === "price_check"`, append `\n\nTell me what you grow (e.g. *maize, beans*) and I'll send price alerts for it.` and set `cropsAskedAt`.
  - Next message from such a farmer (`cropsAskedAt` set, `crops` empty) whose `parseCrops` is non-empty and whose text has no other words than crop names/separators → save `crops`, reply `t.cropsSaved({ crops })`, skip the AI.
  - Exact commands: `WEEKLY` → `intel_weekly_on` (sets `intelPrefs.weekly=true`, reply confirms); `LESS` keeps its intent and now also sets `intelPrefs.weekly=false`. Add `WEEKLY` to `COMPLIANCE_COMMAND` handling so it bypasses the AI.

- [ ] **Step 1: Write failing tests** — sign-up conversation name → district → YES → "maize and beans" creates a user with `crops: ["maize","beans"]`; SKIP → `[]`; existing farmer without crops asking "maize price" gets the appended line and `cropsAskedAt` set; next message "Maize, beans" saves crops and does not call the agent; `parseCrops("I grow maize")` → `["maize"]` but the bare-list check rejects it (only bare lists are captured); WEEKLY toggles on, LESS off.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run — expect PASS**; `npx vitest run tests/whatsapp.test.js tests/webhook.test.js tests/signup.test.js`.
- [ ] **Step 5: Commit** `feat(whatsapp): record farmers' crops and weekly summary opt-in`

---

### Task 12: Coordinator price reports and corroboration

**Files:**
- Create: `server/intel/reports.js`
- Modify: `server/whatsapp/intents/{registry.js,classify.js,parse.js}`, `server/whatsapp/router.js`, `server/whatsapp/formatter.js`
- Test: `server/tests/intel.reports.test.js`

**Interfaces:**
- Consumes: `Input`, `Commodity`, `resolvePlace`, `saveRecords`.
- Produces:
  - `parseReport(text) → null | { itemText, unit, price, placeText }` — pattern `<item words> <qty><unit> <price> <place words>`, e.g. `"DAP 50kg 165000 Luwero"` → `{ itemText: "DAP", unit: "50 kg", price: 165000, placeText: "Luwero" }`; also accepts `165,000` and `UGX 165000`; units `kg|g|l|ml|bag` with a quantity.
  - `recordReport({ parsed, user }) → Promise<IntelRecord>` — resolves the item (input first, then commodity; unknown → throws `HttpError(400, "Unknown item")`), resolves place to district; saves `origin:"reported"`, `topic` by item kind, `place: "district:<district>"`, `reportedBy`, `corroborated:false`, `source: "Coordinator report"`; then calls `corroborate(record)`.
  - `corroborate(record) → Promise<boolean>` — if another reported record for the same item + district + unit, from a **different** `reportedBy`, within 14 days, has price within ±15 %, set `corroborated:true` on both.
  - `confirmReport(id, actor) → Promise<IntelRecord>` — staff/admin only; sets `corroborated:true`.
  - Intent `report_price` (`risk: "write"`, minConfidence 0.9) matched by a rule when `parseReport` succeeds; router allows it only for `coordinator`, `staff`, `admin`; others get `kind: "not_permitted"`. Reply: `Thanks. Recorded DAP 50 kg at 165,000 in Luwero. It shows as "reported" until confirmed.`

- [ ] **Step 1: Write failing tests** — parse examples above plus `"maize price?"` → null; farmer sending a report → not permitted, nothing saved; coordinator report → `corroborated:false`; second coordinator, 170000 → both corroborated; same coordinator twice → not corroborated; 200000 (> 15 %) → not corroborated; `confirmReport` by staff → corroborated, by coordinator → 403.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run — expect PASS**
- [ ] **Step 5: Commit** `feat(intel): coordinator price reports with corroboration`

---

### Task 13: Network member invites

**Files:**
- Create: `server/models/NetworkInvite.js`, `server/intel/invites.js`
- Modify: `server/routes/farmerNetworks.js` (new route), `server/whatsapp/index.js` (unregistered-sender branch), `server/whatsapp/templates.js`
- Test: `server/tests/intel.invites.test.js`

**Interfaces:**
- Produces:
  - Meta template `agribridge_network_invite` (Utility): `{{1}} added you to {{2}} on Agribridge.` / `We can send you weather and price alerts for your crops.` / `Reply YES to join, or STOP to say no.` — the rendered text is stored as consent copy.
  - `NetworkInvite`: `{ network, phoneE164, memberId, invitedBy, sentAt, status: "sent"|"accepted"|"declined", copy }`, unique `{ network, phoneE164 }`.
  - `sendNetworkInvites({ networkId, actor, send }) → Promise<{ sent, skipped }>` — members with a phone, no existing User with consent, no prior invite; coordinators only for their own networks (reuse `getFarmerNetworkById` scoping).
  - Route `POST /api/farmer-networks/:id/invites` (admin, staff, coordinator) → `{ sent, skipped }`.
  - `acceptInvite({ phoneE164, text }) → Promise<User|null>` — called first in the unregistered-sender branch: if a `sent` invite exists and text matches YES, creates `role:"farmer"` user (`name` from the member, `location` = network location, `signupChannel:"team"`, `phoneVerified:true`, `messagingConsent: { optedIn:true, optedInAt, copy }`), marks accepted, replies `t.inviteAccepted({ first_name, network })`; STOP → `declined`, reply `t.paused()`; anything else → falls through to normal sign-up.

- [ ] **Step 1: Write failing tests** — invites go only to members with phones, once; coordinator cannot invite for another network (403); YES from invited phone creates an opted-in farmer whose `farmerProfile` crops equal the network's crops; STOP marks declined and creates no user; YES from an uninvited phone goes to normal sign-up.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run — expect PASS**
- [ ] **Step 5: Commit** `feat(networks): invite members to opt in to alerts`

---

### Task 14: Dashboard API

**Files:**
- Create: `server/routes/intel.js`, `server/services/intel.js`
- Modify: `server/index.js` (mount `/api/intel`)
- Test: `server/tests/intel.api.test.js`

**Interfaces:**
- Consumes: `networkProfile`, `latestRecord`, `priceFor`, `evaluateAlerts`, `JobRun`, `confirmReport`.
- Produces (all behind `requireAuth`, roles admin/staff/coordinator; coordinators scoped via `getFarmerNetworkById`):
  - `GET /api/intel/networks/:id` → `{ networkId, place: { name, cellId } | null, weather: { asOf, source, days, flags: string[] } | null, prices: [{ item, label, kind: "crop"|"input", price, unit, currency, changePct, market, source, asOf, fresh, reported, corroborated, recordId }], harvest: [{ crop, readyDate, price, avg8w }] }`
  - `GET /api/intel/freshness` → `[{ job, lastSuccessAt, lastStatus, lastErrors }]` for weather, prices, alerts.
  - `POST /api/intel/reports/:id/confirm` → admin/staff only.

- [ ] **Step 1: Write failing tests** — coordinator gets 404/403 for a network they are not linked to; response for a seeded network includes weather days and a maize price with `source` and `asOf`; freshness lists the last `done` run per job; confirm by coordinator → 403.
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run — expect PASS**
- [ ] **Step 5: Commit** `feat(intel): dashboard API for network intel and data freshness`

---

### Task 15: Network intel card in the web app

**Files:**
- Create: `client/src/api/intel.js`, `client/src/components/NetworkIntelCard.jsx`, `server/scripts/seedIntelDemo.js` (`"seed:intel-demo"` script: writes weather, crop-price, input-price and one reported record for every seeded network so the card can be seen without outside sources; refuses `mongodb+srv://`)
- Modify: `client/src/components/FarmerNetworksView.jsx` (render the card in a network's detail; it is used by both the coordinator portal and the team's Networks page, which is where staff see it — my call in place of a separate dashboard panel), `client/src/api/index.js`

**Interfaces:**
- Consumes: Task 14 endpoints; `api.get`/`api.post` from `client/src/api/client.js`.
- Produces: `NetworkIntelCard({ networkId, canConfirm: boolean })` showing:
  - 7-day strip: day, rain mm, max temp; days that trip a flag are highlighted with the accent colour.
  - Prices table: item, price/unit, change % (▲/▼), market, "source · date"; reported rows tagged "Reported" with a Confirm button when `canConfirm`.
  - Harvest list: crop, ready date, current vs 8-week average.
  - Footer line: "Weather updated 17 Dec 05:02 · Prices updated 15 Dec" from `/api/intel/freshness`; stale (> 2× validity) in the warning colour.
  - "Invite members to alerts" button (calls Task 13 route) showing `sent/skipped`.
  - Loading and empty states ("No location set for this network" when `place` is null).
  - Styling follows `.impeccable.md`: dense table, existing CSS variables (`--line`, `--text-muted`, `--accent`), no new colours or icons beyond `Icons.jsx`.

- [ ] **Step 1: Implement** the API module and card.
- [ ] **Step 2: Build** — `cd client && npm run build` → exits 0.
- [ ] **Step 3: Run and look** — start Mongo + `npm run dev` with seeded data (`npm run seed`, `npm --prefix server run seed:inputs`, `npm --prefix server run seed:intel-demo`); open a network as a coordinator and as staff; screenshot desktop and mobile widths. Check: values show source and date, the Confirm button appears only for staff.
- [ ] **Step 4: Commit** `feat(client): network intel card for coordinators and staff`

---

### Task 16: Launch checklist (docs)

**Files:**
- Modify: `README.md` (new "Farm intel feed" section)

- [ ] **Step 1: Write** the section: env vars (`CRON_SECRET` ≥ 16 random chars, `WFP_UGA_CSV_URL`, `AFRICAFERTILIZER_CSV_URL`, `META_TEMPLATE_LANG`, `JOB_TIME_BUDGET_MS`, `JOBS_EVERY`); the three template names and exact copy to submit to Meta as Utility; `npm run seed:inputs`; how to run jobs locally (`npm run job -- weather`), on a timer (`JOBS_EVERY=2m npm run dev`), against a deployment (`curl -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/jobs/weather`), and with cron-job.org for faster testing; Hobby limits (once a day, may fire anytime within the hour).
- [ ] **Step 2: Verify** full suite `cd server && npx vitest run` → all pass (DB tests may skip only if mongodb-memory-server is unavailable — say so in the commit if they did).
- [ ] **Step 3: Commit** `docs: farm intel feed setup and launch checklist`
