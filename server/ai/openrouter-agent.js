// Tool-using WhatsApp agent backed by OpenRouter's OpenAI-compatible API.
//
// For each inbound message the model may call the tools in ./tools.js
// (prices, markets, payments, ...) over several rounds before writing the
// final reply. Conversation history is kept in the WhatsApp session.
//
// Env (all optional except the key):
//   OPENROUTER_API_KEY          required
//   OPENROUTER_MODEL            default "deepseek/deepseek-chat"
//   WHATSAPP_AI_MAX_ITERATIONS  model rounds per message, default 6
//   WHATSAPP_AI_MAX_TOKENS      max tokens per model call, default 1024
//   WHATSAPP_AI_HISTORY_TURNS   user/assistant turns kept, default 6
//   WHATSAPP_AI_TIMEOUT_MS      per-request timeout, default 20000
//   WHATSAPP_AI_MAX_ATTEMPTS    attempts per request on 429/5xx, default 3

import { executeTool, openaiToolDeclarations } from "./tools.js";
import { buildSystemPrompt } from "./systemPrompt.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const TOOL_RESULT_CHAR_CAP = 15000;
const REPLY_CHAR_CAP = 1500;

function envInt(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

// Read per call so a changed env (or a test stub) takes effect without a reload.
function config() {
  return {
    model: process.env.OPENROUTER_MODEL || "deepseek/deepseek-chat",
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

  let finalText = "";
  let finished = false;

  for (let i = 0; i < cfg.maxIterations; i++) {
    const data = await callWithBackoff(
      () =>
        postJson(headers, cfg.timeoutMs, {
          model: cfg.model,
          temperature: 0.2,
          max_tokens: cfg.maxTokens,
          messages,
          tools: openaiToolDeclarations,
          tool_choice: "auto",
        }),
      cfg.maxAttempts,
    );

    const choice = data?.choices?.[0];
    if (!choice) throw new Error("OpenRouter returned no choices");
    const msg = choice.message ?? {};

    if (choice.finish_reason === "content_filter") {
      finalText = "Sorry, I can't help with that.";
      finished = true;
      break;
    }

    if (!msg.tool_calls?.length) {
      finalText = (msg.content ?? "").trim();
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
        content = serialiseToolResult(raw);
      } catch (err) {
        console.warn(`[whatsapp-ai/openrouter-agent] tool ${tc.function?.name} failed:`, err.message);
        content = JSON.stringify({ error: err.message || "Tool failed", code: err.code });
      }
      messages.push({ role: "tool", tool_call_id: tc.id, content });
    }
  }

  if (!finalText) {
    finalText = finished
      ? "Sorry, I couldn't put that together. Could you rephrase?"
      : "That request took too many steps. Could you break it into smaller questions?";
  }
  if (finalText.length > REPLY_CHAR_CAP) finalText = `${finalText.slice(0, REPLY_CHAR_CAP)}…`;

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
    const err = new Error(`OpenRouter HTTP ${res.status}: ${errText.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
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
