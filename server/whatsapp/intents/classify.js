import { parseReport } from "../../intel/reports.js";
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
  // "DAP 50kg 165000 Luwero": the shape is the signal, parseReport is the test.
  // Text that says "price" is more likely a question; it scores below report_price's minimum.
  report_price: [
    [{ test: (text) => parseReport(text) !== null && !/\bprices?\b/i.test(text) }, 0.95],
    [{ test: (text) => parseReport(text) !== null }, 0.85],
  ],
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

const JEV_INTENT_CRITERIA = {
  price_check: "Checking current commodity prices, optionally for a named market.",
  nearby_markets: "Finding markets close to the user or where to buy or sell produce.",
  list_pending_payments: "Viewing pending or unpaid payments.",
  latest_statement: "Viewing an account statement or balance.",
  create_transaction: "Creating or recording a buy or sell transaction.",
  report_price: "Reporting an item's price in a place, e.g. DAP 50kg 165000 Luwero.",
  cancel_transaction: "Cancelling an identified transaction.",
  none: "None of these, unclear, casual conversation, or insufficient information.",
};

/**
 * Jev System One adapter. It asks atomic typed questions in one request; it
 * never asks Jev to extract IDs, commodities, coordinates, or execute work.
 */
export async function classifyWithJev(text, sessionState) {
  const apiKey = process.env.TYPESAFE_API_KEY;
  if (!apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch("https://api.typesafe.ai/v1/systemone", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        state: { message: text, session_state: sessionState ?? "idle" },
        model: process.env.JEV_MODEL || "jev-latest",
        questions: {
          intent: {
            type: "choice",
            instructions: "What is the user trying to do in `message`? Choose none when the request is not covered or is unclear.",
            criteria: JEV_INTENT_CRITERIA,
          },
          asks_for_location: {
            type: "noul",
            instructions: "Does `message` ask to find a market near the user or require the user's location?",
          },
          requests_write: {
            type: "noul",
            instructions: "Does `message` request creation, cancellation, or another change to a record?",
          },
        },
      }),
    });
    if (!response.ok) throw new Error(`Jev HTTP ${response.status}`);
    const body = await response.json();
    const answer = body?.answers?.intent;
    if (!answer?.choice || typeof answer.confidence !== "number") throw new Error("Jev returned an invalid intent answer");
    return {
      intent: answer.choice === "none" ? "unknown" : answer.choice,
      confidence: answer.confidence,
      alternatives: Object.entries(answer.probabilities ?? {}).filter(([intent]) => intent !== answer.choice).map(([intent, confidence]) => ({ intent, confidence })),
      source: "jev",
      signals: { asksForLocation: body.answers?.asks_for_location?.noul, requestsWrite: body.answers?.requests_write?.noul },
    };
  } catch (err) {
    console.warn(`[whatsapp] Jev classification failed; using rules: ${err.message}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
