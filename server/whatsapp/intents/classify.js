import { CLASSIFIABLE_INTENTS, INTENT_REGISTRY } from "./registry.js";

// A dependency-free offline classifier. An online model can later implement
// this same contract without changing the parser or router.
const RULES = {
  price_check: [
    [/\bprices?\b/i, 0.92],
    [/\b(how much|what.*cost|going for|rate of)\b/i, 0.82],
    [/\b(maize|beans|coffee|rice|cassava|matooke)\b.*\b(at|in)\b/i, 0.66],
  ],
  nearby_markets: [
    [/\bnearby\b|\bnear\s+me\b|\bmarkets?\s+near\b|\bnear(?:by)?\s+markets?\b/i, 0.93],
    [/\b(where|which market).*(buy|sell)\b/i, 0.72],
  ],
  list_pending_payments: [
    [/\bpending\s+payments?\b|\bpayments?\s+pending\b/i, 0.95],
    // Words in between, e.g. "what payments are pending?", "which payments are still unpaid".
    [/\bpayments?\b.*\b(pending|unpaid|outstanding|due)\b|\b(pending|unpaid|outstanding)\b.*\bpayments?\b/i, 0.9],
  ],
  latest_statement: [[/\b(latest\s+)?statements?\b|\bbalance\b/i, 0.82]],
  create_transaction: [[/\b(buy|sell|create\s+(a\s+)?transaction|new\s+transaction)\b/i, 0.85]],
  cancel_transaction: [[/\bcancel\s+(TXN-\d+|[0-9a-f]{24})\b/i, 0.99]],
};

export function classifyIntent(text) {
  const raw = (text ?? "").trim();
  const candidates = CLASSIFIABLE_INTENTS.map((intent) => {
    const confidence = Math.max(0, ...(RULES[intent] ?? []).map(([pattern, score]) => (pattern.test(raw) ? score : 0)));
    return { intent, confidence };
  }).sort((a, b) => b.confidence - a.confidence);
  const [top, ...alternatives] = candidates;
  const minConfidence = INTENT_REGISTRY[top.intent]?.minConfidence ?? 1;
  return {
    intent: top.confidence >= minConfidence ? top.intent : "unknown",
    confidence: top.confidence,
    alternatives: alternatives.filter((candidate) => candidate.confidence > 0),
    source: "rules",
  };
}

const INTENT_CRITERIA = {
  price_check: "Checking current commodity prices, optionally for a named market.",
  nearby_markets: "Finding markets close to the user or where to buy or sell produce.",
  list_pending_payments: "Viewing pending or unpaid payments.",
  latest_statement: "Viewing an account statement or balance.",
  create_transaction: "Creating or recording a buy or sell transaction.",
  cancel_transaction: "Cancelling an identified transaction.",
  none: "None of these, unclear, casual conversation, or insufficient information.",
};

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const TIMEOUT_MS = 2500;

const CLASSIFIER_PROMPT = [
  "You classify one WhatsApp message sent to Agribridge, an agricultural trading service in Uganda.",
  "Pick the single intent that matches what the sender is trying to do:",
  ...Object.entries(INTENT_CRITERIA).map(([intent, meaning]) => `- ${intent}: ${meaning}`),
  "Choose none when the message is not covered or is unclear.",
  "Do not extract names, numbers or ids; only classify.",
  'Answer with JSON only: {"intent": "<one intent above>", "confidence": <0 to 1>}',
].join("\n");

/** Whether the model classifier may run (key present, not turned off). */
export function modelClassifierEnabled() {
  return Boolean(process.env.OPENROUTER_API_KEY) && process.env.WHATSAPP_AI_CLASSIFIER !== "0";
}

/**
 * OpenRouter classifier. Asks a model which supported command a free-form
 * message is; it never extracts ids, commodities or coordinates and never
 * executes anything. Returns null on any failure so the caller uses the
 * keyword rules instead. The registry's confidence floors still apply.
 */
export async function classifyWithModel(text, sessionState) {
  if (!modelClassifierEnabled()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers = {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
    };
    if (process.env.OPENROUTER_SITE_URL) headers["HTTP-Referer"] = process.env.OPENROUTER_SITE_URL;
    if (process.env.OPENROUTER_SITE_NAME) headers["X-Title"] = process.env.OPENROUTER_SITE_NAME;
    const response = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: process.env.OPENROUTER_CLASSIFIER_MODEL || process.env.OPENROUTER_MODEL || "deepseek/deepseek-chat",
        temperature: 0,
        max_tokens: 60,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: CLASSIFIER_PROMPT },
          { role: "user", content: `Conversation state: ${sessionState ?? "idle"}\nMessage: ${text}` },
        ],
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json();
    const answer = parseAnswer(body?.choices?.[0]?.message?.content);
    if (!answer) throw new Error("model returned an invalid intent answer");
    const intent = answer.intent === "none" ? "unknown" : answer.intent;
    const floor = INTENT_REGISTRY[intent]?.minConfidence ?? 0;
    return {
      intent: answer.confidence >= floor ? intent : "unknown",
      confidence: answer.confidence,
      alternatives: [],
      source: "openrouter",
    };
  } catch (err) {
    console.warn(`[whatsapp] model classification failed; using rules: ${err.message}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseAnswer(content) {
  if (typeof content !== "string") return null;
  const json = content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "");
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const { intent, confidence } = parsed ?? {};
  if (!(intent in INTENT_CRITERIA)) return null;
  if (typeof confidence !== "number" || confidence < 0 || confidence > 1) return null;
  return { intent, confidence };
}
