// Route-level test for POST /api/whatsapp/webhook. The webhook acks the
// provider immediately and builds the reply afterwards; on Vercel that
// background work only survives if it is handed to waitUntil, so this test
// pins that contract.
import { describe, it, expect, beforeEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import { hasMongo } from "./setup.js";

const waitUntilMock = vi.fn();
vi.mock("@vercel/functions", () => ({ waitUntil: waitUntilMock }));

const sendOutbound = vi.fn(async () => ({ id: "wamid.out.test" }));
vi.mock("../whatsapp/providers/index.js", () => ({
  providerFromRequest: () => ({
    name: "meta",
    verifyRequest: () => true,
    parseInbound: async (req) => req.body.message ?? null,
    sendOutbound,
  }),
}));

const whatsappRoutes = (await import("../whatsapp/index.js")).default;

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/whatsapp", whatsappRoutes);
  return app;
}

describe("POST /api/whatsapp/webhook", () => {
  beforeEach(() => {
    waitUntilMock.mockClear();
    sendOutbound.mockClear();
    process.env.WHATSAPP_AI_MIDDLEWARE = "0";
  });

  it("acks first and hands the reply work to waitUntil", async (ctx) => {
    if (!hasMongo()) return ctx.skip();

    const res = await request(makeApp())
      .post("/api/whatsapp/webhook")
      .send({
        message: {
          messageId: `wamid.test.${Date.now()}`,
          fromPhoneE164: "+256700000001",
          text: "hi",
        },
      });

    expect(res.status).toBe(200);
    expect(waitUntilMock).toHaveBeenCalledTimes(1);

    const pending = waitUntilMock.mock.calls[0][0];
    expect(typeof pending?.then).toBe("function");

    // The promise given to waitUntil is the one that sends the reply.
    await pending;
    expect(sendOutbound).toHaveBeenCalledTimes(1);
    expect(sendOutbound.mock.calls[0][0]).toMatchObject({ to: "+256700000001" });
  });

  it("does not schedule work for payloads with no message", async () => {
    const res = await request(makeApp()).post("/api/whatsapp/webhook").send({});

    expect(res.status).toBe(200);
    expect(waitUntilMock).not.toHaveBeenCalled();
  });
});
