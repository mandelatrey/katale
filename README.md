# Agribridge

Agribridge connects Ugandan farmers, farmer networks and buyers. The team runs
trades, payments and farmer networks from a web dashboard with a market price
map; farmers mostly use WhatsApp, where they can ask about prices and weather,
by text or voice note, and get alerts for the crops they grow.

What works today is described below; what comes next is in the
[Roadmap](#roadmap).

## Features

**Farmers, on WhatsApp**

- Sign up by messaging the bot: name, district, consent and crops.
- Ask about prices, weather, markets and their own payments and trades, by
  text or voice note. Stored prices and forecasts come with their date and source.
- See what Agribridge is buying (STOCK).
- Get at most one farm update a day (heavy rain, dry spells, price moves,
  harvest timing), plus an optional Monday summary.

**Farmer coordinators**

- Manage the farmers, crops and harvest dates of the networks they are linked to.
- Invite members to WhatsApp alerts, and report local prices over WhatsApp.
- See weather, prices and harvest outlook for each network.

Coordinators can use WhatsApp now, but their web portal is waiting on
phone-code login (see [Roadmap](#roadmap)).

**The team and brokers, on the web**

- Transactions, payments, reports and statements, limited by role and by
  per-person View and Change switches.
- A market map with commodity prices, nearest markets, price comparison and
  history charts, and transport cost estimates.
- Farmer networks, users, blocking and commodity management.

## Quick start

You need Node.js 20 or later and Docker.

```bash
# Install dependencies
npm run install:all

# Start a local Mongo (see "Local development database" below)
docker compose up -d mongo
```

Create `server/.env` with at least:

```
MONGODB_URI=mongodb://localhost:27017/agribridge-dev
JWT_SECRET=any-long-random-string
```

Then seed the data, create an admin to sign in with, and start the app:

```bash
npm run seed        # markets, prices, commodities
npm run seed:pages  # transactions, payments, reports, statements
ADMIN_PHONE=+256700000000 ADMIN_PASSWORD=choose-a-password npm run create:admin
npm run dev
```

Open http://localhost:5173/login and sign in with that phone number and
password.

`npm run dev` starts four processes: the API server (`:3001`), the Vite client
(`:5173`), the WhatsApp webhook (`:3002`), and an ngrok tunnel to the webhook.
ngrok prints the public webhook URL at startup; copy it into the Meta app's
webhook settings. Without `NGROK_AUTHTOKEN` the tunnel is skipped and the other
three run as usual. `npm run dev:api-only` runs just the API and client.

## Local development database

Local development runs against a Docker Mongo instance so iteration
(adding, editing, and deleting transactions while testing) never
touches production data. Prod uses a hosted MongoDB Atlas cluster whose
URI lives only in Vercel's project environment — **never** copy that
URI into your local `.env`. Data persists in a named Docker volume across
restarts.

Both seed scripts refuse to run against a `mongodb+srv://` URI (the
Atlas scheme) unless `FORCE_SEED=1` is set — a safety guard against
accidentally wiping the hosted cluster. If you need to reset your local
DB from scratch, `docker compose down -v` deletes the volume and
`docker compose up -d mongo` starts a fresh empty instance.

## Tech stack

- **Frontend**: React, Vite, Tailwind CSS, OpenLayers (map), Chart.js
- **Backend**: Node.js, Express, Zod
- **Database**: MongoDB (Mongoose) with geospatial queries
- **WhatsApp**: Meta WhatsApp Cloud API
- **AI**: OpenRouter, for message routing, the agent and speech-to-text
- **Data sources**: Open-Meteo, WFP Uganda food prices, AfricaFertilizer
- **Hosting**: Vercel, with Vercel Cron for scheduled jobs

### Where things live

| Path | What's there |
|------|--------------|
| `client/src/` | Web app; `landing/` is the public home page, `farmer/` the farmer portal |
| `server/routes/`, `server/services/` | HTTP routes, and the business logic shared by the web and WhatsApp |
| `server/whatsapp/` | Webhook, sign-up, message routing, voice notes, reply text |
| `server/ai/` | The tool-using agent, its tools and access rules |
| `server/intel/`, `server/jobs/` | Farm intel store, alert rules and scheduled jobs |
| `server/tests/` | Server tests (Vitest) |
| `docs/` | Design specs and implementation plans |

## Roles and access

| Role | Signs in with | Web access |
|------|---------------|------------|
| Admin | Phone and password | Everything, including users and team permissions |
| Staff | Phone and password | Farmer networks, plus the sections an admin switches on. Each section has a View switch; commodities, transactions and payments also have Change |
| Broker | Phone and password | Views transactions, payments, reports, statements and commodities; can record a trade but not edit or delete one |
| Coordinator | WhatsApp code (paused) | Only the farmer networks they are linked to by phone number |
| Farmer | WhatsApp code (paused) | Farmer portal (a prototype on sample data) |

The rules are in `server/lib/permissions.js` for the dashboard and
`server/ai/access.js` for the WhatsApp agent. On WhatsApp, only admins and staff
with the transactions Change switch can create or edit trades; farmers, brokers
and coordinators see only their own payments and trades.

## API endpoints

Market and price data is public. The other endpoints need
`Authorization: Bearer <token>` from `/api/auth/login`, and check the caller's
role and permissions.

| Endpoint | Description |
|----------|-------------|
| POST /api/auth/login | Sign in with phone and password; returns a token |
| GET /api/auth/me | The signed-in user |
| GET /api/markets | List all markets |
| GET /api/markets/nearest/:lng/:lat | Find nearest markets |
| GET /api/prices/latest | Get latest prices |
| GET /api/prices/compare/:commodity | Compare prices across markets |
| GET /api/prices/transport/:fromId/:toId | Estimate transport costs |
| GET /api/prices/history/:commodity | Get price history |
| /api/transactions | List, view, create, edit and delete trades; totals at `/stats` |
| /api/payments | List and view payments, change a payment's status; totals at `/stats` |
| GET /api/reports, /api/statements | List and view reports and statements |
| /api/users | List users (admin, staff); add, edit, block and delete them (admin) |
| /api/farmer-networks | Farmer networks and their members (admin, staff, linked coordinators) |
| GET /api/intel/networks/:id | A network's stored weather, prices and harvest outlook (admin, staff, its coordinator) |
| GET /api/intel/freshness | When each intel job last succeeded, and its last errors |
| POST /api/intel/reports/:id/confirm | Confirm a coordinator's price report (admin, staff) |
| POST /api/farmer-networks/:id/invites | Invite a network's members to WhatsApp alerts |
| GET /api/jobs/:name | Run a scheduled job: `weather`, `prices` or `alerts` (needs `CRON_SECRET`) |
| GET /api/health | Server and database status |

## Environment variables

These go in `server/.env` locally. The scheduled jobs have their own settings,
under [Farm intel feed](#farm-intel-feed).

```
MONGODB_URI=mongodb://localhost:27017/agribridge-dev
PORT=3001
JWT_SECRET=            # signs login tokens; REQUIRED in production, where the fallback in the code is not secret
ADMIN_CREATION_SECRET= # optional; enables POST /api/auth/admin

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
OPENROUTER_DECISION_MODEL=   # optional; first-look model, default nvidia/nemotron-3.5-decision-8b
WHATSAPP_AI_CLASSIFIER=      # optional; 0 turns off the decision step, so free-form messages go straight to the agent
WHATSAPP_AI_MIDDLEWARE=      # optional; 0 turns off both the decision step and the agent, leaving keyword replies
WHATSAPP_AI_HISTORY_TURNS=   # optional; past turns the agent sees, default 6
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
VITE_MAP_TILER_API_KEY= # optional; MapTiler map styles. OpenStreetMap is used without it
VITE_WHATSAPP_NUMBER=  # the bot's number, e.g. 256700000000; the home page's WhatsApp buttons open a chat with it
```

## Home page

Signed-out visitors at `/` see the public home page (`client/src/landing/`,
ported from the agribridgedev repository). Its Sign in and Buy produce
buttons open the login at `/login`. Sell produce and the WhatsApp buttons
open a chat with `VITE_WHATSAPP_NUMBER`; until that is set they jump to
the WhatsApp section, which says "WhatsApp number coming soon". Signed-in users at `/`
go straight to the app as before.

## WhatsApp integration

Brokers and farmers reach the same services over WhatsApp through Meta's
WhatsApp Cloud API. The webhook lives in `server/whatsapp/` and is mounted
at `/api/whatsapp`:

- `GET  /api/whatsapp/webhook`: Meta's verification handshake (`META_VERIFY_TOKEN`).
- `POST /api/whatsapp/webhook`: inbound messages and delivery statuses,
  signed with `META_APP_SECRET` (checked in production).
- `GET  /api/whatsapp/health`: whether the database and AI are reachable.

**Joining:** a number that doesn't belong to a User is asked its name,
district, whether it wants price updates and alerts, and what it grows,
and then gets a farmer account (`server/whatsapp/signup.js`). No AI runs
during sign-up. The account is marked `signupChannel: "whatsapp"` and
`phoneVerified: true`, and the consent wording they answered is stored.
If a farmer network already lists the number, the welcome names it.
Other roles are still created by the team.

**Answering:** a message from a registered user goes through these steps:

1. HELP, MENU, STOCK and greetings get fixed replies, with no AI call.
2. For anything else, a small, fast decision model works out what is being
   asked (`server/whatsapp/intents/decide.js`). Simple requests, such as one
   crop's price or pending payments, get a fixed reply. Off-topic messages get
   a short "here's what I can help with".
3. The rest goes to the tool-using agent (`server/ai/openrouter-agent.js`),
   which looks up real data. It answers weather and price questions from the
   farm intel store and says how old the data is.

If the decision model fails, the agent answers; if the agent fails, the keyword
router does. Everyone but admins gets 20 agent answers a day
(`server/whatsapp/quota.js`, Uganda time); fixed replies don't count, and
keyword commands such as PRICE and STOCK still work past the limit.

**Voice notes:** transcribed (`server/whatsapp/transcribe.js`), then handled
like a typed message. The reply starts with what the bot heard. They have their
own daily limit, 30 per user by default.

**Memory:** each registered user's conversation is kept for 14 days
(`WhatsappMessage`), so they can pick it up again days later. Deleting a user
deletes their log.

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

## Testing

```bash
npm --prefix server test
```

Tests use an in-memory MongoDB and never touch your database. As of December
2026, 14 tests are known to fail: 11 in `auth.test.js`, because phone-code login
is paused, 2 in `statements.test.js` and 1 in `transactions.test.js`.

## Roadmap

### Waiting on launch steps

- **Outbound WhatsApp messages:** farm alerts, weekly summaries and network
  invites need the three Meta templates approved. See the
  [Launch checklist](#launch-checklist).
- **Phone-code login:** paused while Twilio reviews the business profile. Until
  it returns, farmers and coordinators can't sign in on the web, and farmers
  can only sign up on WhatsApp. To turn it on, set `OTP_DISABLED` to `false`
  in both `server/routes/auth.js` and `client/src/components/AuthScreen.jsx`.
- **Public WhatsApp number:** the home page says "coming soon" until
  `VITE_WHATSAPP_NUMBER` is set.

### Planned

- **Luganda** on WhatsApp. Farmers are asked to use English for now.
- **Payments through a provider**, with a payment shown as received only once
  the provider confirms it. Today payments are records the team updates by hand.
- **Role-aware WhatsApp sign-up**, beyond today's farmer-only flow.
- **Removing nearby markets and the transport calculator.**

### Unfinished

- **Farmer web portal:** the screens exist but run on sample data and save
  nothing. Preview them at `/?demo=farmer`.
- **Recording a trade by keyword on WhatsApp:** only the agent can do it.
- **Reports:** read-only and seeded by script; nothing generates them from live
  data yet.
- **Price alerts after LESS:** no command turns them back on.

### Possible later

The farm intel feed covers Uganda and UGX only. Its design leaves room for other
countries, and leaves out spray-window and crop-stage advice until there is
crop-stage data to base it on.

### Design documents

- [WhatsApp decision routing and chat memory](docs/superpowers/specs/2026-12-16-whatsapp-decision-routing-design.md) (built)
- [Farm intel feed](docs/superpowers/specs/2026-12-17-farm-intel-feed-design.md) (built)
- [Auth model](docs/auth-model.md) (the original plan; parts are out of date, so
  go by [Roles and access](#roles-and-access))
