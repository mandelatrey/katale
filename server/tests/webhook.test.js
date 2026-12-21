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
import Commodity from "../models/Commodity.js";
import FarmerNetwork from "../models/FarmerNetwork.js";
import { describeDbError } from "../lib/db.js";
import WhatsappMessage from "../models/WhatsappMessage.js";
import WhatsappUsage from "../models/WhatsappUsage.js";
import Commodity from "../models/Commodity.js";
import { getSessionStore } from "../whatsapp/sessions.js";
import { offTopic } from "../whatsapp/templates.js";
import { hasMongo } from "./setup.js";

const waitUntilMock = vi.fn();
vi.mock("@vercel/functions", () => ({ waitUntil: waitUntilMock }));

const sendOutbound = vi.fn(async () => ({ id: "wamid.out.test" }));
const downloadMediaMock = vi.fn();
vi.mock("../whatsapp/providers/meta.js", () => ({
  metaProvider: {
    name: "meta",
    verifyRequest: () => true,
    parseInbound: async (req) => req.body.message ?? null,
    sendOutbound,
    downloadMedia: downloadMediaMock,
  },
}));

const transcribeMock = vi.fn();
vi.mock("../whatsapp/transcribe.js", async (importOriginal) => ({
  ...(await importOriginal()),
  transcribeAudio: transcribeMock,
}));

const runAgentMock = vi.fn();
vi.mock("../ai/index.js", () => ({ runAgent: runAgentMock }));

const decideMock = vi.fn();
vi.mock("../whatsapp/intents/decide.js", () => ({
  decideMessage: decideMock,
  decisionEnabled: () => true,
  decisionModel: () => "nvidia/nemotron-3.5-decision-8b",
}));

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
    // No verdict unless a test gives one: today's behaviour (straight to the agent).
    decideMock.mockReset();
    decideMock.mockResolvedValue(null);
    process.env.OPENROUTER_API_KEY = "test-key";
    delete process.env.WHATSAPP_AI_MIDDLEWARE;
    delete process.env.WHATSAPP_SELF_SIGNUP;
    delete process.env.WHATSAPP_AI_DAILY_LIMIT;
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

  it("turns away unknown numbers when self sign-up is off, without calling the AI", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    process.env.WHATSAPP_SELF_SIGNUP = "0";
    const sent = await deliver("+256700000099", "price of rice");
    expect(sent.text).toBe(NOT_REGISTERED_REPLY);
    expect(runAgentMock).not.toHaveBeenCalled();
  });

  describe("self sign-up", () => {
    it("signs up an unknown number as a farmer over four questions, without the AI", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const phone = "+256700000090";
      await Commodity.updateOne({ key: "maize" }, { $set: { label: "Maize" } }, { upsert: true });

      const welcome = await deliver(phone, "price of rice");
      expect(welcome.text).toMatch(/Welcome to \*Agribridge\*/);
      expect(welcome.text).toMatch(/what's your name/);
      expect(await User.findOne({ phoneE164: phone })).toBeNull();

      const district = await deliver(phone, "my name is sarah nakato");
      expect(district.text).toMatch(/Thanks, \*Sarah\*. Which district/);

      const consent = await deliver(phone, "Masaka");
      expect(consent.text).toMatch(/Reply \*YES\* or \*NO\*/);

      const crops = await deliver(phone, "Yes");
      expect(crops.text).toMatch(/What do you grow\?/);
      expect(await User.findOne({ phoneE164: phone })).toBeNull();

      const done = await deliver(phone, "Maize");
      expect(done.text).toMatch(/^You're set up, \*Sarah\*\./);
      expect(done.text).toMatch(/We'll send you price updates/);

      const user = await User.findOne({ phoneE164: phone });
      expect(user).toMatchObject({
        name: "Sarah Nakato",
        role: "farmer",
        location: "Masaka",
        phoneVerified: true,
        signupChannel: "whatsapp",
        crops: ["maize"],
        active: true,
        blocked: false,
      });
      expect(user.messagingConsent.optedIn).toBe(true);
      expect(user.messagingConsent.copy).toMatch(/price updates and market alerts/);
      expect(runAgentMock).not.toHaveBeenCalled();

      // From now on they are a registered user.
      runAgentMock.mockResolvedValue({ reply: "Rice is UGX 4,500/kg.", nextSession: { state: "ai", data: {}, history: [] } });
      expect((await deliver(phone, "price of rice")).text).toBe("Rice is UGX 4,500/kg.");
    });

    it("re-asks when an answer isn't usable, and records NO as no consent", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const phone = "+256700000091";
      await deliver(phone, "hi");
      expect((await deliver(phone, "hello")).text).toMatch(/send just your name/);
      expect((await deliver(phone, "[image]")).text).toMatch(/send just your name/);
      await deliver(phone, "Okello John");
      expect((await deliver(phone, "help")).text).toMatch(/type the name of your district/);
      await deliver(phone, "Gulu district");
      expect((await deliver(phone, "maybe")).text).toMatch(/Please reply \*YES\*/);
      expect((await deliver(phone, "no")).text).toMatch(/What do you grow\?/);
      const done = await deliver(phone, "skip");
      expect(done.text).toMatch(/We won't send you updates/);

      const user = await User.findOne({ phoneE164: phone });
      expect(user.name).toBe("Okello John");
      expect(user.location).toBe("Gulu");
      expect(user.messagingConsent.optedIn).toBe(false);
    });

    it("stops part-way on STOP and creates no account", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const phone = "+256700000092";
      await deliver(phone, "hi");
      await deliver(phone, "Amina");
      const stopped = await deliver(phone, "STOP");
      expect(stopped.text).toMatch(/we won't message you/);
      expect(await User.findOne({ phoneE164: phone })).toBeNull();
      // A later message starts again from the welcome.
      expect((await deliver(phone, "hi")).text).toMatch(/Welcome to \*Agribridge\*/);
    });

    it("names the farmer networks that already list the number", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const phone = "+256700000093";
      await FarmerNetwork.create({
        name: "Kyotera Coffee Growers",
        location: "Kyotera",
        contact: { name: "Chair", phoneE164: "+256700000094" },
        members: [{ name: "Grace", phoneE164: phone }],
      });
      await deliver(phone, "hi");
      await deliver(phone, "Grace Atim");
      await deliver(phone, "Kyotera");
      await deliver(phone, "yes");
      const done = await deliver(phone, "skip");
      expect(done.text).toMatch(/You're listed with \*Kyotera Coffee Growers\*\./);
    });
  });

  it("ignores blocked users completely", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create({ name: "Spammer", phoneE164: "+256700000095", role: "farmer", blocked: true });
    sendOutbound.mockClear();
    await deliver("+256700000095", "price of rice");
    expect(sendOutbound).not.toHaveBeenCalled();
    expect(runAgentMock).not.toHaveBeenCalled();
  });

  describe("daily AI limit", () => {
    beforeEach(() => {
      process.env.WHATSAPP_AI_DAILY_LIMIT = "2";
      runAgentMock.mockResolvedValue({ reply: "AI answer", nextSession: { state: "ai", data: {}, history: [] } });
    });

    it("stops AI answers after the limit but keeps keyword commands working", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000096", role: "farmer" });

      expect((await deliver("+256700000096", "where is maize cheapest?")).text).toBe("AI answer");
      expect((await deliver("+256700000096", "and beans?")).text).toBe("AI answer");
      const limited = await deliver("+256700000096", "what about rice?");
      expect(limited.text).toMatch(/You've asked 2 questions today/);
      expect(runAgentMock).toHaveBeenCalledTimes(2);

      // Keyword commands still answer.
      expect((await deliver("+256700000096", "STOCK")).text).toMatch(/not buying anything/);
      expect((await deliver("+256700000096", "price of maize")).text).toMatch(/No recent prices found for maize/);
      expect(runAgentMock).toHaveBeenCalledTimes(2);
    });

    it("applies to staff, but not to admins", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Sam Staff", phoneE164: "+256700000097", role: "staff" });
      await User.create({ name: "Ada Admin", phoneE164: "+256700000098", role: "admin" });
      for (let i = 0; i < 3; i++) await deliver("+256700000097", `question ${i}`);
      expect(runAgentMock).toHaveBeenCalledTimes(2);

      runAgentMock.mockClear();
      for (let i = 0; i < 4; i++) {
        expect((await deliver("+256700000098", `question ${i}`)).text).toBe("AI answer");
      }
      expect(runAgentMock).toHaveBeenCalledTimes(4);
    });
  });

  it("answers registered users with the AI agent", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const farmer = await User.create({ name: "Amina Farmer", phoneE164: "+256700000010", role: "farmer", crops: ["rice"] });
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

  it("reports the default agent model on /health", async () => {
    delete process.env.OPENROUTER_MODEL;
    const res = await request(makeApp()).get("/api/whatsapp/health");
    expect(res.body.ai.model).toBe("deepseek/deepseek-v4.1-flash");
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
      expect(res.body).toEqual({ dryRun: true, reply: expect.stringMatching(/^Welcome to \*Agribridge\*/) });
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

  describe("decision model first", () => {
    const verdict = (intent, extra = {}) => ({ intent, confidence: 0.99, onTopic: 1, needsAgent: 0.02, source: "decision", ...extra });
    const SIMPLE_PRICE = verdict("price_check");
    const AGENT = { reply: "AI answer", nextSession: { state: "ai", data: {} } };

    // The simple price path only takes crops the app knows.
    beforeEach(async () => {
      if (hasMongo()) await Commodity.create({ key: "maize", label: "Maize" });
    });

    it.each([
      "maize prices are too low these days",
      "how much are you paying for my coffee?",
      "I want to know the price for beans because I want to sell",
    ])("sends %j to the agent: the parser's crop isn't a known commodity", async (text, ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000220", role: "farmer", crops: ["maize"] });
      decideMock.mockResolvedValue(SIMPLE_PRICE);
      runAgentMock.mockResolvedValue(AGENT);

      const sent = await deliver("+256700000220", text);

      expect(sent.text).toBe("AI answer");
      expect(runAgentMock).toHaveBeenCalledTimes(1);
    });

    it("matches a known commodity by its label, any case", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await Commodity.create({ key: "dry_beans", label: "Dry beans" });
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000221", role: "farmer" });
      decideMock.mockResolvedValue(SIMPLE_PRICE);

      const sent = await deliver("+256700000221", "price of Dry Beans");

      expect(runAgentMock).not.toHaveBeenCalled();
      expect(sent.text).toMatch(/No recent prices found for dry_beans/);
    });

    it("logs a voice note or other media without asking the decision model", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000222", role: "farmer" });
      runAgentMock.mockResolvedValue(AGENT);

      await deliver("+256700000222", "");

      expect(decideMock).not.toHaveBeenCalled();
      const docs = await WhatsappMessage.find({ phoneE164: "+256700000222" }).sort({ createdAt: 1, _id: 1 }).lean();
      expect(docs.map((d) => [d.role, d.text])).toEqual([
        ["user", "(media message)"],
        ["assistant", "AI answer"],
      ]);
    });

    it("doesn't show a number's earlier owner's conversation to a new owner", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const old = await User.create({ name: "Old Owner", phoneE164: "+256700000223", role: "farmer" });
      runAgentMock.mockResolvedValue(AGENT);
      await deliver("+256700000223", "my pending payments please");
      // The team moves the old owner to a new number; the number is reissued.
      await User.findByIdAndUpdate(old._id, { phoneE164: "+256700000224" });
      await User.create({ name: "New Owner", phoneE164: "+256700000223", role: "farmer" });

      await deliver("+256700000223", "hello there, what can you do");

      expect(runAgentMock.mock.calls[1][0].history).toEqual([]);
      expect(decideMock.mock.calls[1][1]).toBeNull();
    });

    it("answers a simple request with the router, no agent, no quota", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000201", role: "farmer" });
      decideMock.mockResolvedValue(SIMPLE_PRICE);

      const sent = await deliver("+256700000201", "price of maize");

      expect(sent.text).toMatch(/No recent prices found for maize/);
      expect(runAgentMock).not.toHaveBeenCalled();
      expect(await WhatsappUsage.countDocuments()).toBe(0);
    });

    it("answers off-topic messages with the fixed reply", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000202", role: "farmer" });
      decideMock.mockResolvedValue(verdict("unknown", { onTopic: 0.01 }));

      const sent = await deliver("+256700000202", "tell me a joke");

      expect(sent.text).toBe(offTopic());
      expect(runAgentMock).not.toHaveBeenCalled();
      expect(await WhatsappUsage.countDocuments()).toBe(0);
    });

    it("sends agent-bound messages with the verdict and the logged history", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000203", role: "farmer" });
      decideMock.mockResolvedValueOnce(SIMPLE_PRICE);
      const first = await deliver("+256700000203", "price of maize");

      const followUp = verdict("price_check", { needsAgent: 0.1 });
      decideMock.mockResolvedValueOnce(followUp);
      runAgentMock.mockResolvedValue(AGENT);
      const sent = await deliver("+256700000203", "and beans?");

      expect(sent.text).toBe("AI answer");
      const agentCtx = runAgentMock.mock.calls[0][0];
      expect(agentCtx.decision).toEqual(followUp);
      expect(agentCtx.history).toEqual([
        { role: "user", text: "price of maize" },
        { role: "assistant", text: first.text },
      ]);
    });

    it("passes the last reply to the decision model", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000204", role: "farmer" });
      decideMock.mockResolvedValue(SIMPLE_PRICE);

      const first = await deliver("+256700000204", "price of maize");
      await deliver("+256700000204", "price of beans");

      expect(decideMock.mock.calls[0]).toEqual(["price of maize", null]);
      expect(decideMock.mock.calls[1]).toEqual(["price of beans", first.text]);
    });

    it("falls back to the agent when the decision model is unavailable", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000205", role: "farmer", crops: ["maize"] });
      runAgentMock.mockResolvedValue(AGENT);

      expect((await deliver("+256700000205", "price of maize")).text).toBe("AI answer");
      expect(decideMock).toHaveBeenCalledTimes(1);
      expect(runAgentMock.mock.calls[0][0].decision).toBeUndefined();
    });

    it("skips the decision model mid-flow", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000206", role: "farmer" });
      await getSessionStore().save("+256700000206", { state: "awaiting_price_commodity", data: {} });

      const sent = await deliver("+256700000206", "maize");

      expect(decideMock).not.toHaveBeenCalled();
      expect(runAgentMock).not.toHaveBeenCalled();
      expect(sent.text).toMatch(/No recent prices found for maize/);
    });

    it("never asks the decision model about menu keywords or STOP", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000207", role: "farmer" });
      await deliver("+256700000207", "HELP");
      await deliver("+256700000207", "STOP");
      expect(decideMock).not.toHaveBeenCalled();
    });

    it("logs every turn, whoever answered", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const user = await User.create({ name: "Amina Farmer", phoneE164: "+256700000208", role: "farmer" });
      decideMock.mockResolvedValueOnce(SIMPLE_PRICE);
      const first = await deliver("+256700000208", "price of maize");
      runAgentMock.mockResolvedValue(AGENT);
      await deliver("+256700000208", "where is maize cheapest this month?");

      const docs = await WhatsappMessage.find({ phoneE164: "+256700000208" }).sort({ createdAt: 1, _id: 1 }).lean();
      expect(docs.map((d) => [d.role, d.text, d.handledBy])).toEqual([
        ["user", "price of maize", "router"],
        ["assistant", first.text, "router"],
        ["user", "where is maize cheapest this month?", "agent"],
        ["assistant", "AI answer", "agent"],
      ]);
      expect(docs.every((d) => d.userId.toString() === user._id.toString())).toBe(true);
    });

    it("keeps history across a simple reply", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000209", role: "farmer" });
      runAgentMock.mockResolvedValue(AGENT);
      await deliver("+256700000209", "where is maize cheapest?");
      decideMock.mockResolvedValueOnce(SIMPLE_PRICE);
      await deliver("+256700000209", "price of maize");
      await deliver("+256700000209", "why is it so low?");

      expect(runAgentMock).toHaveBeenCalledTimes(2);
      expect(runAgentMock.mock.calls[1][0].history.map((m) => m.text)).toEqual([
        "where is maize cheapest?",
        "AI answer",
        "price of maize",
        expect.stringMatching(/No recent prices found for maize/),
      ]);
    });

    it("still replies when the log write fails", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000210", role: "farmer" });
      decideMock.mockResolvedValue(SIMPLE_PRICE);
      const insert = vi.spyOn(WhatsappMessage, "insertMany").mockRejectedValueOnce(new Error("write conflict"));
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const sent = await deliver("+256700000210", "price of maize");
        expect(sent.text).toMatch(/No recent prices found for maize/);
        expect(err.mock.calls.some((c) => /conversation log/.test(String(c[0])))).toBe(true);
      } finally {
        insert.mockRestore();
        err.mockRestore();
      }
    });

    it("answers simple requests for users over the daily limit", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      process.env.WHATSAPP_AI_DAILY_LIMIT = "1";
      await User.create({ name: "Amina Farmer", phoneE164: "+256700000211", role: "farmer" });
      runAgentMock.mockResolvedValue(AGENT);
      await deliver("+256700000211", "where is maize cheapest?");
      expect((await deliver("+256700000211", "and beans?")).text).toMatch(/You've asked 1 question/);

      decideMock.mockResolvedValueOnce(SIMPLE_PRICE);
      expect((await deliver("+256700000211", "price of maize")).text).toMatch(/No recent prices found for maize/);
      expect(runAgentMock).toHaveBeenCalledTimes(1);
    });

    it("never calls the decision model or logs during sign-up or for blocked users", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await deliver("+256700000212", "what is the price of maize");
      await User.create({ name: "Bob Blocked", phoneE164: "+256700000213", role: "farmer", blocked: true });
      await request(makeApp())
        .post("/api/whatsapp/webhook")
        .send({ message: { messageId: "wamid.blocked.1", fromPhoneE164: "+256700000213", text: "price of maize" } });
      await waitUntilMock.mock.calls.at(-1)[0];

      expect(decideMock).not.toHaveBeenCalled();
      expect(await WhatsappMessage.countDocuments()).toBe(0);
    });

    it("reports the decision model on /health", async () => {
      const res = await request(makeApp()).get("/api/whatsapp/health");
      expect(res.body.decision).toEqual({ enabled: true, model: "nvidia/nemotron-3.5-decision-8b" });
    });
  });
});

describe("POST /api/whatsapp/webhook — voice notes", () => {
  const AGENT = { reply: "Maize is UGX 1,200/kg in Kampala.", nextSession: { state: "ai", data: {}, history: [] } };

  beforeEach(() => {
    sendOutbound.mockClear();
    runAgentMock.mockReset();
    runAgentMock.mockResolvedValue(AGENT);
    decideMock.mockReset();
    decideMock.mockResolvedValue(null);
    downloadMediaMock.mockReset();
    downloadMediaMock.mockResolvedValue({ bytes: Buffer.from("OggS fake audio"), mimeType: "audio/ogg; codecs=opus" });
    transcribeMock.mockReset();
    process.env.OPENROUTER_API_KEY = "test-key";
    delete process.env.WHATSAPP_AI_MIDDLEWARE;
    delete process.env.WHATSAPP_SELF_SIGNUP;
    delete process.env.WHATSAPP_AI_DAILY_LIMIT;
    delete process.env.WHATSAPP_VOICE;
    delete process.env.WHATSAPP_VOICE_DAILY_LIMIT;
  });

  /** POST a voice note as parseInbound returns it, and wait for the reply. */
  async function deliverVoice(from, mediaId = `media.${seq}`) {
    waitUntilMock.mockClear();
    const res = await request(makeApp())
      .post("/api/whatsapp/webhook")
      .send({
        message: {
          messageId: `wamid.voice.${Date.now()}.${seq++}`,
          fromPhoneE164: from,
          text: "[audio]",
          audio: { mediaId, mimeType: "audio/ogg; codecs=opus", voice: true },
        },
      });
    expect(res.status).toBe(200);
    await waitUntilMock.mock.calls[0][0];
    return sendOutbound.mock.calls.at(-1)?.[0];
  }

  it("transcribes a voice note and answers it like typed text, showing what was heard", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create({ name: "Amina Farmer", phoneE164: "+256700000301", role: "farmer", crops: ["maize"] });
    transcribeMock.mockResolvedValue({ text: "What is the price of maize in Kampala?", cost: 0.0001 });

    const sent = await deliverVoice("+256700000301", "media.abc");

    expect(downloadMediaMock).toHaveBeenCalledWith("media.abc", expect.objectContaining({ maxBytes: expect.any(Number) }));
    expect(transcribeMock).toHaveBeenCalledWith({
      bytes: Buffer.from("OggS fake audio"),
      mimeType: "audio/ogg; codecs=opus",
    });
    expect(runAgentMock).toHaveBeenCalledTimes(1);
    expect(runAgentMock.mock.calls[0][0].message.text).toBe("What is the price of maize in Kampala");
    expect(sent.text).toBe(`🎤 _"What is the price of maize in Kampala"_\n\n${AGENT.reply}`);

    // The log keeps the words (marked as spoken), and the reply without the echo.
    const docs = await WhatsappMessage.find({ phoneE164: "+256700000301" }).sort({ createdAt: 1, _id: 1 }).lean();
    expect(docs.map((d) => d.text)).toEqual([
      "[voice note] What is the price of maize in Kampala",
      AGENT.reply,
    ]);
  });

  it("sends a spoken keyword command to the keyword router", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create({ name: "Amina Farmer", phoneE164: "+256700000302", role: "farmer" });
    transcribeMock.mockResolvedValue({ text: "Stock." });

    const sent = await deliverVoice("+256700000302");
    expect(sent.text).toMatch(/not buying anything/);
    expect(runAgentMock).not.toHaveBeenCalled();
  });

  it("asks the sender to try again when nothing was heard or transcription fails", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create({ name: "Amina Farmer", phoneE164: "+256700000303", role: "farmer" });

    transcribeMock.mockResolvedValueOnce({ text: "" });
    expect((await deliverVoice("+256700000303")).text).toMatch(/couldn't make out that voice note/);

    transcribeMock.mockRejectedValueOnce(new Error("OpenRouter transcription HTTP 502"));
    expect((await deliverVoice("+256700000303")).text).toMatch(/couldn't make out that voice note/);

    downloadMediaMock.mockRejectedValueOnce(new Error("media download HTTP 404"));
    expect((await deliverVoice("+256700000303")).text).toMatch(/couldn't make out that voice note/);

    expect(runAgentMock).not.toHaveBeenCalled();
    const logged = await WhatsappMessage.find({ phoneE164: "+256700000303", role: "user" }).lean();
    expect(logged.map((d) => d.text)).toEqual(["[voice note]", "[voice note]", "[voice note]"]);
  });

  it("refuses voice notes that are too long, without transcribing them", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create({ name: "Amina Farmer", phoneE164: "+256700000304", role: "farmer" });
    downloadMediaMock.mockRejectedValueOnce(Object.assign(new Error("too big"), { tooLarge: true }));

    expect((await deliverVoice("+256700000304")).text).toMatch(/too long for me/);
    expect(transcribeMock).not.toHaveBeenCalled();
  });

  it("stops transcribing after the daily voice limit, but not for admins", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    process.env.WHATSAPP_VOICE_DAILY_LIMIT = "2";
    await User.create({ name: "Amina Farmer", phoneE164: "+256700000305", role: "farmer" });
    await User.create({ name: "Ada Admin", phoneE164: "+256700000306", role: "admin" });
    transcribeMock.mockResolvedValue({ text: "where is maize cheapest?" });

    await deliverVoice("+256700000305");
    await deliverVoice("+256700000305");
    expect((await deliverVoice("+256700000305")).text).toMatch(/most voice notes I can listen to today/);
    expect(transcribeMock).toHaveBeenCalledTimes(2);

    // Typed questions still work.
    expect((await deliver("+256700000305", "and beans?")).text).toBe(AGENT.reply);

    for (let i = 0; i < 3; i++) await deliverVoice("+256700000306");
    expect(transcribeMock).toHaveBeenCalledTimes(5);
  });

  it("asks for text when voice is turned off", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    process.env.WHATSAPP_VOICE = "0";
    await User.create({ name: "Amina Farmer", phoneE164: "+256700000307", role: "farmer" });

    expect((await deliverVoice("+256700000307")).text).toMatch(/can't listen to voice notes right now/);
    expect(downloadMediaMock).not.toHaveBeenCalled();
    expect(transcribeMock).not.toHaveBeenCalled();
  });

  it("never transcribes for unknown numbers signing up", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const sent = await deliverVoice("+256700000308");
    expect(sent.text).toMatch(/Welcome to \*Agribridge\*/);
    expect(downloadMediaMock).not.toHaveBeenCalled();
    expect(transcribeMock).not.toHaveBeenCalled();
  });

  it("reports voice settings on /health", async () => {
    const res = await request(makeApp()).get("/api/whatsapp/health");
    expect(res.body.voice).toMatchObject({ enabled: true, model: "openai/gpt-4o-mini-transcribe", dailyLimit: 30 });
  });
});
