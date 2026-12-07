// Tool-using WhatsApp agent backed by OpenRouter's OpenAI-compatible API.
//
// For each inbound message the model may call the tools in ./tools.js
// (prices, markets, payments, ...) over several rounds before writing the
// final reply. Conversation history is kept in the WhatsApp session.
//
// Env (all optional except the key):
//   OPENROUTER_API_KEY          required
//   OPENROUTER_MODEL            default "deepseek/deepseek-chat"; must support tool calling
//   OPENROUTER_FALLBACK_MODELS  comma-separated models OpenRouter tries if the
//                               main one errors or is unavailable, e.g.
//                               "openai/gpt-4o-mini,google/gemini-2.0-flash-001"
//   WHATSAPP_AI_MAX_ITERATIONS  model rounds per message, default 6
//   WHATSAPP_AI_MAX_TOKENS      max tokens per model call, default 1024
//   WHATSAPP_AI_HISTORY_TURNS   user/assistant turns kept, default 6
//   WHATSAPP_AI_TIMEOUT_MS      per-request timeout, default 20000
//   WHATSAPP_AI_MAX_ATTEMPTS    attempts per request on 429/5xx, default 3

import { executeTool, openaiToolDeclarationsFor } from "./tools.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import { presentToolResult } from "./present.js";
import { toWhatsAppText } from "../whatsapp/textFormat.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const TOOL_RESULT_CHAR_CAP = 15000;
const DEFAULT_MODEL = "deepseek/deepseek-chat";

function envInt(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

// Read per call so a changed env (or a test stub) takes effect without a reload.
function config() {
  return {
    model: process.env.OPENROUTER_MODEL || DEFAULT_MODEL,
    fallbackModels: (process.env.OPENROUTER_FALLBACK_MODELS || "")
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean),
    maxIterations: envInt("WHATSAPP_AI_MAX_ITERATIONS", 6),
    maxTokens: envInt("WHATSAPP_AI_MAX_TOKENS", 1024),
    historyTurns: envInt("WHATSAPP_AI_HISTORY_TURNS", 6),
    timeoutMs: envInt("WHATSAPP_AI_TIMEOUT_MS", 20000),
    maxAttempts: envInt("WHATSAPP_AI_MAX_ATTEMPTS", 3),
  };
}

/**
 * Run the agent for one inbound WhatsApp message.
 * @param {{ message: { text: string }, session?: { history?: {role: string, text: string}[] }, user: any, actor: any }} ctx
 * @returns {Promise<{ reply: string, nextSession: object }>}
 */
export async function runAgent(ctx) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("OPENROUTER_API_KEY is not set — it is required for the WhatsApp AI agent");
  }
  const cfg = config();

  const history = Array.isArray(ctx.session?.history) ? ctx.session.history : [];
  const messages = [
    { role: "system", content: buildSystemPrompt(ctx) },
    ...history.map((h) => ({
      role: h.role === "assistant" ? "assistant" : "user",
      content: h.text,
    })),
    { role: "user", content: ctx.message.text },
  ];

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
  if (process.env.OPENROUTER_SITE_URL) headers["HTTP-Referer"] = process.env.OPENROUTER_SITE_URL;
  if (process.env.OPENROUTER_SITE_NAME) headers["X-Title"] = process.env.OPENROUTER_SITE_NAME;

  const requestBase = {
    model: cfg.model,
    temperature: 0.2,
    max_tokens: cfg.maxTokens,
    tools: openaiToolDeclarationsFor(ctx.user),
    tool_choice: "auto",
    // Only route to providers that honour every parameter sent — above all
    // `tools`. Without this OpenRouter may pick a provider that ignores the
    // tools and the model answers without data.
    provider: { require_parameters: true },
  };
  // OpenRouter tries these in order when the main model fails.
  if (cfg.fallbackModels.length) requestBase.models = [cfg.model, ...cfg.fallbackModels];

  const started = Date.now();
  const toolsUsed = [];
  let finalText = "";
  let finished = false;
  let servedBy = cfg.model;
  let groundingRetried = false;
  let uncheckedText = null;

  for (let i = 0; i < cfg.maxIterations; i++) {
    const data = await callWithBackoff(
      () => postJson(headers, cfg.timeoutMs, { ...requestBase, messages }),
      cfg.maxAttempts,
    );
    if (data?.model) servedBy = data.model;

    const choice = data?.choices?.[0];
    if (!choice) {
      // OpenRouter reports some upstream failures inside a 200 body.
      const why = data?.error?.message ? `: ${data.error.message}` : "";
      throw new Error(`OpenRouter returned no choices for ${cfg.model}${why}`);
    }
    const msg = choice.message ?? {};

    if (choice.finish_reason === "content_filter") {
      finalText = "Sorry, I can't help with that.";
      finished = true;
      break;
    }

    if (!msg.tool_calls?.length) {
      const text = (msg.content ?? "").trim();
      // Models answer from earlier replies in the history instead of
      // looking things up again: "and beans?" got maize's numbers, and
      // "Mark TXN-00029 confirmed" got an old "not found". A reply with
      // figures, or about a specific record, with no tool call this turn is
      // sent back once to be looked up. (tool_choice "required" would be
      // stricter, but DeepSeek's providers on OpenRouter reject it.)
      const needsLookup = looksLikeData(text) || mentionsRecord(text) || mentionsRecord(ctx.message.text);
      if (!toolsUsed.length && !groundingRetried && needsLookup && i + 1 < cfg.maxIterations) {
        groundingRetried = true;
        uncheckedText = text;
        console.warn("[whatsapp-ai/openrouter-agent] reply was about data but called no tool; asking the model to look it up");
        messages.push({ role: "assistant", content: text });
        messages.push({ role: "user", content: GROUNDING_NUDGE });
        continue;
      }
      // Some models return nothing after the nudge when no lookup was needed
      // (e.g. they were declining a request). Their first reply stands then,
      // unless it carried figures.
      if (!text && uncheckedText && !looksLikeData(uncheckedText)) {
        finalText = uncheckedText;
        finished = true;
        break;
      }
      if (looksLikeRawJson(text)) {
        console.warn("[whatsapp-ai/openrouter-agent] model replied with raw JSON; not sending it");
        finalText = "";
      } else {
        finalText = text;
      }
      finished = true;
      break;
    }

    // Echo the assistant turn, then answer every tool call it made — the
    // API rejects the next request if any tool_call_id is left unanswered.
    messages.push({ role: "assistant", content: msg.content ?? null, tool_calls: msg.tool_calls });

    for (const tc of msg.tool_calls) {
      let content;
      try {
        const args = safeParseArgs(tc.function?.arguments);
        const raw = await executeTool(tc.function?.name, args, ctx);
        content = serialiseToolResult(presentToolResult(tc.function?.name, raw));
        toolsUsed.push(tc.function?.name);
      } catch (err) {
        console.warn(`[whatsapp-ai/openrouter-agent] tool ${tc.function?.name} failed:`, err.message);
        content = JSON.stringify({ error: err.message || "Tool failed", code: err.code });
        toolsUsed.push(`${tc.function?.name}!`);
      }
      messages.push({ role: "tool", tool_call_id: tc.id, content });
    }
  }

  if (!finalText) {
    finalText = finished
      ? "Sorry, I couldn't put that together. Could you rephrase?"
      : "That request took too many steps. Could you break it into smaller questions?";
  }
  finalText = toWhatsAppText(finalText) || "Sorry, I couldn't put that together. Could you rephrase?";

  console.log(
    `[whatsapp-ai/openrouter-agent] answered with ${servedBy} in ${Date.now() - started}ms` +
      ` (tools: ${toolsUsed.length ? toolsUsed.join(", ") : "none"})`,
  );

  const nextHistory = [
    ...history,
    { role: "user", text: ctx.message.text },
    { role: "assistant", text: finalText },
  ].slice(-cfg.historyTurns * 2);

  return {
    reply: finalText,
    nextSession: { state: "ai", data: {}, history: nextHistory },
  };
}

async function postJson(headers, timeoutMs, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    const err = new Error(`OpenRouter HTTP ${res.status} for ${body.model}: ${explainOpenRouterError(res.status, errText)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// Turn the usual OpenRouter failures into a log line that says what to fix.
function explainOpenRouterError(status, errText) {
  let detail = errText.slice(0, 300);
  try {
    detail = JSON.parse(errText)?.error?.message ?? detail;
  } catch {
    // not JSON; keep the raw text
  }
  if (status === 401) return `${detail} — check OPENROUTER_API_KEY`;
  if (status === 402) return `${detail} — the OpenRouter account is out of credits`;
  if (status === 404 && /tool|parameter/i.test(detail)) {
    return `${detail} — OPENROUTER_MODEL must be a model that supports tool calling`;
  }
  return detail;
}

async function callWithBackoff(fn, maxAttempts) {
  let delay = 1500;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const retryable = err?.status === 429 || (err?.status >= 500 && err?.status < 600);
      if (!retryable || attempt >= maxAttempts) throw err;
      console.warn(
        `[whatsapp-ai/openrouter-agent] HTTP ${err.status} (attempt ${attempt}/${maxAttempts}), retrying in ${delay}ms`,
      );
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
    }
  }
}

const GROUNDING_NUDGE =
  "Check: that reply is about records or figures, but you did not call a tool for this " +
  "message, and earlier replies may be wrong or out of date. Call the tools needed for this " +
  "message now and answer only from their results. If it truly needs no lookup (for example " +
  "you are declining the request), send the same reply again. Do not mention this check.";

/** Money, a quantity, or any number of 3+ digits: things that must come from a tool. */
function looksLikeData(text) {
  // References the user typed ("Cancel TXN-00018") are not figures.
  const withoutRefs = text.replace(/\b[A-Z]{2,}-\d+\b/gi, "");
  return /\bUGX\b|\d[\d,.]{2,}|\b\d+\s?(kg|km|%)/i.test(withoutRefs);
}

/** A specific record reference like TXN-00029 or PAY-00018. */
function mentionsRecord(text) {
  return /\b(TXN|PAY)-\d+\b/i.test(text ?? "");
}

/** The model pasted a tool result instead of writing a message. */
function looksLikeRawJson(text) {
  const t = text.replace(/^```(json)?\s*|```$/gi, "").replace(/^json\s*/i, "").trim();
  if (!/^[[{]/.test(t)) return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

function safeParseArgs(raw) {
  if (raw == null || raw === "") return {};
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function serialiseToolResult(value) {
  if (value === undefined) return "null";
  let json;
  try {
    json = JSON.stringify(value);
  } catch {
    json = JSON.stringify({ error: "could not serialise result" });
  }
  if (json.length > TOOL_RESULT_CHAR_CAP) {
    return `${json.slice(0, TOOL_RESULT_CHAR_CAP)}\n...[truncated; original length ${json.length} chars]`;
  }
  return json;
}
