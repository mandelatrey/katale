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

**Joining:** a number that doesn't belong to a User is asked three
questions (name, district, and whether they want price updates and alerts)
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
work.

**Blocking:** admins can block a user on the Users page. The bot then
ignores that number and the user can't log in. STOP only pauses messages,
and the user can undo it with START.

Replies only go out within 24 hours of the user's last message. Messages
we start ourselves (digests, alerts) would need approved Meta templates
and aren't built yet.

**Local testing:** start the server with `WHATSAPP_DRY_RUN=1`, then run
`npm run whatsapp:simulate -- --from +256700000001` in `server/` to chat
with the bot from the terminal. Replies come back in the HTTP response
instead of going to WhatsApp.
