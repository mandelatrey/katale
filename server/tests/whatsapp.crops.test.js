// Crops on WhatsApp: sign-up question, ask-once, bare-list capture, WEEKLY/LESS.
import { describe, it, expect, beforeEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import User from "../models/User.js";
import Commodity from "../models/Commodity.js";
import { parseCrops, isBareCropList } from "../intel/crops.js";
import { hasMongo } from "./setup.js";

const waitUntilMock = vi.fn();
vi.mock("@vercel/functions", () => ({ waitUntil: waitUntilMock }));

const sendOutbound = vi.fn(async () => ({ id: "wamid.out.test" }));
vi.mock("../whatsapp/providers/meta.js", () => ({
  metaProvider: {
    name: "meta",
    verifyRequest: () => true,
    parseInbound: async (req) => req.body.message ?? null,
    sendOutbound,
  },
}));

const runAgentMock = vi.fn();
vi.mock("../ai/index.js", () => ({ runAgent: runAgentMock }));

const { default: whatsappRoutes } = await import("../whatsapp/index.js");

let seq = 0;
async function deliver(from, text) {
  waitUntilMock.mockClear();
  const app = express();
  app.use(express.json());
  app.use("/api/whatsapp", whatsappRoutes);
  const res = await request(app)
    .post("/api/whatsapp/webhook")
    .send({ message: { messageId: `wamid.crops.${Date.now()}.${seq++}`, fromPhoneE164: from, text } });
  expect(res.status).toBe(200);
  await waitUntilMock.mock.calls[0][0];
  return sendOutbound.mock.calls.at(-1)?.[0];
}

const COMMODITIES = [
  { key: "maize", label: "Maize" },
  { key: "beans", label: "Beans" },
];

describe("parseCrops", () => {
  it("splits on commas, 'and', ';' and '&', and returns unique keys", () => {
    expect(parseCrops("maize and beans", COMMODITIES)).toEqual(["maize", "beans"]);
    expect(parseCrops("Maize, BEANS; maize & beans", COMMODITIES)).toEqual(["maize", "beans"]);
    expect(parseCrops("cassava", COMMODITIES)).toEqual([]);
  });

  it("finds crops in a sentence but only treats bare lists as lists", () => {
    expect(parseCrops("I grow maize", COMMODITIES)).toEqual([]);
    expect(isBareCropList("I grow maize", COMMODITIES)).toBe(false);
    expect(isBareCropList("maize, beans", COMMODITIES)).toBe(true);
    expect(isBareCropList("maize, cassava", COMMODITIES)).toBe(false);
    expect(isBareCropList("", COMMODITIES)).toBe(false);
  });
});

describe("crops over WhatsApp", () => {
  beforeEach(async () => {
    sendOutbound.mockClear();
    runAgentMock.mockReset();
    runAgentMock.mockResolvedValue({ reply: "AI answer", nextSession: { state: "ai", data: {}, history: [] } });
    process.env.OPENROUTER_API_KEY = "test-key";
    delete process.env.WHATSAPP_AI_MIDDLEWARE;
    delete process.env.WHATSAPP_SELF_SIGNUP;
    delete process.env.WHATSAPP_AI_DAILY_LIMIT;
    if (!hasMongo()) return;
    for (const c of COMMODITIES) await Commodity.updateOne({ key: c.key }, { $set: c }, { upsert: true });
  });

  async function signUp(phone, cropsAnswer, extra = []) {
    await deliver(phone, "hi");
    await deliver(phone, "Grace Atim");
    await deliver(phone, "Masaka");
    await deliver(phone, "yes");
    for (const a of [cropsAnswer, ...extra]) await deliver(phone, a);
    return User.findOne({ phoneE164: phone });
  }

  it("sign-up saves 'maize and beans' as crops", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const user = await signUp("+256700000201", "maize and beans");
    expect(user.crops).toEqual(["maize", "beans"]);
  });

  it("sign-up records optedInAt at the YES, not at the crops answer", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const { handleSignup, SIGNUP_STATES } = await import("../whatsapp/signup.js");
    const phone = "+256700000209";
    const before = Date.now();
    const atYes = await handleSignup({
      message: { fromPhoneE164: phone, text: "yes" },
      session: { state: SIGNUP_STATES.consent, data: { name: "Grace Atim", district: "Masaka" } },
    });
    const stamped = new Date(atYes.nextSession.data.optedInAt).getTime();
    expect(stamped).toBeGreaterThanOrEqual(before);
    expect(stamped).toBeLessThanOrEqual(Date.now());

    // The crops answer comes 20 minutes later; consent keeps the YES time.
    const yesAt = new Date(Date.now() - 20 * 60 * 1000);
    const done = await handleSignup({
      message: { fromPhoneE164: phone, text: "maize" },
      session: { state: SIGNUP_STATES.crops, data: { ...atYes.nextSession.data, optedInAt: yesAt.toISOString() } },
    });
    expect(done.user.messagingConsent.optedInAt.getTime()).toBe(yesAt.getTime());
  });

  it("sign-up SKIP leaves crops empty", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const user = await signUp("+256700000202", "Skip");
    expect(user.crops).toEqual([]);
  });

  it("sign-up asks again once, then creates with no crops", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const phone = "+256700000203";
    await deliver(phone, "hi");
    await deliver(phone, "Grace Atim");
    await deliver(phone, "Masaka");
    await deliver(phone, "yes");
    const again = await deliver(phone, "whatever");
    expect(again.text).toBe("Please list crops like *maize, beans*, or reply *SKIP*.");
    expect(await User.findOne({ phoneE164: phone })).toBeNull();
    const done = await deliver(phone, "still no idea");
    expect(done.text).toMatch(/^You're set up/);
    expect((await User.findOne({ phoneE164: phone })).crops).toEqual([]);
  });

  it("asks a farmer without crops what they grow, once", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const phone = "+256700000204";
    await User.create({ name: "Amina", phoneE164: phone, role: "farmer" });
    const first = await deliver(phone, "price of maize");
    expect(first.text).toBe(
      "AI answer\n\nTell me what you grow (e.g. *maize, beans*) and I'll send price alerts for it.",
    );
    expect((await User.findOne({ phoneE164: phone })).cropsAskedAt).toBeInstanceOf(Date);
    const second = await deliver(phone, "price of maize");
    expect(second.text).toBe("AI answer");
  });

  it("does not ask non-price questions, farmers with crops, or non-farmers", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create({ name: "A", phoneE164: "+256700000205", role: "farmer" });
    await User.create({ name: "B", phoneE164: "+256700000206", role: "farmer", crops: ["maize"] });
    await User.create({ name: "C", phoneE164: "+256700000207", role: "coordinator" });
    expect((await deliver("+256700000205", "tell me a story")).text).toBe("AI answer");
    expect((await deliver("+256700000206", "price of maize")).text).toBe("AI answer");
    expect((await deliver("+256700000207", "price of maize")).text).toBe("AI answer");
  });

  it("saves a bare crop list after the question and skips the AI", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const phone = "+256700000208";
    await User.create({ name: "Amina", phoneE164: phone, role: "farmer" });
    await deliver(phone, "price of maize");
    runAgentMock.mockClear();
    const saved = await deliver(phone, "Maize, beans");
    expect(saved.text).toBe("Saved: Maize, Beans. You'll get price alerts for these.");
    expect(runAgentMock).not.toHaveBeenCalled();
    expect((await User.findOne({ phoneE164: phone })).crops).toEqual(["maize", "beans"]);
  });

  it("does not capture a sentence as a crop list", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const phone = "+256700000209";
    await User.create({ name: "Amina", phoneE164: phone, role: "farmer", cropsAskedAt: new Date() });
    expect((await deliver(phone, "I grow maize")).text).toBe("AI answer");
    expect((await User.findOne({ phoneE164: phone })).crops).toEqual([]);
  });

  it("WEEKLY turns the summary on and LESS turns it off, without the AI", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const phone = "+256700000210";
    await User.create({ name: "Amina", phoneE164: phone, role: "farmer", crops: ["maize"] });
    const on = await deliver(phone, "WEEKLY");
    expect(on.text).toBe("Done. You'll get a weekly summary for your crops every Monday.\nReply *LESS* to stop it.");
    expect((await User.findOne({ phoneE164: phone })).intelPrefs.weekly).toBe(true);
    const off = await deliver(phone, "less");
    expect(off.text).toBe(
      "Done. You'll now only get weather warnings: no price alerts or weekly summary.\n" +
        "Reply *STOP* to pause everything, *HELP* for the rest.",
    );
    const after = await User.findOne({ phoneE164: phone });
    expect(after.intelPrefs.weekly).toBe(false);
    expect(after.intelPrefs.priceAlerts).toBe(false);
    expect(runAgentMock).not.toHaveBeenCalled();
  });
});
