# Uganda Agricultural Market Map

Interactive map showing Uganda's agricultural markets with real-time commodity prices.

## Features

- Interactive map of Uganda with market locations
- Real-time prices for matooke, maize, beans, and coffee
- Find nearest markets using GPS
- Compare prices across locations
- Transport cost estimates between markets
- Price trend charts
- Farm intel feed: daily weather forecasts and weekly crop and fertilizer
  prices for each farmer network, WhatsApp alerts for farmers, and a
  weather-and-prices card for coordinators (see "Farm intel feed")

## Quick Start

```bash
# Install dependencies
npm run install:all

# Start a local Mongo (see "Local development database" below)
docker compose up -d mongo

# Seed database with sample data
npm run seed
npm run seed:pages

# Start development servers
npm run dev
```

## Local development database

Local development runs against a Docker Mongo instance so iteration
(adding, editing, and deleting transactions while testing) never
touches production data. Prod uses a hosted MongoDB Atlas cluster whose
URI lives only in Vercel's project environment — **never** copy that
URI into your local `.env`.

```bash
# 1. Start Mongo (persists to a named Docker volume across restarts).
docker compose up -d mongo

# 2. Copy the example env and confirm MONGODB_URI points at Docker.
cp server/.env.example server/.env

# 3. Seed synthetic data.
npm run seed        # markets, prices, commodities
npm run seed:pages  # transactions, payments, reports, statements
```

Both seed scripts refuse to run against an `mongodb+srv://` URI (the
Atlas scheme) unless `FORCE_SEED=1` is set — a safety guard against
accidentally wiping the hosted cluster. If you need to reset your local
DB from scratch, `docker compose down -v` deletes the volume and
`docker compose up -d mongo` starts a fresh empty instance.

## Tech Stack

- **Frontend**: React + Vite + OpenLayers
- **Backend**: Node.js + Express
- **Database**: MongoDB with geospatial queries
- **Charts**: Chart.js

## API Endpoints

| Endpoint | Description |
|----------|-------------|
| GET /api/markets | List all markets |
| GET /api/markets/nearest/:lng/:lat | Find nearest markets |
| GET /api/prices/latest | Get latest prices |
| GET /api/prices/compare/:commodity | Compare prices across markets |
| GET /api/prices/transport/:fromId/:toId | Estimate transport costs |
| GET /api/prices/history/:commodity | Get price history |
| GET /api/intel/networks/:id | A network's stored weather, prices and harvest outlook (admin, staff, its coordinator) |
| GET /api/intel/freshness | When each intel job last succeeded, and its last errors |
| POST /api/intel/reports/:id/confirm | Confirm a coordinator's price report (admin, staff) |
| POST /api/farmer-networks/:id/invites | Invite a network's members to WhatsApp alerts |
| GET /api/jobs/:name | Run a scheduled job: `weather`, `prices` or `alerts` (needs `CRON_SECRET`) |

## Environment Variables

```
MONGODB_URI=mongodb://localhost:27017/uganda-markets
PORT=3001

# WhatsApp webhook (started by `npm run dev`)
WHATSAPP_WEBHOOK_PORT=3002
NGROK_AUTHTOKEN=       # optional; leave blank to skip the tunnel
NGROK_DOMAIN=          # optional; paid plans only

# WhatsApp (Meta Cloud API)
META_VERIFY_TOKEN=     # any random string; also typed into the Meta webhook settings
META_ACCESS_TOKEN=     # permanent System User token, not the 24-hour one
META_PHONE_NUMBER_ID=  # WhatsApp → API Setup → Phone number ID
META_APP_SECRET=       # App settings → Basic → App secret
META_GRAPH_VERSION=    # optional; current Graph API version

# WhatsApp AI agent
OPENROUTER_API_KEY=
OPENROUTER_MODEL=            # optional; default deepseek/deepseek-v4.1-flash
OPENROUTER_FALLBACK_MODELS=  # optional; comma-separated
WHATSAPP_AI_DAILY_LIMIT=     # optional; AI answers per user per day, default 20, 0 = no cap (admins never capped)
WHATSAPP_SELF_SIGNUP=        # optional; 0 turns off sign-up on WhatsApp
WHATSAPP_VOICE=              # optional; 0 turns off voice notes (they get a "please type" reply)
WHATSAPP_TRANSCRIBE_MODEL=   # optional; OpenRouter speech-to-text model, default openai/gpt-4o-mini-transcribe
WHATSAPP_TRANSCRIBE_LANGUAGE= # optional; ISO-639-1 hint such as en; auto-detected if unset
WHATSAPP_VOICE_DAILY_LIMIT=  # optional; voice notes transcribed per user per day, default 30, 0 = no cap (admins never capped)
WHATSAPP_VOICE_MAX_BYTES=    # optional; largest voice note transcribed, default 2097152 (about 15 minutes)

# Phone-code login (Twilio Verify; paused, see server/routes/auth.js)
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_VERIFY_SERVICE_SID=
```

The client reads its own settings from `client/.env` (on Vercel, from the
project's environment variables). They are built into the public page, so
never put a secret in a `VITE_` variable:

```
VITE_WHATSAPP_NUMBER=  # the bot's number, e.g. 256700000000; the home page's WhatsApp buttons open a chat with it
```

## Home page

Signed-out visitors at `/` see the public home page (`client/src/landing/`,
ported from the agribridgedev repository). Its Sign in and Buy produce
buttons open the login at `/login`. Sell produce and the WhatsApp buttons
open a chat with `VITE_WHATSAPP_NUMBER`; until that is set they jump to
the WhatsApp section, which says "WhatsApp number coming soon". Signed-in users at `/`
go straight to the app as before.

`npm run dev` now starts four processes concurrently: the API server
(`:3001`), the Vite client, the WhatsApp webhook (`:3002`), and an ngrok
tunnel pointing at the webhook. The ngrok process prints the public
webhook URL at startup — copy it into the Meta app's webhook
settings. Without `NGROK_AUTHTOKEN` the tunnel is skipped and the
other three processes run as before. Use `npm run dev:api-only` to run
just the API + client without the WhatsApp stack.

## WhatsApp integration

Brokers and farmers reach the same services over WhatsApp through Meta's
WhatsApp Cloud API. The webhook lives in `server/whatsapp/` and is mounted
at `/api/whatsapp`:

- `GET  /api/whatsapp/webhook`: Meta's verification handshake (`META_VERIFY_TOKEN`).
- `POST /api/whatsapp/webhook`: inbound messages and delivery statuses,
  signed with `META_APP_SECRET` (checked in production).
- `GET  /api/whatsapp/health`: whether the database and AI are reachable.

**Joining:** a number that doesn't belong to a User is asked its name,
district, whether it wants price updates and alerts, and what it grows
and then gets a farmer account (`server/whatsapp/signup.js`). No AI runs
during sign-up. The account is marked `signupChannel: "whatsapp"` and
`phoneVerified: true`, and the consent wording they answered is stored.
If a farmer network already lists the number, the welcome names it.
Other roles are still created by the team.

**Answering:** HELP, MENU, STOCK and greetings get fixed replies; anything
else goes to the OpenRouter tool-using agent
(`server/ai/openrouter-agent.js`), with the keyword router as fallback.
Everyone but admins gets 20 AI answers a day (`server/whatsapp/quota.js`,
Uganda time); past that, keyword commands such as PRICE and STOCK still
work. The agent answers weather and price questions from the farm intel
store and says how old the data is (see "Farm intel feed").

**Alert settings:** WEEKLY turns on a Monday summary for the farmer's crops;
LESS turns off price alerts and the weekly summary, leaving weather warnings.

**Network invites and price reports:** staff and coordinators can invite a
network's members from its card; a member who replies YES becomes an opted-in
farmer, with the invite wording stored as their consent. Coordinators can
text a price (`DAP 50kg 165000 Luwero`); it shows as "reported" until a second
report agrees or staff confirm it.

**Blocking:** admins can block a user on the Users page. The bot then
ignores that number and the user can't log in. STOP only pauses messages,
and the user can undo it with START.

Replies only go out within 24 hours of the user's last message. Messages
we start ourselves (farm alerts, weekly summaries, network invites) use
approved Meta templates; see "Farm intel feed" below.

**Local testing:** start the server with `WHATSAPP_DRY_RUN=1`, then run
`npm run whatsapp:simulate -- --from +256700000001` in `server/` to chat
with the bot from the terminal. Replies come back in the HTTP response
instead of going to WhatsApp.

## Farm intel feed

Scheduled jobs keep a store of 7-day weather forecasts (Open-Meteo) and crop
and farm-input prices (WFP Uganda, AfricaFertilizer) for the places and crops
our farmers and networks actually have. Data is fetched once per weather cell
(0.1°) and per item, not per farmer. Farmers get WhatsApp alerts and answers
from the stored data, and coordinators and staff see a per-network card on
the Farmer networks page. Code: `server/intel/` and `server/jobs/`.

| Job | What it does | Vercel Cron (UTC) |
| --- | --- | --- |
| `weather` | 7-day forecast for every cell with a farmer or network | `0 2 * * *` (05:00 Kampala) |
| `prices` | WFP crop prices and AfricaFertilizer input prices | `0 3 * * 1` (Mondays) |
| `alerts` | at most one farm update per farmer per day (up to 4 lines; an alert already sent in the last 30 days is not repeated); weekly summary on Mondays | `30 3 * * *` |

Weather is fetched live if a farmer asks about a place with no fresh forecast.
Prices are only ever answered from the store, and the reply says how old the
data is. Coordinator price reports over WhatsApp (`DAP 50kg 165000 Luwero`) show immediately as
"reported", but don't trigger alerts until a second report agrees (±15 %
within 14 days) or staff press Confirm on the network card.

A farmer who replies LESS gets weather warnings only: no price or harvest
alerts and no weekly summary.

### Environment variables

```
CRON_SECRET=               # required; at least 16 random characters, e.g. `openssl rand -hex 24`. Without it every /api/jobs call is 401.
WFP_UGA_CSV_URL=           # optional; defaults to the WFP Uganda food prices CSV on HDX
AFRICAFERTILIZER_CSV_URL=  # optional; input prices are skipped (and logged in the job run) until it is set
META_TEMPLATE_LANG=        # optional; language code the templates were approved in, default en
JOB_TIME_BUDGET_MS=        # optional; how long one job call works before saving a cursor, default 8000. Keep it well below the function time limit (see below)
JOB_MAX_HOPS=              # optional; how many times one scheduled call may continue itself in a fresh invocation, default 20
JOBS_EVERY=                # optional, local only; e.g. 2m runs all jobs on a timer. Ignored when NODE_ENV=production
```

On Vercel, set `CRON_SECRET` in the project's environment variables: Vercel
sends it to cron routes as `Authorization: Bearer <CRON_SECRET>`.

**Function time limit.** `vercel.json` uses the legacy `builds` config, which
can't be combined with the `functions` block where `maxDuration` is set, so
this repo doesn't set one and the project's default applies. With Fluid
compute (Vercel's default) that is 300 s on Hobby, which is also Hobby's
maximum; check Settings → Functions if Fluid compute is off, where the limit
is much lower. A job checks `JOB_TIME_BUDGET_MS` only between chunks, so the
budget plus one chunk must fit in the limit. The first step of a run also
builds the demand list (each new place is geocoded, 5 s timeout) and the
prices job downloads its CSV (30 s timeout), so leave room for those: the
default 8000 ms is safe under 300 s; under a much shorter limit a slow
download alone can exceed it.

### Launch checklist

1. **Submit three templates to Meta** (WhatsApp Manager → Message templates),
   category **Utility**, in the language set in `META_TEMPLATE_LANG`. Names and
   body must match exactly; each line below is one line of the body:

   `agribridge_farm_update`
   ```
   Agribridge update for {{1}}
   {{2}}
   Reply PRICES for more, LESS for fewer alerts.
   ```

   `agribridge_weekly_summary`
   ```
   Agribridge weekly summary for {{1}}
   {{2}}
   Reply LESS to stop weekly summaries.
   ```

   `agribridge_network_invite`
   ```
   {{1}} added you to {{2}} on Agribridge.
   We can send you weather and price alerts for your crops.
   Reply YES to join, or STOP to say no.
   ```

   The invite text is stored as the member's consent copy, so don't reword it
   in Meta without changing `networkInviteCopy` in
   `server/whatsapp/templates.js` too. Nothing outbound works until all three
   templates are approved.
2. **Set the environment variables** above (at least `CRON_SECRET`).
3. **Seed the input list** once: `npm --prefix server run seed:inputs`.
   Against a `mongodb+srv://` (Atlas) URI the seed guard refuses to run, so
   use `FORCE_SEED=1 npm --prefix server run seed:inputs`. This script only
   upserts the `Input` list and deletes nothing.
4. **Deploy.** `vercel.json` registers the three crons.
5. **Run each job once by hand** (below) and check the network card's footer
   ("Weather updated … · Prices updated …").
6. **Invite members:** on a network's card, press "Invite members to alerts".
   Members who reply YES become opted-in farmers. New WhatsApp sign-ups are
   asked what they grow; existing farmers are asked once, the first time they
   ask about prices.

### Running jobs

- **Once, locally:** `npm run job -- weather` (or `prices`, `alerts`). Refuses
  `mongodb+srv://` URIs unless `FORCE_JOB=1`.
- **On a timer, locally:** `JOBS_EVERY=2m npm run dev`. The webhook process
  doesn't run the timer, so jobs don't run twice.
- **Against a deployment:**
  ```bash
  curl -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/jobs/weather
  ```
  A call works for `JOB_TIME_BUDGET_MS`, then saves its place and continues
  in a fresh invocation, up to `JOB_MAX_HOPS` times; calling again resumes
  it. An unfinished `weather` or `prices` run carries on at the next call,
  even on a later day. `alerts` starts a new run every Kampala day; if the
  previous day's run didn't finish, the new run says so
  (`counts.previousIncomplete` on the run, and a line in `lastErrors` from
  `GET /api/intel/freshness`).
  Runs are recorded in the `jobruns` collection.
- **Faster than once a day in testing:** Vercel Hobby runs each cron at most
  once a day, and may fire it any time within the scheduled hour. For
  more frequent runs, point an external scheduler such as
  [cron-job.org](https://cron-job.org) or Upstash QStash at the same URLs
  with the `Authorization` header.
- **See the card without outside sources:** `npm --prefix server run
  seed:intel-demo` creates two "Demo:" networks with weather, prices and a
  reported price. It never touches other networks, but its national input
  prices are newer than real ones, so use it only on a development database.
