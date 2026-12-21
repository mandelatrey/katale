// WhatsApp webhook entry point.

import express from "express";
import { waitUntil } from "@vercel/functions";
import User from "../models/User.js";
import { classifyIntent } from "./intents/classify.js";
import { parseReport } from "../intel/reports.js";
import { parseCrops, isBareCropList } from "../intel/crops.js";
import { labelFor } from "../intel/rules.js";
import { route, canReportPrice } from "./router.js";
import { getSessionStore } from "./sessions.js";
import { formatReply } from "./formatter.js";
import { metaProvider as provider } from "./providers/meta.js";
import { claimInboundMessage } from "./idempotency.js";
import { describeWebhookBody, maskPhone } from "./log.js";
import { runAgent } from "../ai/index.js";
import { handleSignup, selfSignupEnabled } from "./signup.js";
import { acceptInvite, isInviteAnswer } from "../intel/invites.js";
import { aiDailyLimit, claimAiMessage, claimVoiceNote, voiceDailyLimit } from "./quota.js";
import { transcribeAudio, voiceStatus, voiceMaxBytes } from "./transcribe.js";
import * as t from "./templates.js";
import { ensureDb, dbStatus, describeDbError } from "../lib/db.js";
import { decideMessage, decisionEnabled, decisionModel } from "./intents/decide.js";
import { simpleIntent } from "./intents/parse.js";
import { recordTurn, recentHistory, lastReply } from "./conversation.js";
import Commodity from "../models/Commodity.js";

const FALLBACK_REPLY =
  "Sorry, something went wrong on our end. Please try again in a moment.";

export const DB_UNAVAILABLE_REPLY =
  "Sorry, I can't reach our records right now. Please try again in a few minutes.";

// Unknown numbers sign themselves up (see signup.js). This reply is only
// used when WHATSAPP_SELF_SIGNUP=0 turns that off.
export const NOT_REGISTERED_REPLY =
  "This number isn't registered with Agribridge, so I can't help with that here. " +
  "Please ask the Agribridge team to add you as a user.";

// Opt-out / opt-in. Always handled by the keyword router, never by the
// model, and without the session so an AI conversation can't swallow them.
const COMPLIANCE_COMMAND = /^(stop|start|less|weekly)\s*$/i;

// Menu keywords and a bare greeting get the same fixed answer every time,
// straight from the router: no AI call, no cost, and it works when the AI
// is down. The AI conversation is left as it was.
const MENU_COMMAND = /^(help|menu|stock|hi|hello|hey|hallo|habari)[\s.!?]*$/i;

/**
 * Local testing without a phone: WHATSAPP_DRY_RUN=1 builds the reply while
 * the request waits and returns it as JSON instead of sending it through
 * Meta. Never in production, and never for requests that came
 * through a tunnel or proxy (they carry x-forwarded-for) — the reply holds
 * account data, so only a client on this machine may read it.
 */
export function dryRunAllowed(req) {
  return (
    process.env.WHATSAPP_DRY_RUN === "1" &&
    process.env.NODE_ENV !== "production" &&
    !req.get("x-forwarded-for")
  );
}

// Meta only needs a 200; anything else makes it retry the delivery.
function ack(res) {
  res.sendStatus(200);
}

/** Whether registered senders get the AI agent, and if not, why not. */
export function aiStatus() {
  if (process.env.WHATSAPP_AI_MIDDLEWARE === "0") {
    return { enabled: false, reason: "WHATSAPP_AI_MIDDLEWARE=0 turns the AI off" };
  }
  if (!process.env.OPENROUTER_API_KEY) {
    return { enabled: false, reason: "OPENROUTER_API_KEY is not set on this deployment" };
  }
  return {
    enabled: true,
    dailyLimit: aiDailyLimit() || null,
    selfSignup: selfSignupEnabled(),
    model: process.env.OPENROUTER_MODEL || "deepseek/deepseek-v4.1-flash",
    fallbackModels: (process.env.OPENROUTER_FALLBACK_MODELS || "")
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean),
  };
}

const router = express.Router();

router.get("/health", async (_req, res) => {
  // Configuration and connectivity only — never key values or the DB URI.
  const db = await dbStatus();
  res.json({
    status: db.error ? "degraded" : "ok",
    webhook: "whatsapp",
    implemented: true,
    db,
    ai: aiStatus(),
    voice: { ...voiceStatus(), dailyLimit: voiceDailyLimit() || null },
    decision: { enabled: decisionEnabled(), model: decisionModel() },
  });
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
  let message;

  try {
    console.log(`[whatsapp] webhook POST (${provider.name}): ${describeWebhookBody(req.body)}`);
    if (!provider.verifyRequest(req)) {
      console.warn(`[whatsapp] rejected ${provider.name} webhook with 403: signature check failed`);
      return res.status(403).end();
    }
    message = await provider.parseInbound(req);
  } catch (err) {
    console.error("[whatsapp] parseInbound failed:", err);
    return ack(res);
  }

  if (!message) return ack(res);

  console.log(
    `[whatsapp] inbound ${message.messageId} from ${maskPhone(message.fromPhoneE164)}` +
      ` (${message.text?.length ?? 0} chars${message.location ? ", location" : ""}${message.audio ? ", audio" : ""})`,
  );

  if (dryRunAllowed(req)) {
    let reply = null;
    await processInboundMessage(provider, message, async ({ text }) => {
      reply = text;
    });
    return res.json({ dryRun: true, reply });
  }
  if (process.env.WHATSAPP_DRY_RUN === "1") {
    console.warn("[whatsapp] WHATSAPP_DRY_RUN ignored: production, or request came through a tunnel/proxy");
  }

  // Acknowledge the provider before database, AI, or outbound API work.
  // Meta retries slow deliveries, so the reply is produced after the
  // response is sent.
  ack(res);

  // On Vercel the function can be frozen once the response ends, which
  // would drop the reply mid-flight. waitUntil keeps it alive until the
  // work settles; outside Vercel it is a no-op and the promise just runs.
  waitUntil(
    processInboundMessage(provider, message).catch((err) => {
      console.error("[whatsapp] background processing failed:", err);
    }),
  );
});

async function processInboundMessage(provider, message, send = (m) => provider.sendOutbound(m)) {
  // This route runs before the API's database middleware so the ack is
  // never delayed, so connect here. Without it every query waits on
  // mongoose's buffer for 10 s and throws.
  try {
    await ensureDb();
  } catch (err) {
    console.error(`[whatsapp] database unavailable, can't answer ${message.messageId}: ${describeDbError(err)}`);
    try {
      await send({ to: message.fromPhoneE164, text: DB_UNAVAILABLE_REPLY });
    } catch (sendErr) {
      console.error("[whatsapp] sendOutbound failed:", sendErr);
    }
    return;
  }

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
  // Set only for registered, unblocked senders: their turns go in the log.
  let logTurn = null;
  // What a voice note said, when it was understood: shown above the reply.
  let heard = null;

  try {
    const user = await User.findOne({ phoneE164: message.fromPhoneE164 });
    // A member replying to a network invite; works even with self sign-up off.
    // An existing account is only considered when no conversation is pending
    // (an awaiting_* state, e.g. awaiting_order_confirmation), so a "yes" meant for that isn't taken.
    let invited = null;
    if (!user) {
      invited = await acceptInvite({ phoneE164: message.fromPhoneE164, text: message.text });
    } else if (!user.blocked && !user.messagingConsent?.optedIn && isInviteAnswer(message.text)) {
      // idle and "ai" (saved after every AI turn) are not pending; awaiting_* are.
      const pending = await getSessionStore().load(message.fromPhoneE164);
      if (!/^awaiting_/.test(pending?.state ?? "")) {
        invited = await acceptInvite({ phoneE164: message.fromPhoneE164, text: message.text, user });
      }
    }
    if (invited) {
      reply = invited.reply;
      // Drop any half-finished self sign-up; the invite settled it.
      if (!user) nextSession = { state: "idle", data: {} };
      if (user) logTurn = { userId: user._id, handledBy: "system" };
    } else if (!user && selfSignupEnabled()) {
      // Unknown number: the sign-up questions. No AI, no account data.
      const session = await getSessionStore().load(message.fromPhoneE164);
      ({ reply, nextSession } = await handleSignup({ message, session }));
    } else if (!user) {
      console.log(`[whatsapp] unregistered sender ${maskPhone(message.fromPhoneE164)}, sent registration notice`);
      reply = NOT_REGISTERED_REPLY;
    } else if (user.blocked) {
      // Blocked by the team: no reply at all, so nothing is spent on them.
      console.log(`[whatsapp] ignored ${message.messageId} from blocked user ${maskPhone(message.fromPhoneE164)}`);
      return;
    } else {
      const session = await getSessionStore().load(message.fromPhoneE164);
      const actor = { userId: user._id.toString(), role: user.role, source: "whatsapp" };
      const voice = message.audio ? await hearVoiceNote(provider, message, user) : null;
      if (voice?.reply) {
        // Not understood, too long, over the limit or voice off: ask for text.
        reply = voice.reply;
        logTurn = { userId: user._id, handledBy: "system", userText: VOICE_LOG_PREFIX.trim() };
      } else {
        // Understood: the transcript goes through exactly what typed text does.
        const heardMessage = voice ? { ...message, text: voice.transcript } : message;
        let handledBy;
        ({ reply, nextSession, handledBy } = await buildReply({ message: heardMessage, user, session, actor }));
        logTurn = { userId: user._id, handledBy, ...(voice ? { userText: VOICE_LOG_PREFIX + voice.transcript } : {}) };
        heard = voice?.transcript ?? null;
      }
    }
  } catch (err) {
    console.error(`[whatsapp] handler error for ${message.messageId}: ${err?.message}`, err);
  }

  if (nextSession) {
    try {
      await getSessionStore().save(message.fromPhoneE164, nextSession);
    } catch (err) {
      console.error("[whatsapp] session save failed:", err);
    }
  }

  try {
    await send({ to: message.fromPhoneE164, text: heard ? `${t.voiceHeard({ transcript: heard })}\n\n${reply}` : reply });
    console.log(
      `[whatsapp] replied to ${maskPhone(message.fromPhoneE164)} for ${message.messageId}` +
        (reply === FALLBACK_REPLY ? " (fallback reply — see handler error above)" : ""),
    );
  } catch (err) {
    console.error("[whatsapp] sendOutbound failed:", err);
    return;
  }

  // After the reply is sent, so the log can never delay or block it.
  if (logTurn) {
    try {
      await recordTurn({
        phoneE164: message.fromPhoneE164,
        userId: logTurn.userId,
        // Voice notes, images and documents arrive without text.
        userText: logTurn.userText ?? (message.text?.trim() ? message.text : MEDIA_PLACEHOLDER),
        replyText: reply,
        handledBy: logTurn.handledBy ?? "router",
      });
    } catch (err) {
      console.error(`[whatsapp] conversation log write failed for ${message.messageId}: ${err.message}`);
    }
  }
}

const MEDIA_PLACEHOLDER = "(media message)";
// Marks a transcribed voice note in the conversation log, so the agent's
// history shows it was spoken (and may hold transcription slips).
const VOICE_LOG_PREFIX = "[voice note] ";

/**
 * Download and transcribe a voice note from a registered sender.
 * @returns {Promise<{ transcript: string } | { reply: string }>} the words, or
 *   the reply to send instead when there are none
 */
async function hearVoiceNote(provider, message, user) {
  const phone = maskPhone(message.fromPhoneE164);
  const status = voiceStatus();
  if (!status.enabled) {
    console.log(`[whatsapp] voice note from ${phone} not transcribed: ${status.reason}`);
    return { reply: t.voiceUnavailable() };
  }
  const quota = await claimVoiceNote(user);
  if (!quota.allowed) {
    console.log(`[whatsapp] ${phone} is over the daily voice note limit (${quota.used}/${quota.limit})`);
    return { reply: t.voiceUnavailable({ reason: "limit" }) };
  }

  let audio;
  try {
    audio = await provider.downloadMedia(message.audio.mediaId, { maxBytes: voiceMaxBytes() });
  } catch (err) {
    if (err.tooLarge) {
      console.log(`[whatsapp] voice note ${message.messageId} not transcribed: ${err.message}`);
      return { reply: t.voiceUnavailable({ reason: "too_long" }) };
    }
    console.error(`[whatsapp] voice note download failed for ${message.messageId}: ${err.message}`);
    return { reply: t.voiceNotUnderstood() };
  }

  try {
    const started = Date.now();
    const { text, cost } = await transcribeAudio({
      bytes: audio.bytes,
      mimeType: audio.mimeType || message.audio.mimeType,
    });
    console.log(
      `[whatsapp] transcribed voice note ${message.messageId} (${audio.bytes.length} bytes, ` +
        `${text.length} chars, ${Date.now() - started} ms${cost != null ? `, $${cost}` : ""})`,
    );
    // Transcripts end in "." or "?", which typed commands don't: "Stock."
    // must reach the keyword router as "Stock".
    const transcript = text.replace(/[\s.!?…]+$/u, "");
    return transcript ? { transcript } : { reply: t.voiceNotUnderstood() };
  } catch (err) {
    console.error(`[whatsapp] transcription failed for ${message.messageId}: ${err.message}`);
    return { reply: t.voiceNotUnderstood() };
  }
}

function historyTurns() {
  const n = Number(process.env.WHATSAPP_AI_HISTORY_TURNS);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 6;
}

const CROPS_NUDGE = "\n\nTell me what you grow (e.g. *maize, beans*) and I'll send price alerts for it.";

/**
 * Registered sender, before the usual answer. Crops: a farmer we have already
 * asked who answers with just a crop list gets it saved (no AI); a farmer with
 * no crops who asks a price question is asked once what they grow. A price
 * report from a coordinator or the team goes to the router, never the AI.
 * @returns {Promise<{ reply: string, nextSession?: object, handledBy: "router" | "agent" | "system" }>}
 */
async function buildReply(ctx) {
  const { user } = ctx;
  const text = ctx.message.text?.trim() ?? "";
  const isFarmer = user.role === "farmer";
  const noCrops = !user.crops?.length;

  if (isFarmer && noCrops && user.cropsAskedAt) {
    const commodities = await Commodity.find().lean();
    if (isBareCropList(text, commodities)) {
      const crops = parseCrops(text, commodities);
      await User.updateOne({ _id: user._id }, { $set: { crops } });
      const labels = crops.map((key) => commodities.find((c) => c.key === key)?.label ?? labelFor({ item: key }));
      return { reply: t.cropsSaved({ crops: labels }), nextSession: undefined, handledBy: "system" };
    }
  }

  // "DAP 50kg 165000 Luwero" from a coordinator or the team. Anyone else, or an
  // item we don't know ("sold 50kg 20000 in Kampala"), carries on as usual.
  const report = parseReport(text);
  if (report && (await canReportPrice(user, report))) {
    const result = await route({ ...ctx, session: null, intent: { kind: "report_price", args: report } });
    return { reply: formatReply(result), nextSession: undefined, handledBy: "router" };
  }

  const result = await buildAnswer(ctx);

  if (isFarmer && noCrops && !user.cropsAskedAt && classifyIntent(text).intent === "price_check") {
    await User.updateOne({ _id: user._id }, { $set: { cropsAskedAt: new Date() } });
    return { ...result, reply: result.reply + CROPS_NUDGE };
  }
  return result;
}

/**
 * Registered sender. Fixed commands first; then the decision model decides:
 * simple requests get the keyword router's fixed reply, off-topic messages a
 * fixed notice, everything else the AI agent with the verdict and history.
 * @returns {Promise<{ reply: string, nextSession?: object, handledBy: "router" | "agent" | "system" }>}
 */
async function buildAnswer(ctx) {
  const text = ctx.message.text?.trim() ?? "";
  if (COMPLIANCE_COMMAND.test(text)) return routerReply({ ...ctx, session: null });
  if (MENU_COMMAND.test(text)) {
    const { reply } = await routerReply({ ...ctx, session: null });
    return { reply, nextSession: undefined, handledBy: "router" };
  }
  // Mid-way through a router question ("Which commodity?"): the router
  // reads the answer.
  if (ctx.session?.state?.startsWith("awaiting_")) return routerReply(ctx);

  const phone = ctx.message.fromPhoneE164;
  const logKey = { phoneE164: phone, userId: ctx.user._id };
  // Nothing to judge in a voice note or image: it goes on as before.
  const decision =
    text && decisionEnabled() ? await decideMessage(text, await lastReply(logKey).catch(() => null)) : null;
  if (decision) {
    if (decision.intent === "unknown" && decision.onTopic < 0.5) {
      return { reply: t.offTopic(), nextSession: { state: "idle", data: {} }, handledBy: "system" };
    }
    const intent = await confirmSimple(simpleIntent(decision, text));
    if (intent) return routerReply({ ...ctx, intent });
  }

  const ai = aiStatus();
  if (!ai.enabled) {
    console.log(`[whatsapp] AI off (${ai.reason}); answering with the keyword router`);
    return routerReply(ctx);
  }

  const quota = await claimAiMessage(ctx.user);
  if (!quota.allowed) {
    console.log(
      `[whatsapp] ${maskPhone(phone)} is over the daily AI limit (${quota.used}/${quota.limit}); keyword router only`,
    );
    return overLimitReply(ctx, quota.limit);
  }

  try {
    const history = await recentHistory(logKey, historyTurns()).catch((err) => {
      console.error(`[whatsapp] conversation log read failed: ${err.message}`);
      return [];
    });
    const result = await runAgent({ ...ctx, history, ...(decision ? { decision } : {}) });
    return { ...result, handledBy: "agent" };
  } catch (err) {
    console.error(`[whatsapp] AI agent failed, falling back to keyword router: ${err.message}`);
    // Start the router fresh; the conversation itself is in the log.
    return routerReply({ ...ctx, session: null }, { aiFailed: true });
  }
}

/**
 * The keyword parser captures the rest of a sentence as the crop ("maize
 * prices are too low these days" → "are too low these days"), so a price
 * check only takes the simple path for a crop the app knows, by key or label.
 * The crop is passed on as its key, which is what prices are stored under.
 */
async function confirmSimple(intent) {
  if (intent?.kind !== "price_check") return intent;
  const name = intent.args.commodity.trim().toLowerCase();
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  try {
    const known = await Commodity.findOne({
      $or: [{ key: name.replace(/\s+/g, "_") }, { label: new RegExp(`^${escaped}$`, "i") }],
    })
      .select({ key: 1 })
      .lean();
    return known ? { ...intent, args: { ...intent.args, commodity: known.key } } : null;
  } catch (err) {
    console.error(`[whatsapp] commodity check failed, using the agent: ${err.message}`);
    return null;
  }
}

// Over the daily AI limit: keyword commands (PRICE, STOCK, "maize prices",
// ...) still work; anything that needs the AI gets the limit notice.
async function overLimitReply(ctx, limit) {
  const result = await route(ctx);
  const reply = result.kind === "unknown" ? t.aiLimitReached({ limit }) : formatReply(result);
  return { reply, nextSession: result.nextSession, handledBy: "router" };
}

async function routerReply(ctx, { aiFailed = false } = {}) {
  const actionResult = await route(ctx);
  // The sender wrote a free-form question the AI should have answered;
  // "didn't catch that" would blame them for our failure.
  const result =
    aiFailed && actionResult.kind === "unknown" ? { ...actionResult, kind: "ai_unavailable" } : actionResult;
  return { reply: formatReply(result), nextSession: actionResult.nextSession, handledBy: "router" };
}

export default router;