#!/usr/bin/env node
// Chat with the local WhatsApp webhook from the terminal.
//
// Posts inbound messages shaped like Meta Cloud API (or Twilio) webhooks
// to a locally running server. Start the server with WHATSAPP_DRY_RUN=1
// and the reply comes back in the HTTP response and is printed here
// instead of being sent to WhatsApp — no phone, tunnel or provider
// account needed. The AI agent, tools, database and session all run for
// real, so follow-up questions keep their context.
//
// Usage:
//   npm run whatsapp:simulate -- --from +256700000001
//       interactive: type messages, Ctrl+C to quit
//   npm run whatsapp:simulate -- "pending payments" --from +256700000001
//       one message, then exit
//
// Flags:
//   --from        Sender E.164 (default +256700000001). Must belong to a
//                 User in the local database or you get the
//                 "not registered" reply.
//   --provider    meta | twilio (default meta)
//   --url         Webhook URL (default http://localhost:3002/api/whatsapp/webhook;
//                 use http://localhost:3001/... if you only run the API)

import readline from "node:readline";

const FLAGS = new Set(["from", "provider", "url"]);
const args = process.argv.slice(2);
const flags = {};
const words = [];
for (let i = 0; i < args.length; i++) {
  const name = args[i].startsWith("--") ? args[i].slice(2) : null;
  if (name && FLAGS.has(name)) {
    flags[name] = args[++i];
  } else {
    words.push(args[i]);
  }
}

const from = flags.from ?? "+256700000001";
const provider = flags.provider ?? "meta";
const url = flags.url ?? "http://localhost:3002/api/whatsapp/webhook";

if (!["meta", "twilio"].includes(provider)) {
  console.error(`[simulate] --provider must be meta or twilio, got ${provider}`);
  process.exit(1);
}

let seq = 0;
const messageId = () => `wamid.sim.${Date.now()}.${seq++}`;

function twilioBody(fromE164, body) {
  const params = new URLSearchParams({
    From: `whatsapp:${fromE164}`,
    To: "whatsapp:+14155238886",
    Body: body,
    NumMedia: "0",
    MessageSid: messageId(),
  });
  return { body: params.toString(), contentType: "application/x-www-form-urlencoded" };
}

function metaBody(fromE164, body) {
  const payload = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "SIMULATED",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: "SIMULATED" },
              contacts: [{ profile: { name: "Simulator" }, wa_id: fromE164.replace(/^\+/, "") }],
              messages: [
                {
                  from: fromE164.replace(/^\+/, ""),
                  id: messageId(),
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body },
                },
              ],
            },
          },
        ],
      },
    ],
  };
  return { body: JSON.stringify(payload), contentType: "application/json" };
}

async function send(text) {
  const { body, contentType } = provider === "meta" ? metaBody(from, text) : twilioBody(from, text);
  const started = Date.now();
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": contentType, "x-whatsapp-provider": provider },
    body,
  });
  const raw = await res.text();
  const secs = ((Date.now() - started) / 1000).toFixed(1);

  if (!res.ok) {
    console.error(`[simulate] ← HTTP ${res.status} ${res.statusText}${raw ? `: ${raw}` : ""}`);
    return;
  }

  let json = null;
  try {
    json = JSON.parse(raw);
  } catch {
    // Not JSON: the server is not in dry-run mode and acked with TwiML.
  }
  if (json?.dryRun) {
    console.log(`\nAgribridge (${secs}s):\n${json.reply ?? "(no reply)"}\n`);
  } else {
    console.log(
      "[simulate] Delivered, but the reply was sent through the provider instead of returned here.\n" +
        "           Restart the server with WHATSAPP_DRY_RUN=1 to see replies in this terminal.",
    );
  }
}

async function main() {
  console.log(`[simulate] ${provider} messages from ${from} → ${url}`);

  if (words.length) {
    await send(words.join(" "));
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "You: " });
  console.log("[simulate] Type a message and press Enter. Ctrl+C to quit.\n");
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text) {
      try {
        await send(text);
      } catch (err) {
        console.error(`[simulate] ${err.message} — is the server running on ${new URL(url).host}?`);
      }
    }
    rl.prompt();
  }
}

main().catch((err) => {
  console.error("[simulate] error:", err.message);
  process.exit(1);
});
