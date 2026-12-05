// WhatsApp webhook entry point.

import express from "express";
import { waitUntil } from "@vercel/functions";
import User from "../models/User.js";
import { route } from "./router.js";
import { getSessionStore } from "./sessions.js";
import { formatReply } from "./formatter.js";
import { providerFromRequest } from "./providers/index.js";
import { claimInboundMessage } from "./idempotency.js";
import { describeWebhookBody, maskPhone } from "./log.js";
import { formatReplyAI } from "../ai/index.js";
import "../ai/systemPrompt.js";

const FALLBACK_REPLY =
  "Sorry, something went wrong on our end. Please try again in a moment.";

function sendEmptyTwiml(res) {
  res.type("text/xml").status(200).send("<?xml version=\"1.0\" encoding=\"UTF-8\"?><Response></Response>");
}

function aiEnabled() {
  return (
    process.env.WHATSAPP_AI_MIDDLEWARE !== "0" &&
    !!process.env.OPENROUTER_API_KEY
  );
}

const router = express.Router();

router.get("/health", (_req, res) => {
  res.json({ status: "ok", webhook: "whatsapp", implemented: true });
});

router.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === process.env.META_VERIFY_TOKEN) {
    console.log("[whatsapp] webhook verification succeeded");
    return res.status(200).send(challenge);
  }

  const why = !process.env.META_VERIFY_TOKEN
    ? "META_VERIFY_TOKEN is not set on this deployment"
    : mode !== "subscribe"
      ? `unexpected hub.mode=${mode ?? "(none)"}`
      : "verify token does not match META_VERIFY_TOKEN";
  console.warn(`[whatsapp] webhook verification failed: ${why}`);
  res.status(403).json({ error: "Verification failed" });
});

router.post("/webhook", async (req, res) => {
  let provider;
  let message;

  try {
    provider = providerFromRequest(req);
    console.log(`[whatsapp] webhook POST (${provider.name}): ${describeWebhookBody(req.body)}`);
    if (!provider.verifyRequest(req)) {
      console.warn(`[whatsapp] rejected ${provider.name} webhook with 403: signature check failed`);
      return res.status(403).end();
    }
    message = await provider.parseInbound(req);
  } catch (err) {
    console.error("[whatsapp] parseInbound failed:", err);
    return sendEmptyTwiml(res);
  }

  if (!message) return sendEmptyTwiml(res);

  console.log(
    `[whatsapp] inbound ${message.messageId} from ${maskPhone(message.fromPhoneE164)}` +
      ` (${message.text?.length ?? 0} chars${message.location ? ", location" : ""})`,
  );

  // Acknowledge the provider before database, AI, or outbound API work.
  // Twilio treats a slow webhook as error 11200 and Meta retries slow
  // deliveries, so the reply is produced after the response is sent.
  sendEmptyTwiml(res);

  // On Vercel the function can be frozen once the response ends, which
  // would drop the reply mid-flight. waitUntil keeps it alive until the
  // work settles; outside Vercel it is a no-op and the promise just runs.
  waitUntil(
    processInboundMessage(provider, message).catch((err) => {
      console.error("[whatsapp] background processing failed:", err);
    }),
  );
});

async function processInboundMessage(provider, message) {
  try {
    if (!(await claimInboundMessage(provider.name, message.messageId))) {
      console.log(`[whatsapp] duplicate delivery of ${message.messageId}, skipping`);
      return;
    }
  } catch (err) {
    console.error("[whatsapp] idempotency check failed:", err);
    return;
  }

  let reply = FALLBACK_REPLY;
  let nextSession;

  try {
    const sessions = getSessionStore();
    const [user, session] = await Promise.all([
      User.findOne({ phoneE164: message.fromPhoneE164 }),
      sessions.load(message.fromPhoneE164),
    ]);

    const actor = user
      ? { userId: user._id.toString(), source: "whatsapp" }
      : { userId: null, source: "whatsapp" };
    const actionResult = await route({ message, user, session, actor });
    nextSession = actionResult.nextSession;

    if (aiEnabled()) {
      try {
        reply = await formatReplyAI(actionResult, { userMessage: message.text });
      } catch (err) {
        console.error("[whatsapp] AI formatting failed:", err);
        reply = formatReply(actionResult);
      }
    } else {
      reply = formatReply(actionResult);
    }
  } catch (err) {
    console.error("[whatsapp] handler error:", err);
  }

  if (nextSession) {
    try {
      await getSessionStore().save(message.fromPhoneE164, nextSession);
    } catch (err) {
      console.error("[whatsapp] session save failed:", err);
    }
  }

  try {
    await provider.sendOutbound({ to: message.fromPhoneE164, text: reply });
    console.log(
      `[whatsapp] replied to ${maskPhone(message.fromPhoneE164)} for ${message.messageId}` +
        (reply === FALLBACK_REPLY ? " (fallback reply — see handler error above)" : ""),
    );
  } catch (err) {
    console.error("[whatsapp] sendOutbound failed:", err);
  }
}

router.post("/status", (req, res) => {
  const { MessageSid, MessageStatus, ErrorCode } = req.body ?? {};
  console.log("[twilio] status:", MessageSid, MessageStatus, ErrorCode ?? "");
  res.status(200).end();
});

export default router;