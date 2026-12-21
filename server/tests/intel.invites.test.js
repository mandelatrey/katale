// Network member invites: sending, scoping, and the YES / STOP replies.
import { describe, it, expect, beforeEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import User from "../models/User.js";
import Commodity from "../models/Commodity.js";
import FarmerNetwork from "../models/FarmerNetwork.js";
import NetworkInvite from "../models/NetworkInvite.js";
import { signToken } from "../lib/jwt.js";
import { farmerProfile } from "../intel/profiles.js";
import { getSessionStore } from "../whatsapp/sessions.js";
import { seedPlaces } from "./helpers/intel.js";
import { hasMongo } from "./setup.js";

const waitUntilMock = vi.fn();
vi.mock("@vercel/functions", () => ({ waitUntil: waitUntilMock }));

const sendOutbound = vi.fn(async () => ({ id: "wamid.out.test" }));
const sendTemplate = vi.fn(async () => {});
vi.mock("../whatsapp/providers/meta.js", () => ({
  metaProvider: {
    name: "meta",
    verifyRequest: () => true,
    parseInbound: async (req) => req.body.message ?? null,
    sendOutbound,
    sendTemplate,
  },
}));
vi.mock("../ai/index.js", () => ({ runAgent: vi.fn() }));

const { default: whatsappRoutes } = await import("../whatsapp/index.js");
const { default: networkRoutes } = await import("../routes/farmerNetworks.js");
const { sendNetworkInvites, acceptInvite } = await import("../intel/invites.js");

const MEMBER = "+256700111001";
const NO_PHONE_NAME = "Auma Joy";

const app = express();
app.use(express.json());
app.use("/api/whatsapp", whatsappRoutes);
app.use("/api/farmer-networks", networkRoutes);

let seq = 0;
async function deliver(from, text) {
  waitUntilMock.mockClear();
  const res = await request(app)
    .post("/api/whatsapp/webhook")
    .send({ message: { messageId: `wamid.inv.${Date.now()}.${seq++}`, fromPhoneE164: from, text } });
  expect(res.status).toBe(200);
  await waitUntilMock.mock.calls[0][0];
  return sendOutbound.mock.calls.at(-1)?.[0];
}

async function makeNetwork(overrides = {}) {
  return FarmerNetwork.create({
    name: "Bukomansimbi  Maize\nGrowers",
    location: "Masaka",
    crops: [{ crop: "Maize" }],
    contact: { name: "Sarah Nakato", phoneE164: "+256772000111" },
    members: [
      { name: "Peter Okello", phoneE164: MEMBER },
      { name: NO_PHONE_NAME },
      { name: "Grace Namuli", phoneE164: "+256700111002" },
    ],
    ...overrides,
  });
}

const authFor = (u) => ({ Authorization: `Bearer ${signToken({ userId: String(u._id) })}` });

describe("network invites", () => {
  beforeEach(() => {
    sendOutbound.mockClear();
    sendTemplate.mockClear();
    delete process.env.WHATSAPP_SELF_SIGNUP;
  });

  describe("sending", () => {
    it("invites members with a phone, once, with single-line params and the rendered consent copy", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const net = await makeNetwork();
      const staff = await User.create({ name: "Staff   Jane", phoneE164: "+256701000001", role: "staff" });
      const send = vi.fn(async () => {});

      const first = await sendNetworkInvites({ networkId: String(net._id), actor: { userId: String(staff._id), role: "staff" } }, { send });
      expect(first).toEqual({ sent: 2, skipped: 1, failed: 0 });
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[0][0]).toMatchObject({
        to: MEMBER,
        name: "agribridge_network_invite",
        params: ["Staff Jane", "Bukomansimbi Maize Growers"],
      });

      const invite = await NetworkInvite.findOne({ phoneE164: MEMBER });
      expect(invite).toMatchObject({ status: "sent", invitedBy: staff._id });
      expect(invite.copy).toBe(
        "Staff Jane added you to Bukomansimbi Maize Growers on Agribridge.\n" +
          "We can send you weather and price alerts for your crops.\n" +
          "Reply YES to join, or STOP to say no.",
      );

      const second = await sendNetworkInvites({ networkId: String(net._id), actor: { userId: String(staff._id), role: "staff" } }, { send });
      expect(second).toEqual({ sent: 0, skipped: 3, failed: 0 });
      expect(send).toHaveBeenCalledTimes(2);
    });

    it("skips members who already opted in, and falls back to Agribridge for the inviter name", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const net = await makeNetwork();
      await User.create({ name: "Peter", phoneE164: MEMBER, role: "farmer", messagingConsent: { optedIn: true } });
      const send = vi.fn(async () => {});
      const res = await sendNetworkInvites({ networkId: String(net._id), actor: { userId: null, role: "admin" } }, { send });
      expect(res).toEqual({ sent: 1, skipped: 2, failed: 0 });
      expect(send.mock.calls[0][0].params[0]).toBe("Agribridge");
    });

    it("skips members whose phone belongs to a non-farmer account", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const net = await makeNetwork();
      await User.create({ name: "Coord", phoneE164: MEMBER, role: "coordinator" });
      const send = vi.fn(async () => {});
      const res = await sendNetworkInvites({ networkId: String(net._id), actor: { userId: null, role: "admin" } }, { send });
      expect(res).toEqual({ sent: 1, skipped: 2, failed: 0 });
      expect(send.mock.calls.map((c) => c[0].to)).not.toContain(MEMBER);
    });

    it("creates no invite when the send fails, counts it as failed, and allows a retry", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const net = await makeNetwork();
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const send = vi.fn(async ({ to }) => {
        if (to === MEMBER) throw Object.assign(new Error("Meta API error: 400"), { status: 400 });
      });
      const actor = { userId: null, role: "admin" };
      const res = await sendNetworkInvites({ networkId: String(net._id), actor }, { send });
      expect(res).toEqual({ sent: 1, skipped: 1, failed: 1 });
      expect(await NetworkInvite.countDocuments({ phoneE164: MEMBER })).toBe(0);
      expect(err.mock.calls[0][0]).not.toContain(MEMBER);
      err.mockRestore();

      const retry = await sendNetworkInvites({ networkId: String(net._id), actor }, { send: async () => {} });
      expect(retry.sent).toBe(1);
    });

    it("skips farmers who sent STOP (inactive) and blocked farmers", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const net = await makeNetwork();
      await User.create({ name: "Peter", phoneE164: MEMBER, role: "farmer", active: false });
      await User.create({ name: "Grace", phoneE164: "+256700111002", role: "farmer", blocked: true });
      const send = vi.fn(async () => {});
      const res = await sendNetworkInvites({ networkId: String(net._id), actor: { userId: null, role: "admin" } }, { send });
      expect(res).toEqual({ sent: 0, skipped: 3, failed: 0 });
      expect(send).not.toHaveBeenCalled();
    });

    it("skips a phone that declined another network's invite", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const first = await makeNetwork({ name: "First" });
      await NetworkInvite.create({ network: first._id, phoneE164: MEMBER, memberId: first.members[0]._id, status: "declined", copy: "x" });
      const second = await makeNetwork({ name: "Second" });
      const send = vi.fn(async () => {});
      const res = await sendNetworkInvites({ networkId: String(second._id), actor: { userId: null, role: "admin" } }, { send });
      expect(res).toEqual({ sent: 1, skipped: 2, failed: 0 });
      expect(send.mock.calls.map((c) => c[0].to)).toEqual(["+256700111002"]);
    });

    it("writes the invite as 'sending' before the send, so a killed request cannot invite twice", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const net = await makeNetwork({ members: [{ name: "Peter Okello", phoneE164: MEMBER }] });
      const statusAtSend = [];
      const send = vi.fn(async ({ to }) => {
        statusAtSend.push((await NetworkInvite.findOne({ network: net._id, phoneE164: to }).lean())?.status);
      });
      const actor = { userId: null, role: "admin" };
      expect(await sendNetworkInvites({ networkId: String(net._id), actor }, { send })).toEqual({ sent: 1, skipped: 0, failed: 0 });
      expect(statusAtSend).toEqual(["sending"]);
      expect((await NetworkInvite.findOne({ phoneE164: MEMBER })).status).toBe("sent");

      // A request killed after the send leaves "sending": the member is not invited again,
      // but a reply proves the invite arrived, so a YES still accepts it.
      await NetworkInvite.updateOne({ phoneE164: MEMBER }, { $set: { status: "sending" } });
      expect(await sendNetworkInvites({ networkId: String(net._id), actor }, { send })).toEqual({ sent: 0, skipped: 1, failed: 0 });
      expect((await acceptInvite({ phoneE164: MEMBER, text: "yes" }))?.reply).toMatch(/You're in/);
    });

    it("route: sends through the Meta template, and a coordinator cannot invite for another network", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const coordPhone = "+256701555000";
      const coordinator = await User.create({ name: "Coord Kintu", phoneE164: coordPhone, role: "coordinator" });
      const mine = await makeNetwork({ name: "Mine", members: [{ name: "Coord Kintu", phoneE164: coordPhone }, { name: "Peter", phoneE164: MEMBER }] });
      const other = await makeNetwork({ name: "Other" });

      const denied = await request(app).post(`/api/farmer-networks/${other._id}/invites`).set(authFor(coordinator));
      expect(denied.status).toBe(404);
      expect(sendTemplate).not.toHaveBeenCalled();

      const ok = await request(app).post(`/api/farmer-networks/${mine._id}/invites`).set(authFor(coordinator));
      expect(ok.status).toBe(200);
      expect(ok.body).toEqual({ sent: 1, skipped: 1, failed: 0 }); // the coordinator's own number is not a farmer
      expect(sendTemplate).toHaveBeenCalledTimes(1);
      expect(sendTemplate.mock.calls[0][0]).toMatchObject({ to: MEMBER, params: ["Coord Kintu", "Mine"] });

      const anon = await request(app).post(`/api/farmer-networks/${mine._id}/invites`);
      expect(anon.status).toBe(401);
    });
  });

  describe("replies", () => {
    async function invited() {
      await Commodity.updateOne({ key: "maize" }, { $set: { label: "Maize" } }, { upsert: true });
      await seedPlaces({ masaka: "-0.3,31.7" });
      const net = await makeNetwork();
      await sendNetworkInvites({ networkId: String(net._id), actor: { userId: null, role: "admin" } }, { send: async () => {} });
      return net;
    }

    it("YES creates an opted-in farmer whose profile crops are the network's", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      const net = await invited();
      const invite = await NetworkInvite.findOne({ phoneE164: MEMBER });
      const sent = await deliver(MEMBER, "Yes");
      expect(sent.text).toBe(
        "You're in, *Peter*. We'll send weather and price alerts for your crops in the Bukomansimbi Maize Growers network.\nReply *STOP* any time to stop.",
      );
      const user = await User.findOne({ phoneE164: MEMBER });
      expect(user).toMatchObject({
        name: "Peter Okello",
        role: "farmer",
        location: "Masaka",
        signupChannel: "team",
        phoneVerified: true,
      });
      expect(user.crops).toEqual([]);
      expect(user.messagingConsent).toMatchObject({ optedIn: true, channel: "whatsapp", copy: invite.copy });
      expect(user.messagingConsent.optedInAt).toBeInstanceOf(Date);
      expect((await NetworkInvite.findById(invite._id)).status).toBe("accepted");
      expect((await farmerProfile(user)).crops).toEqual(["maize"]);
      expect(net).toBeTruthy();
    });

    it("works with self sign-up switched off", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      process.env.WHATSAPP_SELF_SIGNUP = "0";
      const sent = await deliver(MEMBER, "yes!");
      expect(sent.text).toMatch(/^You're in, \*Peter\*/);
      expect(await User.countDocuments({ phoneE164: MEMBER })).toBe(1);
    });

    it("STOP marks the invite declined and creates no user", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      const sent = await deliver(MEMBER, "STOP");
      expect(sent.text).toMatch(/^Stopped\./);
      expect(await User.countDocuments({ phoneE164: MEMBER })).toBe(0);
      expect((await NetworkInvite.findOne({ phoneE164: MEMBER })).status).toBe("declined");
      // A declined invite can no longer be accepted.
      const again = await deliver(MEMBER, "yes");
      expect(again.text).toMatch(/Welcome to \*Agribridge\*/);
      expect(await User.countDocuments({ phoneE164: MEMBER })).toBe(0);
    });

    it("YES from an uninvited phone goes to normal sign-up", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      const sent = await deliver("+256700999888", "yes");
      expect(sent.text).toMatch(/Welcome to \*Agribridge\*/);
      expect(await User.countDocuments({ phoneE164: "+256700999888" })).toBe(0);
    });

    it("other text from an invited phone goes to normal sign-up and keeps the invite open", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      const sent = await deliver(MEMBER, "price of maize");
      expect(sent.text).toMatch(/Welcome to \*Agribridge\*/);
      expect((await NetworkInvite.findOne({ phoneE164: MEMBER })).status).toBe("sent");
    });

    it("two concurrent YES replies create exactly one user and accept once", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      waitUntilMock.mockClear();
      sendOutbound.mockClear();
      const posts = [0, 1].map((i) =>
        request(app)
          .post("/api/whatsapp/webhook")
          .send({ message: { messageId: `wamid.race.${Date.now()}.${i}`, fromPhoneE164: MEMBER, text: "yes" } }),
      );
      await Promise.all(posts);
      expect(waitUntilMock).toHaveBeenCalledTimes(2);
      await Promise.all(waitUntilMock.mock.calls.map((c) => c[0]));
      const replies = sendOutbound.mock.calls.map((c) => c[0].text);
      expect(replies.filter((r) => r.startsWith("You're in"))).toHaveLength(1);
      expect(await User.countDocuments({ phoneE164: MEMBER })).toBe(1);
      const user = await User.findOne({ phoneE164: MEMBER });
      expect(user.messagingConsent.optedIn).toBe(true);
      expect((await NetworkInvite.findOne({ phoneE164: MEMBER })).status).toBe("accepted");
    });

    it("acceptInvite called twice in parallel accepts exactly once", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      const results = await Promise.all([
        acceptInvite({ phoneE164: MEMBER, text: "yes" }),
        acceptInvite({ phoneE164: MEMBER, text: "yes" }),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await User.countDocuments({ phoneE164: MEMBER })).toBe(1);
    });

    it("a farmer with an active AI session saying yes accepts the invite", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      await User.create({ name: "Peter O", phoneE164: MEMBER, role: "farmer" });
      await getSessionStore().save(MEMBER, { state: "ai", data: {}, history: [] });
      const sent = await deliver(MEMBER, "yes");
      expect(sent.text).toMatch(/^You're in, \*Peter\*/);
      expect((await User.findOne({ phoneE164: MEMBER })).messagingConsent.optedIn).toBe(true);
      await getSessionStore().clear(MEMBER);
    });

    it("an existing non-farmer with a sent invite saying yes keeps their consent untouched", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      await User.create({ name: "Coord", phoneE164: MEMBER, role: "coordinator" });
      await deliver(MEMBER, "yes");
      const user = await User.findOne({ phoneE164: MEMBER });
      expect(user.messagingConsent.optedIn).toBe(false);
      expect(user.messagingConsent.copy).toBeUndefined();
      expect((await NetworkInvite.findOne({ phoneE164: MEMBER })).status).toBe("sent");
    });

    it("a farmer who was opted in and stopped is not re-opted in by an old invite", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      await User.create({
        name: "Peter", phoneE164: MEMBER, role: "farmer",
        messagingConsent: { optedIn: false, optedInAt: new Date(), copy: "earlier copy" },
      });
      await deliver(MEMBER, "yes");
      const user = await User.findOne({ phoneE164: MEMBER });
      expect(user.messagingConsent).toMatchObject({ optedIn: false, copy: "earlier copy" });
    });

    it("STOP from a phone invited by two networks declines both", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      const second = await makeNetwork({ name: "Second net" });
      await sendNetworkInvites({ networkId: String(second._id), actor: { userId: null, role: "admin" } }, { send: async () => {} });
      expect(await NetworkInvite.countDocuments({ phoneE164: MEMBER, status: "sent" })).toBe(2);
      await deliver(MEMBER, "stop");
      expect(await NetworkInvite.countDocuments({ phoneE164: MEMBER, status: "declined" })).toBe(2);
    });

    it("YES closes the phone's other open invites", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      const second = await makeNetwork({ name: "Second net" });
      await sendNetworkInvites({ networkId: String(second._id), actor: { userId: null, role: "admin" } }, { send: async () => {} });
      await deliver(MEMBER, "yes");
      expect(await NetworkInvite.countDocuments({ phoneE164: MEMBER, status: "accepted" })).toBe(2);
    });

    it("a user awaiting an order confirmation saying yes takes the normal path", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      await User.create({ name: "Peter O", phoneE164: MEMBER, role: "farmer" });
      await getSessionStore().save(MEMBER, { state: "awaiting_order_confirmation", data: {} });
      const sent = await deliver(MEMBER, "yes");
      expect(sent.text).not.toMatch(/^You're in/);
      const user = await User.findOne({ phoneE164: MEMBER });
      expect(user.messagingConsent.optedIn).toBe(false);
      expect((await NetworkInvite.findOne({ phoneE164: MEMBER })).status).toBe("sent");
      await getSessionStore().clear(MEMBER);
    });

    it("an accepted invite clears a half-finished sign-up session", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      await getSessionStore().save(MEMBER, { state: "signup_consent", data: { name: "Peter" } });
      await deliver(MEMBER, "yes");
      expect((await getSessionStore().load(MEMBER))?.state).toBe("idle");
    });

    it("an existing user without consent opts in with YES, using the invite copy", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      await User.create({ name: "Peter O", phoneE164: MEMBER, role: "farmer", messagingConsent: { optedIn: false } });
      const invite = await NetworkInvite.findOne({ phoneE164: MEMBER });
      const sent = await deliver(MEMBER, "YES");
      expect(sent.text).toMatch(/^You're in, \*Peter\*/);
      const user = await User.findOne({ phoneE164: MEMBER });
      expect(user.messagingConsent).toMatchObject({ optedIn: true, copy: invite.copy, channel: "whatsapp" });
      expect((await NetworkInvite.findById(invite._id)).status).toBe("accepted");
    });

    it("an existing user's STOP declines the invite and still gets the normal STOP reply", async (ctx) => {
      if (!hasMongo()) return ctx.skip();
      await invited();
      await User.create({ name: "Peter O", phoneE164: MEMBER, role: "farmer", messagingConsent: { optedIn: false } });
      const sent = await deliver(MEMBER, "STOP");
      expect(sent.text).toMatch(/Stopped/);
      expect((await NetworkInvite.findOne({ phoneE164: MEMBER })).status).toBe("declined");
    });
  });
});

describe("residual fixes", () => {
  it("a YES answers an invite stuck in 'sending'", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const net = await makeNetwork();
    await NetworkInvite.create({ network: net._id, phoneE164: MEMBER, memberId: net.members[0]._id, status: "sending", copy: "invite copy" });
    const out = await acceptInvite({ phoneE164: MEMBER, text: "YES" });
    expect(out?.reply).toMatch(/You're in/);
    expect((await NetworkInvite.findOne({ phoneE164: MEMBER })).status).toBe("accepted");
    expect(await User.countDocuments({ phoneE164: MEMBER })).toBe(1);
  });
});
