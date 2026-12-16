import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { classifyWithModel } from "../whatsapp/intents/classify.js";
import { parseIntentAsync } from "../whatsapp/intents/parse.js";

// The intent classifier asks an OpenRouter model which supported command a
// free-form message is. fetch is stubbed: no network in these tests.

function modelReply(content, { ok = true, status = 200 } = {}) {
  return vi.fn().mockResolvedValue({
    ok,
    status,
    text: async () => "",
    json: async () => ({ choices: [{ message: { content } }] }),
  });
}

describe("OpenRouter intent classifier", () => {
  const saved = { ...process.env };

  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = "test-key";
    delete process.env.WHATSAPP_AI_CLASSIFIER;
    delete process.env.OPENROUTER_CLASSIFIER_MODEL;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...saved };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns the model's intent and confidence", async () => {
    const fetch = modelReply(JSON.stringify({ intent: "latest_statement", confidence: 0.9 }));
    vi.stubGlobal("fetch", fetch);

    const result = await classifyWithModel("whats my balance looking like", "idle");

    expect(result).toMatchObject({ intent: "latest_statement", confidence: 0.9, source: "openrouter" });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const body = JSON.parse(init.body);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(JSON.stringify(body.messages)).toContain("whats my balance looking like");
  });

  it("uses OPENROUTER_CLASSIFIER_MODEL when set", async () => {
    process.env.OPENROUTER_CLASSIFIER_MODEL = "some/small-model";
    const fetch = modelReply(JSON.stringify({ intent: "none", confidence: 0.8 }));
    vi.stubGlobal("fetch", fetch);

    await classifyWithModel("hello there", "idle");

    expect(JSON.parse(fetch.mock.calls[0][1].body).model).toBe("some/small-model");
  });

  it("maps 'none' to unknown", async () => {
    vi.stubGlobal("fetch", modelReply(JSON.stringify({ intent: "none", confidence: 0.95 })));
    expect((await classifyWithModel("tell me a joke", "idle")).intent).toBe("unknown");
  });

  it("treats an intent below its confidence floor as unknown", async () => {
    // cancel_transaction needs 0.95: a write is never guessed at.
    vi.stubGlobal("fetch", modelReply(JSON.stringify({ intent: "cancel_transaction", confidence: 0.7 })));
    expect((await classifyWithModel("cancel TXN-00012 maybe", "idle")).intent).toBe("unknown");
  });

  it("accepts JSON wrapped in a code fence", async () => {
    vi.stubGlobal("fetch", modelReply('```json\n{"intent":"price_check","confidence":0.88}\n```'));
    expect((await classifyWithModel("maize going for?", "idle")).intent).toBe("price_check");
  });

  it.each([
    ["an intent outside the supported list", JSON.stringify({ intent: "delete_everything", confidence: 1 })],
    ["a reply that is not JSON", "price_check"],
    ["a missing confidence", JSON.stringify({ intent: "price_check" })],
  ])("returns null for %s", async (_label, content) => {
    vi.stubGlobal("fetch", modelReply(content));
    expect(await classifyWithModel("anything", "idle")).toBeNull();
  });

  it("returns null on an HTTP error", async () => {
    vi.stubGlobal("fetch", modelReply("", { ok: false, status: 500 }));
    expect(await classifyWithModel("anything", "idle")).toBeNull();
  });

  it("returns null without calling out when there is no key", async () => {
    delete process.env.OPENROUTER_API_KEY;
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await classifyWithModel("anything", "idle")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns null without calling out when WHATSAPP_AI_CLASSIFIER=0", async () => {
    process.env.WHATSAPP_AI_CLASSIFIER = "0";
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await classifyWithModel("anything", "idle")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("no longer calls Typesafe even when its key is set", async () => {
    delete process.env.OPENROUTER_API_KEY;
    process.env.TYPESAFE_API_KEY = "old-key";
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await parseIntentAsync("whats my balance", null);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("parseIntentAsync with the model classifier", () => {
  const saved = { ...process.env };

  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = "test-key";
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...saved };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("routes on the model's answer and still extracts args with rules", async () => {
    vi.stubGlobal("fetch", modelReply(JSON.stringify({ intent: "price_check", confidence: 0.9 })));
    expect(await parseIntentAsync("price of maize", null)).toEqual({
      kind: "price_check",
      args: { commodity: "maize" },
    });
  });

  it("falls back to the keyword rules when the model fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    expect(await parseIntentAsync("pending payments", null)).toEqual({
      kind: "list_pending_payments",
      args: undefined,
    });
  });

  it("uses the keyword rules when the model is unsure", async () => {
    // The model is below the cancel floor; the exact CANCEL TXN-… rule is not.
    vi.stubGlobal("fetch", modelReply(JSON.stringify({ intent: "cancel_transaction", confidence: 0.9 })));
    expect(await parseIntentAsync("cancel TXN-00029", null)).toEqual({
      kind: "cancel_transaction",
      args: { ref: "TXN-00029" },
    });
  });

  it("never asks the model about exact commands", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect((await parseIntentAsync("STOP", null)).kind).toBe("opt_out");
    expect(fetch).not.toHaveBeenCalled();
  });
});
