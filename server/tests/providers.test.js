import { describe, it, expect } from "vitest";
import { providerFromRequest } from "../whatsapp/providers/index.js";
import { twilioProvider } from "../whatsapp/providers/twilio.js";
import { metaProvider } from "../whatsapp/providers/meta.js";
import crypto from "node:crypto";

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
