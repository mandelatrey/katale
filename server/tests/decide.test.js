import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { decideMessage, decisionEnabled } from "../whatsapp/intents/decide.js";
import { parseIntentAsync } from "../whatsapp/intents/parse.js";

// The decision model (OpenRouter Decisions API) triages each free-form
// WhatsApp message. fetch is stubbed: no network in these tests.

const ok = (answers) =>
  vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ answers }) });

const good = {
  intent: { type: "choice", choice: "latest_statement", confidence: 0.98, probabilities: { latest_statement: 0.98 } },
  on_topic: { type: "noul", noul: 1 },
  needs_agent: { type: "noul", noul: 0.02 },
};

describe("decision model client", () => {
  const saved = { ...process.env };

  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = "test-key";
    delete process.env.WHATSAPP_AI_CLASSIFIER;
    delete process.env.OPENROUTER_DECISION_MODEL;
    delete process.env.WHATSAPP_AI_MIDDLEWARE;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...saved };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("posts to the Decisions API and returns the verdict", async () => {
    const f = ok(good);
    vi.stubGlobal("fetch", f);

    expect(await decideMessage("whats my balance", "Maize: UGX 1,100/kg")).toEqual({
      intent: "latest_statement",
      confidence: 0.98,
      onTopic: 1,
      needsAgent: 0.02,
      source: "decision",
    });

    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://openrouter.ai/api/alpha/decisions");
    expect(init.headers.Authorization).toBe("Bearer test-key");
    const body = JSON.parse(init.body);
    expect(body.model).toBe("nvidia/nemotron-3.5-decision-8b");
    expect(body.state).toEqual({ message: "whats my balance", previous_reply: "Maize: UGX 1,100/kg" });
    expect(Object.keys(body.questions)).toEqual(["intent", "on_topic", "needs_agent"]);
    expect(body.questions.intent.type).toBe("choice");
    expect(body.questions.intent.criteria).toHaveProperty("none");
    expect(body.questions.on_topic.type).toBe("noul");
    expect(body.questions.needs_agent.type).toBe("noul");
  });

  it("uses OPENROUTER_DECISION_MODEL", async () => {
    process.env.OPENROUTER_DECISION_MODEL = "some/decision-model";
    const f = ok(good);
    vi.stubGlobal("fetch", f);
    await decideMessage("hi", null);
    expect(JSON.parse(f.mock.calls[0][1].body).model).toBe("some/decision-model");
  });

  it("says when there is no previous reply", async () => {
    const f = ok(good);
    vi.stubGlobal("fetch", f);
    await decideMessage("whats my balance", null);
    expect(JSON.parse(f.mock.calls[0][1].body).state.previous_reply).toBe("(none: this starts a conversation)");
  });

  it("maps none to unknown", async () => {
    vi.stubGlobal("fetch", ok({ ...good, intent: { type: "choice", choice: "none", confidence: 1 } }));
    expect((await decideMessage("tell me a joke", null)).intent).toBe("unknown");
  });

  it("takes the confidence from the probabilities when it is missing", async () => {
    vi.stubGlobal("fetch", ok({ ...good, intent: { type: "choice", choice: "price_check", probabilities: { price_check: 0.91 } } }));
    expect((await decideMessage("maize price", null)).confidence).toBe(0.91);
  });

  it.each([
    ["a refusal", { ...good, intent: { type: "refusal" } }],
    ["a missing answer", { intent: good.intent, on_topic: good.on_topic }],
    ["an unknown intent", { ...good, intent: { type: "choice", choice: "delete_all", confidence: 1 } }],
    ["a non-number noul", { ...good, needs_agent: { type: "noul", noul: "low" } }],
    ["no confidence at all", { ...good, intent: { type: "choice", choice: "price_check" } }],
  ])("returns null for %s", async (_label, answers) => {
    vi.stubGlobal("fetch", ok(answers));
    expect(await decideMessage("anything", null)).toBeNull();
  });

  it("returns null for a 200 without answers", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ error: { message: "upstream" } }) }));
    expect(await decideMessage("anything", null)).toBeNull();
  });

  it("returns null on an HTTP error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) }));
    expect(await decideMessage("anything", null)).toBeNull();
  });

  it("returns null on a network error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("socket hang up")));
    expect(await decideMessage("anything", null)).toBeNull();
  });

  it("returns null without calling out when there is no key", async () => {
    delete process.env.OPENROUTER_API_KEY;
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(decisionEnabled()).toBe(false);
    expect(await decideMessage("anything", null)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("returns null without calling out when WHATSAPP_AI_CLASSIFIER=0", async () => {
    process.env.WHATSAPP_AI_CLASSIFIER = "0";
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(decisionEnabled()).toBe(false);
    expect(await decideMessage("anything", null)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("is off when the AI is turned off with WHATSAPP_AI_MIDDLEWARE=0", async () => {
    process.env.WHATSAPP_AI_MIDDLEWARE = "0";
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(decisionEnabled()).toBe(false);
    expect(await decideMessage("anything", null)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("parseIntentAsync uses only the keyword rules", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await parseIntentAsync("pending payments", null)).toEqual({ kind: "list_pending_payments", args: undefined });
    expect(f).not.toHaveBeenCalled();
  });
});
