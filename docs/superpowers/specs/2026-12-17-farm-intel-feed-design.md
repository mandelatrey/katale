# Farm Intel Feed — Design

Date: 2026-12-17
Status: Draft for approval (review questions answered)

## Intent

Give East African farmers a reason to rely on Agribridge every day: weather
for their area and prices for what they sell (crops) and what they buy
(fertilizer, pesticides, seed), limited to what matters to *that* farmer.
Farmers get it as WhatsApp alerts; coordinators and staff see it on a
dashboard. The data keeps itself current without anyone entering it.

## Goals

- Scheduled background jobs keep a labeled store of weather forecasts and
  crop/input prices fresh, on their own schedule, regardless of demand.
- Fetch once per **group**, not per farmer: farmers are batched by location
  cell and by crop/input, and each unique group is fetched once per refresh.
- Everything fetched is labeled (topic, place, source, fetched-at, valid-until)
  and stored, so later questions on the same topic are answered from the store.
- When the WhatsApp AI answers from stored data it tells the farmer so, with
  the date and source ("Prices gathered 15 Dec from RATIN: …").
- Weather questions the store does not cover are fetched live, answered, and
  saved. Price questions are always answered from the store (with its age), or
  "we don't have that yet" plus queuing it for the next refresh.
- WhatsApp alerts only when something is actionable; dashboard card for
  coordinators/staff showing the same filtered data.

## Non-goals

- No spray-window or crop-stage advice in v1 (needs crop-stage data we don't
  have). *(My call.)*
- No per-farmer fetching, ever.
- No live price fetching on question.
- No paid data sources in v1.
- No new hosting or worker service in v1.
- Not a general weather app: no hourly charts, radar, etc.

## Anti-goals (failure even if it "works")

- Farmers receive a daily dump they learn to ignore. Silence is the default;
  alerts must clear a relevance + change threshold.
- A stale price presented as current. Every price shown or spoken carries its
  date and source.
- An outside-source outage breaks WhatsApp replies. The store is the read path;
  a failed refresh leaves the last good data in place, marked by its age.
- Production database touched by local testing (existing rule: local Docker
  Mongo only).

## Constraints (found in the codebase)

- Hosting: Vercel **Hobby**. Scheduled jobs run at most once per day and timing
  is approximate within the hour; functions have a short time limit. Jobs must
  process work in chunks and resume.
- Stack: Express server (`server/index.js`), Mongo via Mongoose, vitest +
  mongodb-memory-server for tests. Routes use `handler()` / `actorFromRequest`
  (`server/lib/routeAdapter.js`); business logic lives in `server/services/`.
- Prices today: `Price` docs seeded by hand (`server/seed.js`), keyed by
  `Commodity.key`, tied to a `Market`. No input (fertilizer/pesticide) concept.
- Locations are free text: `User.location` (WhatsApp sign-up stores the district
  there), `FarmerNetwork.location`. Nothing is geocoded.
- Crops per farmer: known for farmer networks (`FarmerNetwork.crops[]` with
  `readyDate`) and their members (matched by `phoneE164`). WhatsApp self-sign-up
  farmers have a district but **no crops** on record.
- WhatsApp: Meta Cloud API only (`server/whatsapp/providers/meta.js`). Messages
  outside the 24-hour customer window must use pre-approved templates. Opt-in
  consent is recorded at sign-up (`messagingConsent`); STOP / START /
  less_notifications already exist. Template copy rules in
  `server/whatsapp/templates.js` (who/why first line, ≤ 6 lines, one number
  shape, reply keywords not links).
- AI: tool-calling agent (`server/ai/tools.js`, OpenRouter/Gemini). New read
  tools slot in beside `list_latest_prices`.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Vercel Cron calling job routes inside the existing server | No new infra, one deploy; Hobby = once a day per job, chunked runs |
| B | Separate worker (Railway/Fly) on the same DB | No limits, but a second service and DB secret in two places |
| C | GitHub Actions schedule | Free, but runs start late and prod DB secret lives in GitHub |

Chosen: **A**, by the user. Job code is plain functions so it can move to B, or
be triggered by an external free scheduler (cron-job.org / Upstash QStash), with
no code change.

## Design

### 1. Data sources (v1)

| Topic | Source | Cadence | Notes |
|---|---|---|---|
| Weather forecast | Open-Meteo (no key) | daily job + live on miss | 7-day daily: rain mm, rain probability, min/max temp, wind |
| Geocoding | Open-Meteo geocoding (no key) | once per new location string | cached; admin can correct |
| Crop prices | FEWS NET / WFP (HDX) / RATIN | weekly | each behind an adapter; one may be enough to start |
| Fertilizer prices | AfricaFertilizer.org | weekly check, data is monthly | per country |
| Pesticide / seed prices | Coordinator reports over WhatsApp | as reported | no public source exists |

Each source is an **adapter** with one interface:
`fetch(groupKeys) → [{ topic, place, value, unit, currency, observedAt, source }]`.
Adding or swapping a source touches only its adapter.

### 2. Batching: who needs what

A **demand builder** runs at the start of each job and produces unique keys:

- **Place cell**: each location string is geocoded once (cached in a
  `Place` collection: raw text → lat/lng, district, country, cell id). Cells are
  lat/lng rounded to 0.1° (~11 km). Every farmer/network maps to one cell.
- **Weather demand** = set of cells that have at least one opted-in farmer or
  one network. Network members without a phone add nothing; the network's own
  location covers them. *(My call.)*
- **Price demand** = set of (item, country or region) where item is any crop a
  farmer/network grows, plus the inputs those crops need (from a static
  crop → inputs map, e.g. maize → DAP, CAN, urea, fall armyworm pesticide).

Fetch work is then one call per weather cell (or per batch of cells, if the
source accepts several coordinates) and one call per price item/region.

### 3. The store

New collection **`IntelRecord`** (one document per labeled observation):

- `topic`: `weather` | `crop_price` | `input_price`
- `item`: commodity key or input key (null for weather)
- `place`: cell id (weather) / market id or district or country (prices)
- `payload`: forecast days, or `{ price, unit, currency, priceType }`
- `source`, `sourceUrl`
- `observedAt` (when the source says), `fetchedAt` (when we got it)
- `validUntil`: weather fetchedAt + 24 h; prices fetchedAt + 14 d (inputs 45 d)
- `origin`: `scheduled` | `live` | `reported` (coordinator)
- `reportedBy` for coordinator reports

Indexes on `(topic, item, place, fetchedAt desc)`. Old records are kept for
history (price trends); weather older than 30 days is pruned.

Existing `Price` remains the market price table. The crop-price adapter also
writes `Price` rows (with `source` set) so the existing map, charts and
`list_latest_prices` tool benefit with no changes.

New collection **`Input`** (like `Commodity`): fertilizers, pesticides, seed,
with `key`, `label`, `category`, `defaultUnit` (e.g. "50 kg bag", "1 L").

New collection **`JobRun`**: job name, started/finished, cursor (for resume),
counts, errors. Feeds the dashboard's "last updated" and makes chunked resume
possible.

A **pending demand** list (`IntelRequest`: topic, item, place, requestedAt)
records questions the store could not answer; the next price job includes them.

### 4. Jobs

| Job | Schedule (Vercel Cron, UTC) | Does |
|---|---|---|
| `weather` | daily 02:00 (05:00 EAT) | demand → fetch per cell → store |
| `prices` | weekly Mon 03:00 | demand + pending requests → adapters → store (+ `Price`) |
| `alerts` | daily 03:30 | evaluate rules per farmer from store → send WhatsApp |

Each job is a function in `server/jobs/` and is exposed at
`GET /api/jobs/:name` (Vercel Cron calls with GET), guarded by `CRON_SECRET`
(Vercel sends it as a bearer token on cron calls). *(Builder's call.)* Each run processes up to a time budget (e.g. 8 s), saves
a cursor in `JobRun`, and continues on the next call. It also re-invokes
itself once if work remains, best effort.

Testing and local development:
- `npm run job -- weather|prices|alerts` runs a job once against local Mongo.
- `JOBS_EVERY=2m npm run dev` runs a local in-process scheduler; never on in
  production (`NODE_ENV=production` ignores it).
- Deployed copies: `curl -H "Authorization: Bearer $CRON_SECRET" …/api/jobs/weather`,
  or a free external scheduler hitting the same URL.

### 5. Relevance: what a farmer gets

A farmer's profile is resolved from what we already hold:
- place cell ← their `User.location`, or their network's location
- crops ← crops of every network they belong to (by phone), plus any crops
  they tell the bot (see open questions)
- inputs ← derived from crops via the crop → inputs map
- near-harvest crops ← network crops with `readyDate` within 21 days

### 6. Alerts (WhatsApp, farmers)

Only opted-in farmers who have not paused. At most **one** alert message per
day, merging fired rules; weekly summary on Monday for those who opted into it.

Rules (thresholds are config, not code):
- Heavy rain: ≥ 30 mm in a day in the next 3 days.
- Dry spell: < 2 mm total over the next 7 days during a growing season month.
- Price move: a crop they grow or an input they use moved ≥ 10 % vs. the
  previous observation for their region.
- Harvest + price: a crop with `readyDate` within 14 days, and its current
  price in their region is at or above its 8-week average.

Messages follow the existing template rules and use Meta-approved templates
(new templates must be submitted for approval before launch, so template
submission is the first launch task). *(My call:)* templates are filed as
**Utility**; the existing `weatherWarning` and `weeklySummary` templates are
reused and extended rather than replaced; farmers opt into the weekly summary
by replying *WEEKLY* (and out with *LESS*, which already exists). A per-day
send cap (config, default 500) is a spend guard on top of one-per-farmer-per-day. Example:

```
Agribridge weather for Luwero
Heavy rain Thu (≈40 mm). Good day to hold off spraying.
Maize 1,150/kg in Kalerwe, up 9% this week.
Reply PRICES for more, LESS for fewer alerts.
```

### 7. WhatsApp questions: answering from the store

New AI tools in `server/ai/tools.js`:
- `get_weather_forecast({ place })`: reads the store for the cell; on miss or
  expired, fetches live from Open-Meteo, saves (`origin: live`), answers.
- `get_stored_prices({ item, place })`: crops and inputs from the store only;
  returns `fetchedAt`, `source`; on miss records an `IntelRequest` and returns
  `not_available`.

Every tool result carries `asOf` and `source`; the system prompt requires the
reply to state them when answering from stored data
("Based on prices gathered 15 Dec from RATIN: …"). A missing price gets
"I don't have a recent price for X in your area yet. I've added it to our next
update."

Coordinator price reports: a new WhatsApp intent `report_price`
(e.g. "DAP 50kg 165000 Luwero"), write risk, for coordinator/staff roles only,
stored as `origin: reported`.

### 8. Dashboard (coordinators and staff)

A "This week for your networks" panel on the coordinator portal and the staff
dashboard:
- per network: 7-day weather strip for its cell, with alert flags
- prices for its crops and their inputs, with change vs. last observation,
  source and date
- harvest-ready crops next to current price
- a "Data freshness" line per source from `JobRun` (last success, errors)

API: `GET /api/intel/networks/:id`, `GET /api/intel/summary` (scoped by the
existing permissions model; coordinators see their linked networks only).

## Decided by the user

- Both channels: WhatsApp alerts for farmers, dashboard for coordinators.
- Batch by shared location/crop and fetch per union set, not per farmer.
- Store labeled results; AI answers from store and tells the user it did.
- Weather: live fetch on miss. Prices: store only. Background jobs run on their
  schedule regardless.
- Scheduler: Vercel Cron on Hobby; free external triggers acceptable for testing.

## Left to the builder

- Exact adapter parsing for each price source; start with whichever source has
  the best Uganda coverage and add others behind the same interface.
- Chunk time budget and batch sizes.
- Crop → inputs map contents (seeded, editable later).
- Dashboard visual layout, following `.impeccable.md`.

## Decisions from review (user, 2026-12-17)

1. **Alert recipients.** Coordinators can send their network members a WhatsApp
   invite (Meta template); a member who replies *YES* gets a farmer `User`
   (linked by phone, `messagingConsent` recorded with the invite copy) and is
   opted in. Their crops come from their network(s). Self-sign-up farmers are
   also recipients. Members who never reply get nothing.
2. **Crops for self-sign-up farmers.** New `User.crops` (commodity keys). Sign-up
   gets a final step: "What do you grow? e.g. *maize, beans*". Existing farmers
   without crops are asked once, the first time they ask about prices. A farmer
   with no crops gets weather alerts only.
3. **Scope and price region.** v1 is **Uganda only**, UGX only. A farmer's crop
   price is the **nearest market with a current price** for that crop (uses the
   existing `Market` 2dsphere index); price-move and 8-week-average rules compare
   that market's own series. Fertilizer prices are **national** (only level the
   source reports). `Place` keeps a `country` field so other countries can be
   added later.
4. **Coordinator price reports.** Go live immediately in answers and on the
   dashboard, labelled "reported by a coordinator". They **do not trigger
   alerts** until corroborated: a second report for the same item and district
   within ±15 % inside 14 days, or a staff member confirms it on the dashboard
   (a confirm button on the report row, no separate review screen).
