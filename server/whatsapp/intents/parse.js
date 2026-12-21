import { parseReport } from "../../intel/reports.js";
import { classifyIntent } from "./classify.js";
import { INTENT_REGISTRY } from "./registry.js";

/** Parse one complete WhatsApp message. Compliance and session commands win. */
export function parseIntent(text, session) {
  const raw = (text ?? "").trim();
  if (!raw) return { kind: "unknown" };

  if (session?.state && /^(cancel|stop|back|menu|exit)\s*$/i.test(raw)) {
    return { kind: "abort_session" };
  }
  if (session?.state) {
    const follow = matchSessionFollowup(session.state, raw);
    if (follow) return follow;
  }

  const exact = exactCommand(raw);
  if (exact) return exact;

  const classified = classifyIntent(raw);
  if (classified.intent === "unknown") return { kind: "unknown" };
  return { kind: classified.intent, args: extractArgs(classified.intent, raw) };
}

/**
 * Async entry used by the router. The decision model now runs before the
 * router (see whatsapp/index.js), so this is the keyword rules only.
 */
export async function parseIntentAsync(text, session) {
  return parseIntent(text, session);
}

/**
 * A decision-model verdict → the intent the keyword router should answer, or
 * null when the AI agent should. Only for confident, single requests the
 * router implements, and only when the parser finds every required argument
 * in the text itself (so "and beans?" goes to the agent, which has history).
 * @param {{ intent: string, confidence: number, needsAgent: number }} decision
 * @param {string} text
 */
export function simpleIntent(decision, text) {
  const entry = INTENT_REGISTRY[decision?.intent];
  if (!entry?.routerHandles) return null;
  if (decision.confidence < entry.minConfidence || decision.needsAgent >= 0.5) return null;
  const args = extractArgs(decision.intent, (text ?? "").trim());
  if ((entry.required ?? []).some((key) => args?.[key] == null)) return null;
  return { kind: decision.intent, args };
}

function exactCommand(text) {
  if (/^stop\s*$/i.test(text)) return { kind: "opt_out" };
  if (/^start\s*$/i.test(text)) return { kind: "opt_in" };
  if (/^less\s*$/i.test(text)) return { kind: "less_notifications" };
  if (/^weekly\s*$/i.test(text)) return { kind: "intel_weekly_on" };
  if (/^more\s*$/i.test(text)) return { kind: "more_info" };
  if (/^stock\s*$/i.test(text)) return { kind: "list_stock" };
  if (/^(help|menu|\?|commands?)\b/i.test(text) || /^(hi|hello|hey|yo|sup|hallo|habari)\b/i.test(text)) return { kind: "help" };
  return null;
}

export function extractArgs(intent, text) {
  switch (intent) {
    case "price_check": {
      const args = {};
      const commodity = extractCommodity(text);
      const market = extractMarket(text);
      if (commodity) args.commodity = commodity;
      if (market) args.market = market;
      return args;
    }
    case "nearby_markets":
      return parseCoords(text) ?? {};
    case "report_price":
      return parseReport(text) ?? {};
    case "cancel_transaction": {
      const match = /\bcancel\s+(TXN-\d+|[0-9a-f]{24})\b/i.exec(text);
      return match ? { ref: match[1] } : {};
    }
    default:
      return undefined;
  }
}

function matchSessionFollowup(state, raw) {
  const lower = raw.toLowerCase();
  switch (state) {
    case "awaiting_price_commodity": {
      const match = lower.replace(/[?!.,;:]+\s*$/g, "").match(/^([a-z][a-z ]*?)(?:\s+(?:in|at)\s+([a-z][a-z ]+))?$/);
      if (!match) return null;
      const args = { commodity: match[1].trim() };
      const market = cleanMarketName(match[2]);
      if (market) args.market = market;
      return { kind: "price_check", args };
    }
    case "awaiting_price_market_choice": {
      const number = Number(raw);
      return Number.isInteger(number) && number >= 1 ? { kind: "choose_price_market", args: { index: number - 1 } } : null;
    }
    case "awaiting_nearby_location": {
      const coords = parseCoords(raw);
      return coords ? { kind: "nearby_markets", args: coords } : null;
    }
    case "awaiting_order_confirmation":
      return /^yes\s*$/i.test(raw) ? { kind: "confirm_yes" } : /^no\s*$/i.test(raw) ? { kind: "confirm_no" } : null;
    case "awaiting_call_confirmation":
      return /^call\s*$/i.test(raw) ? { kind: "request_call" } : null;
    default:
      return null;
  }
}

function cleanedText(text) {
  return text.toLowerCase().replace(/[?!.,;:]+\s*$/g, "").replace(/\s+(please|thanks|thank you|now|today)\s*$/g, "").trim();
}

function extractCommodity(text) {
  const cleaned = cleanedText(text);
  const match = cleaned.match(/\bprices?\s+(?:of|for)\s+([a-z][a-z ]*?)(?:\s+(?:in|at|near)\s+.*)?$/) ||
    cleaned.match(/\bprices?\s+([a-z][a-z ]*?)(?:\s+(?:in|at|near)\s+.*)?$/) ||
    cleaned.match(/\b([a-z][a-z ]*?)\s+prices?(?:\s+(?:in|at|near)\s+.*)?$/) ||
    cleaned.match(/\b(?:how much|what.*cost|going for|rate of)\s+(?:is|are|does)?\s*([a-z][a-z ]*?)(?:\s+(?:in|at)\s+.*)?$/);
  return match?.[1]?.trim() || undefined;
}

function extractMarket(text) {
  const match = cleanedText(text).match(/\b(?:prices?|how much|what.*cost|going for|rate of)\b.*?\s(?:in|at)\s+([a-z][a-z ]+)$/);
  return cleanMarketName(match?.[1]);
}

function cleanMarketName(name) {
  const value = name?.toLowerCase().replace(/\b(the|market|markets)\b/g, "").replace(/\s+/g, " ").trim();
  return value || undefined;
}

function parseCoords(text) {
  const match = text?.match(/(-?\d+\.\d+)\s*[,;]\s*(-?\d+\.\d+)/);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return { lat: a, lng: b };
  if (Math.abs(b) <= 90 && Math.abs(a) <= 180) return { lat: b, lng: a };
  return null;
}
