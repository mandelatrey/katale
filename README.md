# Uganda Agricultural Market Map

Interactive map showing Uganda's agricultural markets with real-time commodity prices.

## Features

- Interactive map of Uganda with market locations
- Real-time prices for matooke, maize, beans, and coffee
- Find nearest markets using GPS
- Compare prices across locations
- Transport cost estimates between markets
- Price trend charts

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

## Environment Variables

```
MONGODB_URI=mongodb://localhost:27017/uganda-markets
PORT=3001

# WhatsApp webhook (started by `npm run dev`)
WHATSAPP_WEBHOOK_PORT=3002
NGROK_AUTHTOKEN=       # optional; leave blank to skip the tunnel
NGROK_DOMAIN=          # optional; paid plans only

# Twilio WhatsApp sandbox
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_WHATSAPP_FROM=

# Meta Cloud API
META_VERIFY_TOKEN=
META_ACCESS_TOKEN=
META_PHONE_NUMBER_ID=
META_APP_SECRET=
```

`npm run dev` now starts four processes concurrently: the API server
(`:3001`), the Vite client, the WhatsApp webhook (`:3002`), and an ngrok
tunnel pointing at the webhook. The ngrok process prints the public
webhook URL at startup — copy it into the Twilio sandbox or Meta Cloud
API console. Without `NGROK_AUTHTOKEN` the tunnel is skipped and the
other three processes run as before. Use `npm run dev:api-only` to run
just the API + client without the WhatsApp stack.

## WhatsApp integration — prep status

Work-in-progress scaffolding to let brokers and farmers hit the same
API from WhatsApp (Twilio sandbox → Meta Cloud API). **Nothing is live
yet** — there are no outbound messages and no provider credentials in
the tree.

What's in place:

- **Service layer** (`server/services/*`): per-domain modules, Zod-validated
  at the boundary, take an explicit `actor = { userId, source }`. The
  same functions are used by REST routes today and will be called by
  the webhook tomorrow.
- **User model** (`server/models/User.js`): `phoneE164` keyed identity.
  Run `npm run migrate:users` (or `RUN_DEV_SEED=1 npm run migrate:users`
  for three demo users). See `docs/auth-model.md` for the per-table
  access matrix.
- **Webhook scaffold** (`server/whatsapp/`): Express router mounted at
  `/api/whatsapp`. Provider/intent/router/formatter/session stubs are
  wired together — every handler returns `not_implemented` until the
  Twilio and Meta adapters land. See `server/whatsapp/README.md`.
- **Tests** (`npm test` in `server/`): Vitest + mongodb-memory-server.
  Pure-unit tests (validation, route adapter, provider selector,
  formatter, session store) run without a DB; service tests spin up an
  ephemeral Mongo. Tests skip gracefully when the Mongo binary isn't
  available locally.
- **Simulator**: `npm run whatsapp:simulate -- "hi" --provider twilio`
  posts a fake inbound to the local webhook (expects `dev:webhook` on
  :3002).

What's still to do before production WhatsApp traffic:

1. Implement `server/whatsapp/providers/{twilio,meta}.js` (parseInbound,
   sendOutbound, Meta verification).
2. Fill `server/whatsapp/intents/parse.js` and the `switch` in
   `server/whatsapp/router.js` — start with the top intents listed in
   `server/whatsapp/README.md`.
3. Replace the in-memory session store with a Mongoose-backed store
   (TTL ~30 min).
4. Enforce ownership rules in the service layer per
   `docs/auth-model.md` and add a signup flow for unknown numbers.