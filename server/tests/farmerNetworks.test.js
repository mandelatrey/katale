import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import User from "../models/User.js";
import FarmerNetwork from "../models/FarmerNetwork.js";
import farmerNetworkRoutes from "../routes/farmerNetworks.js";
import transactionRoutes from "../routes/transactions.js";
import paymentRoutes from "../routes/payments.js";
import userRoutes from "../routes/users.js";
import { signToken } from "../lib/jwt.js";
import {
  createFarmerNetwork,
  listFarmerNetworks,
  updateFarmerNetwork,
  deleteFarmerNetwork,
  addFarmerNetworkMembers,
  updateFarmerNetworkMember,
  removeFarmerNetworkMember,
} from "../services/farmerNetworks.js";
import { hasMongo } from "./setup.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const inDays = (n) => new Date(Date.now() + n * DAY_MS).toISOString().slice(0, 10);

const baseNetwork = (overrides = {}) => ({
  name: "Bukomansimbi Maize Growers",
  location: "Bukomansimbi, Masaka",
  crops: [
    { crop: "Beans", readyDate: inDays(60) },
    { crop: "Maize", readyDate: inDays(10) },
  ],
  notes: "Prefers mobile money on collection.",
  contact: { name: "Sarah Nakato", phoneE164: "+256772000111", role: "Chairperson" },
  ...overrides,
});

describe("farmer networks service", () => {
  it("creates a network with crops sorted by ready date", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const net = await createFarmerNetwork(baseNetwork(), { userId: null });
    expect(net.name).toBe("Bukomansimbi Maize Growers");
    expect(net.crops.map((c) => c.crop)).toEqual(["Maize", "Beans"]);
    expect(net.contact).toMatchObject({ name: "Sarah Nakato", role: "Chairperson" });
  });

  it("rejects a missing contact, bad phone, and duplicate crops", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await expect(
      createFarmerNetwork({ ...baseNetwork(), contact: undefined }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createFarmerNetwork(
        baseNetwork({ contact: { name: "X", phoneE164: "0772000111" } }),
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createFarmerNetwork(
        baseNetwork({ crops: [{ crop: "Maize" }, { crop: "maize" }] }),
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("filters by search text, crop, and harvest window", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await createFarmerNetwork(baseNetwork());
    await createFarmerNetwork(
      baseNetwork({
        name: "Mbale Coffee Co-op",
        location: "Mbale",
        crops: [{ crop: "Coffee", readyDate: inDays(90) }],
        contact: { name: "Peter Wafula", phoneE164: "+256772000222" },
      }),
    );

    expect(await listFarmerNetworks({ q: "mbale" })).toHaveLength(1);
    expect(await listFarmerNetworks({ q: "wafula" })).toHaveLength(1);
    expect(await listFarmerNetworks({ crop: "maize" })).toHaveLength(1);
    expect(await listFarmerNetworks({ readyWithinDays: 30 })).toHaveLength(1);
    expect(await listFarmerNetworks({ readyWithinDays: 120 })).toHaveLength(2);
    // crop + window must hold for the same crop entry.
    expect(
      await listFarmerNetworks({ crop: "Beans", readyWithinDays: 30 }),
    ).toHaveLength(0);
  });

  it("partial updates leave other fields alone and can clear notes", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const net = await createFarmerNetwork(baseNetwork());
    const renamed = await updateFarmerNetwork({ id: String(net._id), name: "Renamed" });
    expect(renamed.name).toBe("Renamed");
    expect(renamed.crops).toHaveLength(2);
    expect(renamed.notes).toBe("Prefers mobile money on collection.");

    const cleared = await updateFarmerNetwork({ id: String(net._id), notes: "" });
    expect(cleared.notes).toBeUndefined();
  });

  it("deletes and 404s on missing records", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const net = await createFarmerNetwork(baseNetwork());
    await expect(deleteFarmerNetwork({ id: String(net._id) })).resolves.toEqual({
      deleted: true,
    });
    await expect(
      deleteFarmerNetwork({ id: String(net._id) }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("farmer network members", () => {
  it("accepts farmers at creation and records who added them", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const net = await createFarmerNetwork(
      baseNetwork({
        members: [
          { name: "Kato Musa", phoneE164: "+256701000001", village: "Kibinge" },
          { name: "Namubiru Ruth", phoneE164: "", village: "" },
        ],
      }),
      { userId: "aaaaaaaaaaaaaaaaaaaaaaaa" },
    );
    expect(net.members).toHaveLength(2);
    expect(net.members[0]).toMatchObject({ name: "Kato Musa", village: "Kibinge" });
    expect(net.members[1].phoneE164).toBeUndefined();
    expect(String(net.members[0].addedBy)).toBe("aaaaaaaaaaaaaaaaaaaaaaaa");
    expect(net.members[0]._id).toBeDefined();
  });

  it("rejects duplicate phones at creation", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await expect(
      createFarmerNetwork(
        baseNetwork({
          members: [
            { name: "A", phoneE164: "+256701000001" },
            { name: "B", phoneE164: "+256701000001" },
          ],
        }),
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("adds farmers later and blocks phones already in the network", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const net = await createFarmerNetwork(
      baseNetwork({ members: [{ name: "Kato Musa", phoneE164: "+256701000001" }] }),
    );
    const id = String(net._id);
    const after = await addFarmerNetworkMembers({
      id,
      members: [
        { name: "Okello Tom", phoneE164: "+256701000002" },
        { name: "Auma Joy" },
      ],
    });
    expect(after.members.map((m) => m.name)).toEqual(["Kato Musa", "Okello Tom", "Auma Joy"]);

    await expect(
      addFarmerNetworkMembers({ id, members: [{ name: "Kato again", phoneE164: "+256701000001" }] }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/already in this network/i) });
    await expect(addFarmerNetworkMembers({ id, members: [] })).rejects.toMatchObject({ status: 400 });
  });

  it("editing network details never drops its farmers", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const net = await createFarmerNetwork(
      baseNetwork({ members: [{ name: "Kato Musa" }] }),
    );
    const updated = await updateFarmerNetwork({ id: String(net._id), name: "New name", members: [] });
    expect(updated.members).toHaveLength(1);
  });

  it("edits a farmer, clearing phone and village, and rejects a clashing phone", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const net = await createFarmerNetwork(
      baseNetwork({
        members: [
          { name: "Kato Musa", phoneE164: "+256701000001", village: "Kibinge" },
          { name: "Okello Tom", phoneE164: "+256701000002" },
        ],
      }),
    );
    const id = String(net._id);
    const [kato, okello] = net.members.map((m) => String(m._id));

    const edited = await updateFarmerNetworkMember({ id, memberId: kato, name: "Kato M.", phoneE164: "", village: "" });
    const m = edited.members.find((x) => String(x._id) === kato);
    expect(m.name).toBe("Kato M.");
    expect(m.phoneE164).toBeUndefined();
    expect(m.village).toBeUndefined();

    await expect(
      updateFarmerNetworkMember({ id, memberId: kato, name: "Kato", phoneE164: "+256701000002" }),
    ).rejects.toMatchObject({ status: 400 });
    // Keeping your own phone is fine.
    await expect(
      updateFarmerNetworkMember({ id, memberId: okello, name: "Okello T.", phoneE164: "+256701000002" }),
    ).resolves.toBeTruthy();
    await expect(
      updateFarmerNetworkMember({ id, memberId: "bbbbbbbbbbbbbbbbbbbbbbbb", name: "X" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("removes a farmer and finds networks by farmer name or phone", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const net = await createFarmerNetwork(
      baseNetwork({ members: [{ name: "Kato Musa", phoneE164: "+256701000001" }, { name: "Auma Joy" }] }),
    );
    expect(await listFarmerNetworks({ q: "auma" })).toHaveLength(1);
    expect(await listFarmerNetworks({ q: "701000001" })).toHaveLength(1);

    const id = String(net._id);
    const after = await removeFarmerNetworkMember({ id, memberId: String(net.members[1]._id) });
    expect(after.members.map((m) => m.name)).toEqual(["Kato Musa"]);
    await expect(
      removeFarmerNetworkMember({ id, memberId: String(net.members[1]._id) }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("/api/farmer-networks routes", () => {
  function makeApp() {
    const app = express();
    app.use(express.json());
    app.use("/api/farmer-networks", farmerNetworkRoutes);
    return app;
  }

  async function tokenFor(role, phone) {
    const user = await User.create({ name: `${role} user`, phoneE164: phone, role });
    return { user, token: signToken({ userId: String(user._id) }) };
  }

  it("requires authentication", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const res = await request(makeApp()).get("/api/farmer-networks");
    expect(res.status).toBe(401);
  });

  it("forbids farmers and brokers", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const { token } = await tokenFor("farmer", "+256700000101");
    const res = await request(makeApp())
      .get("/api/farmer-networks")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it("lets staff create, list, update and delete; records the creator", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const app = makeApp();
    const { user, token } = await tokenFor("staff", "+256700000102");
    const auth = { Authorization: `Bearer ${token}` };

    const created = await request(app)
      .post("/api/farmer-networks")
      .set(auth)
      .send(baseNetwork());
    expect(created.status).toBe(201);
    expect(String(created.body.createdBy)).toBe(String(user._id));

    const list = await request(app).get("/api/farmer-networks").set(auth);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].createdBy.name).toBe("staff user");

    const updated = await request(app)
      .put(`/api/farmer-networks/${created.body._id}`)
      .set(auth)
      .send({ location: "Masaka" });
    expect(updated.status).toBe(200);
    expect(updated.body.location).toBe("Masaka");

    const bad = await request(app)
      .post("/api/farmer-networks")
      .set(auth)
      .send({ name: "No contact", location: "Gulu" });
    expect(bad.status).toBe(400);

    const added = await request(app)
      .post(`/api/farmer-networks/${created.body._id}/members`)
      .set(auth)
      .send({ members: [{ name: "Kato Musa", phoneE164: "+256701000001" }] });
    expect(added.status).toBe(201);
    expect(added.body.members).toHaveLength(1);
    const memberId = added.body.members[0]._id;
    expect(String(added.body.members[0].addedBy)).toBe(String(user._id));

    const editedMember = await request(app)
      .put(`/api/farmer-networks/${created.body._id}/members/${memberId}`)
      .set(auth)
      .send({ name: "Kato M.", village: "Kibinge" });
    expect(editedMember.status).toBe(200);
    expect(editedMember.body.members[0]).toMatchObject({ name: "Kato M.", village: "Kibinge" });

    const removed = await request(app)
      .delete(`/api/farmer-networks/${created.body._id}/members/${memberId}`)
      .set(auth);
    expect(removed.status).toBe(200);
    expect(removed.body.members).toHaveLength(0);

    const del = await request(app)
      .delete(`/api/farmer-networks/${created.body._id}`)
      .set(auth);
    expect(del.status).toBe(200);
    expect(await FarmerNetwork.countDocuments()).toBe(0);
  });
});

describe("farmer coordinators", () => {
  const COORD_PHONE = "+256701555000";

  async function setup() {
    const app = express();
    app.use(express.json());
    app.use("/api/farmer-networks", farmerNetworkRoutes);
    app.use("/api/transactions", transactionRoutes);
    app.use("/api/payments", paymentRoutes);

    const coordinator = await User.create({ name: "Coord Kintu", phoneE164: COORD_PHONE, role: "coordinator" });
    const auth = { Authorization: `Bearer ${signToken({ userId: String(coordinator._id) })}` };

    // Linked as a farmer in one network, as the contact person in another,
    // and not at all in a third.
    const asMember = await createFarmerNetwork(
      baseNetwork({ name: "Member net", members: [{ name: "Coord Kintu", phoneE164: COORD_PHONE }, { name: "Auma Joy" }] }),
    );
    const asContact = await createFarmerNetwork(
      baseNetwork({ name: "Contact net", contact: { name: "Coord Kintu", phoneE164: COORD_PHONE } }),
    );
    const other = await createFarmerNetwork(baseNetwork({ name: "Other net" }));
    return { app, auth, coordinator, asMember, asContact, other };
  }

  it("marks coordinator and farmer accounts as linked, but not other roles or inactive accounts", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await User.create([
      { name: "Coord A", phoneE164: "+256701555001", role: "coordinator" },
      { name: "Plain farmer", phoneE164: "+256701555002", role: "farmer" },
      { name: "Old coord", phoneE164: "+256701555003", role: "coordinator", active: false },
      { name: "Broker B", phoneE164: "+256701555004", role: "broker" },
      { name: "Blocked farmer", phoneE164: "+256701555005", role: "farmer", blocked: true },
    ]);
    await createFarmerNetwork(
      baseNetwork({
        contact: { name: "Coord A", phoneE164: "+256701555001" },
        members: [
          { name: "Coord A", phoneE164: "+256701555001" },
          { name: "Plain farmer", phoneE164: "+256701555002" },
          { name: "Old coord", phoneE164: "+256701555003" },
          { name: "Broker B", phoneE164: "+256701555004" },
          { name: "Blocked farmer", phoneE164: "+256701555005" },
          { name: "No phone" },
        ],
      }),
    );
    const [net] = await listFarmerNetworks({});
    expect(net.contact.linkedUser).toMatchObject({ name: "Coord A", role: "coordinator" });
    expect(net.members.map((m) => m.linkedUser?.role ?? null)).toEqual(["coordinator", "farmer", null, null, null, null]);
    expect(net.coordinators.map((c) => c.name)).toEqual(["Coord A"]);
  });

  it("only sees the networks they are linked to", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const { app, auth, other, asMember } = await setup();
    const list = await request(app).get("/api/farmer-networks").set(auth);
    expect(list.status).toBe(200);
    expect(list.body.map((n) => n.name).sort()).toEqual(["Contact net", "Member net"]);

    expect((await request(app).get(`/api/farmer-networks/${asMember._id}`).set(auth)).status).toBe(200);
    expect((await request(app).get(`/api/farmer-networks/${other._id}`).set(auth)).status).toBe(404);
    // Searching can't widen the scope.
    const search = await request(app).get("/api/farmer-networks?q=Other").set(auth);
    expect(search.body).toHaveLength(0);
  });

  it("cannot create or delete networks, or change name, location or contact", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const { app, auth, asContact } = await setup();
    expect((await request(app).post("/api/farmer-networks").set(auth).send(baseNetwork())).status).toBe(403);
    expect((await request(app).delete(`/api/farmer-networks/${asContact._id}`).set(auth)).status).toBe(403);
    const rename = await request(app).put(`/api/farmer-networks/${asContact._id}`).set(auth).send({ name: "Mine now" });
    expect(rename.status).toBe(403);
  });

  it("can update crops and notes, and manage farmers, in their own networks only", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const { app, auth, asContact, other } = await setup();
    const crops = await request(app)
      .put(`/api/farmer-networks/${asContact._id}`)
      .set(auth)
      .send({ crops: [{ crop: "Coffee", readyDate: inDays(5) }], notes: "Updated by coordinator" });
    expect(crops.status).toBe(200);
    expect(crops.body.crops.map((c) => c.crop)).toEqual(["Coffee"]);
    expect(crops.body.notes).toBe("Updated by coordinator");

    const added = await request(app)
      .post(`/api/farmer-networks/${asContact._id}/members`)
      .set(auth)
      .send({ members: [{ name: "Okello Tom", phoneE164: "+256701000002" }] });
    expect(added.status).toBe(201);
    const memberId = added.body.members[0]._id;
    expect((await request(app).put(`/api/farmer-networks/${asContact._id}/members/${memberId}`).set(auth).send({ name: "Okello T." })).status).toBe(200);
    expect((await request(app).delete(`/api/farmer-networks/${asContact._id}/members/${memberId}`).set(auth)).status).toBe(200);

    // Someone else's network looks like it doesn't exist.
    const outside = await request(app)
      .post(`/api/farmer-networks/${other._id}/members`)
      .set(auth)
      .send({ members: [{ name: "Sneaky" }] });
    expect(outside.status).toBe(404);
    expect((await request(app).put(`/api/farmer-networks/${other._id}`).set(auth).send({ notes: "x" })).status).toBe(404);
  });

  it("cannot remove themselves or change their own phone", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const { app, auth, asMember } = await setup();
    const self = asMember.members.find((m) => m.phoneE164 === COORD_PHONE);
    const base = `/api/farmer-networks/${asMember._id}/members/${self._id}`;
    expect((await request(app).delete(base).set(auth)).status).toBe(403);
    expect((await request(app).put(base).set(auth).send({ name: "Coord K.", phoneE164: "+256701999999" })).status).toBe(403);
    // Editing their own name or village is fine.
    const ok = await request(app).put(base).set(auth).send({ name: "Coord K.", phoneE164: COORD_PHONE, village: "Kibinge" });
    expect(ok.status).toBe(200);
  });

  it("is blocked from transaction and payment writes", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const { app, auth } = await setup();
    const id = "aaaaaaaaaaaaaaaaaaaaaaaa";
    expect((await request(app).post("/api/transactions").set(auth).send({})).status).toBe(403);
    expect((await request(app).put(`/api/transactions/${id}`).set(auth).send({})).status).toBe(403);
    expect((await request(app).delete(`/api/transactions/${id}`).set(auth)).status).toBe(403);
    expect((await request(app).put(`/api/payments/${id}`).set(auth).send({ status: "completed" })).status).toBe(403);
  });

  it("can be created by an admin without a password", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const app = express();
    app.use(express.json());
    app.use("/api/users", userRoutes);
    const admin = await User.create({ name: "Admin", phoneE164: "+256701555100", role: "admin" });
    const res = await request(app)
      .post("/api/users")
      .set("Authorization", `Bearer ${signToken({ userId: String(admin._id) })}`)
      .send({ name: "New Coord", phoneE164: "+256701555101", role: "coordinator" });
    expect(res.status).toBe(201);
    expect(res.body.role).toBe("coordinator");
  });
});
