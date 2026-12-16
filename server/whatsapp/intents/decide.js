// The decision model: the first look at every free-form WhatsApp message from
// a registered user. NVIDIA Nemotron 3.5 Decision 8B, through OpenRouter's
// Decisions API, answers three typed questions about the message: which
// supported request it is, whether it is on topic, and whether it needs the
// AI agent. It never extracts crops, markets or references; the keyword
// parser does that. Any failure returns null and the caller falls back.
//
//   OPENROUTER_DECISION_MODEL  default nvidia/nemotron-3.5-decision-8b
//   WHATSAPP_AI_CLASSIFIER=0   turns the decision step off (so does WHATSAPP_AI_MIDDLEWARE=0)

import { INTENT_CRITERIA } from "./classify.js";

const DECISIONS_URL = "https://openrouter.ai/api/alpha/decisions";
const DEFAULT_MODEL = "nvidia/nemotron-3.5-decision-8b";
const TIMEOUT_MS = 2500;
const NO_PREVIOUS_REPLY = "(none: this starts a conversation)";

// Validated live against the 12 sample messages in the design; keep verbatim.
const QUESTIONS = {
  intent: {
    type: "choice",
    instructions: "What is the user trying to do in `message`?",
    criteria: INTENT_CRITERIA,
  },
  on_topic: {
    type: "noul",
    instructions:
      "Is `message` about farming, produce, crop prices, markets, selling to Agribridge, payments, orders or the user's account with Agribridge?",
  },
  needs_agent: {
    type: "noul",
    instructions:
      "Does answering `message` need more than one simple lookup: several requests, comparisons, trends or history, an explanation of why, or a follow-up that only makes sense with `previous_reply`?",
  },
};

export function decisionModel() {
  return process.env.OPENROUTER_DECISION_MODEL || DEFAULT_MODEL;
}

/** Whether the decision step may run: key present, and neither it nor the AI turned off. */
export function decisionEnabled() {
  return (
    Boolean(process.env.OPENROUTER_API_KEY) &&
    process.env.WHATSAPP_AI_CLASSIFIER !== "0" &&
    process.env.WHATSAPP_AI_MIDDLEWARE !== "0"
  );
}

/**
 * @typedef {{ intent: string, confidence: number, onTopic: number, needsAgent: number, source: "decision" }} Decision
 * @param {string} text            The user's message.
 * @param {string | null} previousReply  The bot's last reply to them, if any.
 * @returns {Promise<Decision | null>}
 */
export async function decideMessage(text, previousReply) {
  if (!decisionEnabled()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers = {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
    };
    if (process.env.OPENROUTER_SITE_URL) headers["HTTP-Referer"] = process.env.OPENROUTER_SITE_URL;
    if (process.env.OPENROUTER_SITE_NAME) headers["X-Title"] = process.env.OPENROUTER_SITE_NAME;
    const response = await fetch(DECISIONS_URL, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: decisionModel(),
        state: { message: text, previous_reply: previousReply ?? NO_PREVIOUS_REPLY },
        questions: QUESTIONS,
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const decision = readAnswers((await response.json())?.answers);
    if (!decision) throw new Error("unexpected answer shape");
    return decision;
  } catch (err) {
    console.warn(`[whatsapp] decision model failed: ${err.message}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// A refusal, a missing answer or an off-list intent is a failure, not a guess.
function readAnswers(answers) {
  const intent = answers?.intent;
  if (intent?.type !== "choice" || !(intent.choice in INTENT_CRITERIA)) return null;
  const confidence = intent.confidence ?? intent.probabilities?.[intent.choice];
  const onTopic = answers.on_topic?.type === "noul" ? answers.on_topic.noul : undefined;
  const needsAgent = answers.needs_agent?.type === "noul" ? answers.needs_agent.noul : undefined;
  if (![confidence, onTopic, needsAgent].every((n) => typeof n === "number" && n >= 0 && n <= 1)) return null;
  return {
    intent: intent.choice === "none" ? "unknown" : intent.choice,
    confidence,
    onTopic,
    needsAgent,
    source: "decision",
  };
}
