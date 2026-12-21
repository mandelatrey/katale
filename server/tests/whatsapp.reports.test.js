// A price report from a registered sender bypasses the AI and goes through the router.
import { describe, it, expect, vi } from "vitest";
import express from "express";
import request from "supertest";
import User from "../models/User.js";
import Input from "../models/Input.js";
import IntelRecord from "../models/IntelRecord.js";
import { seedPlaces } from "./helpers/intel.js";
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
const runAgentMock = vi.fn(async () => ({ reply: "AI reply" }));
vi.mock("../ai/index.js", () => ({ runAgent: runAgentMock }));
const { default: whatsappRoutes } = await import("../whatsapp/index.js");

let seq = 0;
async function deliver(from, text) {
  waitUntilMock.mockClear();
  const app = express();
  app.use(express.json());
  app.use("/api/whatsapp", whatsappRoutes);
  await request(app)
    .post("/api/whatsapp/webhook")
    .send({ message: { messageId: `wamid.rep.${Date.now()}.${seq++}`, fromPhoneE164: from, text } });
  await waitUntilMock.mock.calls[0][0];
  return sendOutbound.mock.calls.at(-1)[0].text;
}

describe("WhatsApp price reports", () => {
  it("coordinator report skips the AI; other report-shaped messages reach it", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    process.env.OPENROUTER_API_KEY = "test";
    await seedPlaces({ luwero: "0.8,32.5" });
    await Input.create({ key: "dap", label: "DAP", category: "fertilizer" });
    await User.create({ name: "Co", phoneE164: "+256770000001", role: "coordinator" });
    await User.create({ name: "Fa", phoneE164: "+256770000002", role: "farmer" });

    expect(await deliver("+256770000001", "DAP 50kg 165000 Luwero")).toBe(
      'Thanks. Recorded DAP 50 kg at 165,000 in Luwero. It shows as "reported" until confirmed.',
    );
    expect(await IntelRecord.countDocuments()).toBe(1);
    expect(runAgentMock).not.toHaveBeenCalled();

    // Farmer, or an item that doesn't resolve: ordinary message, goes to the AI.
    expect(await deliver("+256770000002", "DAP 50kg 165000 Luwero")).toBe("AI reply");
    expect(runAgentMock).toHaveBeenCalledTimes(1);
    expect(await deliver("+256770000001", "sold 50kg 20000 in Kampala")).toBe("AI reply");
    expect(runAgentMock).toHaveBeenCalledTimes(2);
    expect(await IntelRecord.countDocuments()).toBe(1);
  });
});
