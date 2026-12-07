// Route-level tests for POST /api/whatsapp/webhook.
//
// The webhook acks the provider immediately and builds the reply after; on
// Vercel that background work only survives if it goes through waitUntil.
// Only phone numbers that belong to a User may use the bot; registered
// senders are answered by the AI agent, with the keyword router as fallback.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import User from "../models/User.js";
import { describeDbError } from "../lib/db.js";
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

const runAgentMock = vi.fn();
vi.mock("../ai/index.js", () => ({ runAgent: runAgentMock }));

const { default: whatsappRoutes, NOT_REGISTERED_REPLY } = await import("../whatsapp/index.js");

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/whatsapp", whatsappRoutes);
  return app;
}

let seq = 0;
/** POST a message and wait for the background reply work to finish. */
async function deliver(from, text) {
  waitUntilMock.mockClear();
  const res = await request(makeApp())
    .post("/api/whatsapp/webhook")
    .send({ message: { messageId: `wamid.test.${Date.now()}.${seq++}`, fromPhoneE164: from, text } });
  expect(res.status).toBe(200);
  expect(waitUntilMock).toHaveBeenCalledTimes(1);
  await waitUntilMock.mock.calls[0][0];
  return sendOutbound.mock.calls.at(-1)?.[0];
}

describe("POST /api/whatsapp/webhook", () => {
  beforeEach(() => {
    sendOutbound.mockClear();
    runAgentMock.mockReset();
    process.env.OPENROUTER_API_KEY = "test-key";
    delete process.env.WHATSAPP_AI_MIDDLEWARE;
  });

  it("acks first and hands the reply work to waitUntil", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const sent = await deliver("+256700000001", "hi");
    expect(sendOutbound).toHaveBeenCalledTimes(1);
    expect(sent.to).toBe("+256700000001");
  });

  it("does not schedule work for payloads with no message", async () => {
    waitUntilMock.mockClear();
    const res = await request(makeApp()).post("/api/whatsapp/webhook").send({});
    expect(res.status).toBe(200);
    expect(waitUntilMock).not.toHaveBeenCalled();
  });

  it("turns away numbers that are not app users, without calling the AI", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const sent = await deliver("+256700000099", "price of rice");
    expect(sent.text).toBe(NOT_REGISTERED_REPLY);
    expect(runAgentMock).not.toHaveBeenCalled();
  });

  it("answers registered users with the AI agent", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const farmer = await User.create({ name: "Amina Farmer", phoneE164: "+256700000010", role: "farmer" });
    runAgentMock.mockResolvedValue({ reply: "Rice is UGX 4,500/kg.", nextSession: { state: "ai", data: {}, history: [] } });

    const sent = await deliver("+256700000010", "price of rice");

    expect(sent.text).toBe("Rice is UGX 4,500/kg.");
    const agentCtx = runAgentMock.mock.calls[0][0];
    expect(agentCtx.user._id.toString()).toBe(farmer._id.toString());
    expect(agentCtx.actor).toMatchObject({ userId: farmer._id.toString(), role: "farmer" });
  });

  it("falls back to the keyword router if the agent fails", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create({ name: "Amina Farmer", phoneE164: "+256700000011", role: "farmer" });
    runAgentMock.mockRejectedValue(new Error("OpenRouter HTTP 500"));

    const sent = await deliver("+256700000011", "price of maize");

    expect(runAgentMock).toHaveBeenCalledTimes(1);
    expect(sent.text).toMatch(/No recent prices found for maize/); // the router's answer
  });

  it("doesn't blame the sender when the agent fails on a free-form question", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create({ name: "Amina Farmer", phoneE164: "+256700000013", role: "farmer" });
    runAgentMock.mockRejectedValue(new Error("OpenRouter HTTP 500"));

    const sent = await deliver("+256700000013", "List the 4 most recent payments");

    expect(sent.text).toMatch(/can't answer questions like that right now/);
    expect(sent.text).not.toMatch(/didn't catch that/);
  });

  it("reports on /health why the AI is off, without secrets", async () => {
    delete process.env.OPENROUTER_API_KEY;
    const res = await request(makeApp()).get("/api/whatsapp/health");
    expect(res.body.ai).toEqual({ enabled: false, reason: "OPENROUTER_API_KEY is not set on this deployment" });

    process.env.OPENROUTER_API_KEY = "secret-value";
    const on = await request(makeApp()).get("/api/whatsapp/health");
    expect(on.body.ai.enabled).toBe(true);
    expect(JSON.stringify(on.body)).not.toContain("secret-value");
  });

  describe("WHATSAPP_DRY_RUN", () => {
    const post = (headers = {}) =>
      request(makeApp())
        .post("/api/whatsapp/webhook")
        .set(headers)
        .send({ message: { messageId: `wamid.dry.${Date.now()}.${seq++}`, fromPhoneE164: "+256700000099", text: "hi" } });

    beforeEach(() => {
      process.env.WHATSAPP_DRY_RUN = "1";
    });
    afterEach(() => {
      delete process.env.WHATSAPP_DRY_RUN;
      vi.unstubAllEnvs();
    });

    it("returns the reply in the response instead of sending it", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      waitUntilMock.mockClear();
      const res = await post();
      expect(res.body).toEqual({ dryRun: true, reply: NOT_REGISTERED_REPLY });
      expect(sendOutbound).not.toHaveBeenCalled();
      expect(waitUntilMock).not.toHaveBeenCalled();
    });

    it("is ignored for requests that came through a tunnel", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      waitUntilMock.mockClear();
      const res = await post({ "x-forwarded-for": "203.0.113.7" });
      expect(res.body).not.toHaveProperty("reply");
      expect(waitUntilMock).toHaveBeenCalledTimes(1);
    });

    it("is ignored in production", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      vi.stubEnv("NODE_ENV", "production");
      waitUntilMock.mockClear();
      const res = await post();
      expect(res.body).not.toHaveProperty("reply");
      expect(waitUntilMock).toHaveBeenCalledTimes(1);
    });
  });

  it("reconnects to the database when the connection dropped while idle", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create({ name: "Amina Farmer", phoneE164: "+256700000014", role: "farmer" });
    runAgentMock.mockResolvedValue({ reply: "Hello again.", nextSession: { state: "ai", data: {}, history: [] } });
    const { host, port, name } = mongoose.connection;
    const previousUri = process.env.MONGODB_URI;
    process.env.MONGODB_URI = `mongodb://${host}:${port}/${name}`;
    try {
      // What a frozen Vercel function wakes up to: no live connection.
      await mongoose.disconnect();
      const started = Date.now();
      const sent = await deliver("+256700000014", "Anything new today?");
      // Before the fix: User.findOne waited 10 s on mongoose's buffer, threw,
      // and the sender got "Sorry, something went wrong on our end".
      expect(sent.text).toBe("Hello again.");
      expect(Date.now() - started).toBeLessThan(5000);
      expect(mongoose.connection.readyState).toBe(1);
    } finally {
      if (previousUri === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = previousUri;
    }
  });

  it("reports on /health whether the database is reachable", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const res = await request(makeApp()).get("/api/whatsapp/health");
    expect(res.body.db).toEqual({ state: "connected" });
  });

  it("explains database failures without leaking credentials", () => {
    // A fake credential, assembled at runtime so secret scanners don't flag it.
    const fakePassword = ["not", "a", "real", "password"].join("-");
    const uri = `mongodb+srv://tester:${fakePassword}@db.example.invalid`;
    const out = describeDbError(new Error(`bad auth : Authentication failed. ${uri}`));
    expect(out).toMatch(/rejected the user or password/);
    expect(out).not.toContain(fakePassword);
    expect(describeDbError(new Error("querySrv ENOTFOUND _mongodb._tcp.cluster0.x.mongodb.net"))).toMatch(/could not be resolved/);
    expect(describeDbError(new Error("Server selection timed out after 15000 ms"))).toMatch(/Network Access/);
  });

  it("answers menu keywords and greetings with the fixed menu, without the AI", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create({ name: "Amina Farmer", phoneE164: "+256700000015", role: "farmer" });

    const hi = await deliver("+256700000015", "Hey!");
    expect(hi.text).toMatch(/^Hi Amina, I'm the Agribridge assistant/);
    expect(hi.text).toMatch(/Where are beans cheapest/);

    const stock = await deliver("+256700000015", "STOCK");
    expect(stock.text).toBe("We're not buying anything right now. Reply *PRICE* for today's market prices.");
    expect(runAgentMock).not.toHaveBeenCalled();
  });

  it("handles STOP with the router, never the agent", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const user = await User.create({ name: "Amina Farmer", phoneE164: "+256700000012", role: "farmer" });

    await deliver("+256700000012", "STOP");

    expect(runAgentMock).not.toHaveBeenCalled();
    expect((await User.findById(user._id)).active).toBe(false);
  });
});
