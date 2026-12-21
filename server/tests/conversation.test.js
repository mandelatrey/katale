import { describe, it, expect, vi } from "vitest";
import mongoose from "mongoose";
import WhatsappMessage from "../models/WhatsappMessage.js";
import { recordTurn, recentHistory, lastReply, deleteConversation } from "../whatsapp/conversation.js";
import { hasMongo } from "./setup.js";

const P = "+256700000501";
const Q = "+256700000502";
const uid = new mongoose.Types.ObjectId();

async function turns(phone, n) {
  for (let i = 0; i < n; i++) {
    await recordTurn({ phoneE164: phone, userId: uid, userText: `q${i}`, replyText: `a${i}`, handledBy: "router" });
  }
}

describe("WhatsApp conversation log", () => {
  it("records a turn and returns it oldest first", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await recordTurn({ phoneE164: P, userId: uid, userText: "price of maize", replyText: "Maize: UGX 1,100/kg", handledBy: "router" });
    expect(await recentHistory({ phoneE164: P, userId: uid }, 6)).toEqual([
      { role: "user", text: "price of maize" },
      { role: "assistant", text: "Maize: UGX 1,100/kg" },
    ]);
  });

  it("keeps only the last N turns", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await turns(P, 4);
    expect((await recentHistory({ phoneE164: P, userId: uid }, 2)).map((m) => m.text)).toEqual(["q2", "a2", "q3", "a3"]);
  });

  it("keeps turn order when turns are written in the same millisecond", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    try {
      await turns(P, 4);
    } finally {
      now.mockRestore();
    }
    expect((await recentHistory({ phoneE164: P, userId: uid }, 2)).map((m) => m.text)).toEqual(["q2", "a2", "q3", "a3"]);
    expect(await lastReply({ phoneE164: P, userId: uid })).toBe("a3");
  });

  it("keeps phone numbers apart", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await turns(P, 1);
    await turns(Q, 1);
    expect(await recentHistory({ phoneE164: Q, userId: uid }, 6)).toHaveLength(2);
  });

  it("keeps users apart on the same phone number", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const other = new mongoose.Types.ObjectId();
    await turns(P, 1); // recorded for uid
    expect(await recentHistory({ phoneE164: P, userId: other }, 6)).toEqual([]);
    expect(await lastReply({ phoneE164: P, userId: other })).toBeNull();
    expect(await recentHistory({ phoneE164: P, userId: uid }, 6)).toHaveLength(2);
  });

  it("returns the newest assistant reply, or null", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    expect(await lastReply({ phoneE164: P, userId: uid })).toBeNull();
    await turns(P, 2);
    expect(await lastReply({ phoneE164: P, userId: uid })).toBe("a1");
  });

  it("deletes one number's conversation", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await turns(P, 1);
    await turns(Q, 1);
    expect(await deleteConversation(P)).toBe(2);
    expect(await recentHistory({ phoneE164: P, userId: uid }, 6)).toEqual([]);
    expect(await recentHistory({ phoneE164: Q, userId: uid }, 6)).toHaveLength(2);
  });

  it("records who answered", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await recordTurn({ phoneE164: P, userId: uid, userText: "hi", replyText: "hello", handledBy: "agent" });
    const docs = await WhatsappMessage.find({ phoneE164: P }).sort({ createdAt: 1, _id: 1 }).lean();
    expect(docs.map((d) => [d.role, d.handledBy, d.userId.toString()])).toEqual([
      ["user", "agent", uid.toString()],
      ["assistant", "agent", uid.toString()],
    ]);
  });

  it("expires messages after 14 days", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await WhatsappMessage.syncIndexes();
    const ttl = (await WhatsappMessage.collection.indexes()).find(
      (i) => i.key.createdAt === 1 && Object.keys(i.key).length === 1,
    );
    expect(ttl.expireAfterSeconds).toBe(1209600);
  });
});

describe("deleting a user", () => {
  it("also deletes their WhatsApp conversation", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const { default: express } = await import("express");
    const { default: request } = await import("supertest");
    const { default: User } = await import("../models/User.js");
    const { default: userRoutes } = await import("../routes/users.js");
    const { signToken } = await import("../lib/jwt.js");
    const app = express();
    app.use(express.json());
    app.use("/api/users", userRoutes);

    const admin = await User.create({ name: "Ada Admin", phoneE164: "+256700000503", role: "admin" });
    const farmer = await User.create({ name: "Amina Farmer", phoneE164: P, role: "farmer" });
    await turns(P, 1);
    await turns(Q, 1);

    const res = await request(app)
      .delete(`/api/users/${farmer._id}`)
      .set({ Authorization: `Bearer ${signToken({ userId: String(admin._id), role: "admin" })}` });

    expect(res.status).toBe(200);
    expect(await recentHistory({ phoneE164: P, userId: uid }, 6)).toEqual([]);
    expect(await recentHistory({ phoneE164: Q, userId: uid }, 6)).toHaveLength(2);
  });
});
