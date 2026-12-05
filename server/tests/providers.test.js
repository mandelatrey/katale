import { describe, it, expect, vi, afterEach } from "vitest";
import { providerFromRequest } from "../whatsapp/providers/index.js";
import { twilioProvider } from "../whatsapp/providers/twilio.js";
import { metaProvider } from "../whatsapp/providers/meta.js";
import crypto from "node:crypto";
import { maskPhone, describeWebhookBody } from "../whatsapp/log.js";

const fakeReq = ({ headers = {}, body = {} } = {}) => ({
  get: (name) => headers[name.toLowerCase()],
  body,
});

describe("providerFromRequest", () => {
  it("selects meta for Meta Cloud API payloads", () => {
    expect(
      providerFromRequest(
        fakeReq({ body: { object: "whatsapp_business_account" } }),
      ),
    ).toBe(metaProvider);
  });

  it("selects twilio for Twilio form payloads", () => {
    expect(
      providerFromRequest(fakeReq({ body: { From: "whatsapp:+256..." } })),
    ).toBe(twilioProvider);
  });

  it("honours x-whatsapp-provider override", () => {
    expect(
      providerFromRequest(
        fakeReq({ headers: { "x-whatsapp-provider": "meta" } }),
      ),
    ).toBe(metaProvider);
  });

  it("defaults to twilio for unknown shapes", () => {
    expect(providerFromRequest(fakeReq())).toBe(twilioProvider);
  });

  it("parseInbound returns null for unrecognised body shapes", async () => {
    // empty body → no whatsapp: prefix → null (not a throw)
    expect(await twilioProvider.parseInbound({})).toBeNull();
    expect(await metaProvider.parseInbound({})).toBeNull();
  });

  it("sendOutbound throws when credentials are missing", async () => {
    await expect(metaProvider.sendOutbound({ to: "+256700000001", text: "hi" }))
      .rejects.toThrow(/not configured/);
  });

  it("verifies signed Twilio form requests when enforcement is enabled", () => {
    const previous = process.env.WHATSAPP_REQUIRE_SIGNATURES;
    const token = process.env.TWILIO_AUTH_TOKEN;
    process.env.WHATSAPP_REQUIRE_SIGNATURES = "1";
    process.env.TWILIO_AUTH_TOKEN = "test-token";
    const url = "https://example.test/api/whatsapp/webhook";
    const body = { Body: "hi", From: "whatsapp:+256700000001" };
    const signed = `${url}BodyhiFromwhatsapp:+256700000001`;
    const signature = crypto.createHmac("sha1", "test-token").update(signed).digest("base64");
    const headers = { "x-twilio-signature": signature };
    const req = { ...fakeReq({ headers, body }), protocol: "https", originalUrl: "/api/whatsapp/webhook" };
    req.get = (name) => name.toLowerCase() === "host" ? "example.test" : headers[name.toLowerCase()];
    expect(twilioProvider.verifyRequest(req)).toBe(true);
    process.env.WHATSAPP_REQUIRE_SIGNATURES = previous;
    process.env.TWILIO_AUTH_TOKEN = token;
  });
});

describe("webhook diagnostics", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("masks phone numbers but keeps them distinguishable", () => {
    expect(maskPhone("+256700123456")).toBe("+2567*****456");
    expect(maskPhone(undefined)).toBe("(none)");
    expect(maskPhone("+1234")).toBe("***");
  });

  it("summarises Meta webhook bodies without message content", () => {
    const body = {
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: { messages: [{ text: { body: "secret" } }] } }] }],
    };
    const summary = describeWebhookBody(body);
    expect(summary).toBe("object=whatsapp_business_account field=messages messages=1 statuses=0");
    expect(summary).not.toContain("secret");
  });

  it("logs why a Meta signature check failed", () => {
    vi.stubEnv("WHATSAPP_REQUIRE_SIGNATURES", "1");
    vi.stubEnv("META_APP_SECRET", "right-secret");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rawBody = Buffer.from('{"object":"whatsapp_business_account"}');
    const wrong = crypto.createHmac("sha256", "wrong-secret").update(rawBody).digest("hex");
    const req = { ...fakeReq({ headers: { "x-hub-signature-256": `sha256=${wrong}` } }), rawBody };

    expect(metaProvider.verifyRequest(req)).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/signature mismatch/));
  });

  it("accepts a correctly signed Meta request", () => {
    vi.stubEnv("WHATSAPP_REQUIRE_SIGNATURES", "1");
    vi.stubEnv("META_APP_SECRET", "right-secret");
    const rawBody = Buffer.from('{"object":"whatsapp_business_account"}');
    const sig = crypto.createHmac("sha256", "right-secret").update(rawBody).digest("hex");
    const req = { ...fakeReq({ headers: { "x-hub-signature-256": `sha256=${sig}` } }), rawBody };

    expect(metaProvider.verifyRequest(req)).toBe(true);
  });

  it("logs failed delivery statuses with Meta's error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = {
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: { statuses: [{
        id: "wamid.out.1",
        status: "failed",
        recipient_id: "256700123456",
        errors: [{ code: 131047, title: "Re-engagement message", error_data: { details: "24h window" } }],
      }] } }] }],
    };

    expect(await metaProvider.parseInbound({ body })).toBeNull();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("131047 Re-engagement message (24h window)"));
    expect(error.mock.calls[0][0]).not.toContain("256700123456");
  });
});
