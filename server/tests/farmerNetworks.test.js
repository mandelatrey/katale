import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import User from "../models/User.js";
import FarmerNetwork from "../models/FarmerNetwork.js";
import farmerNetworkRoutes from "../routes/farmerNetworks.js";
import { signToken } from "../lib/jwt.js";
import {
  createFarmerNetwork,
  listFarmerNetworks,
  updateFarmerNetwork,
  deleteFarmerNetwork,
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

    const del = await request(app)
      .delete(`/api/farmer-networks/${created.body._id}`)
      .set(auth);
    expect(del.status).toBe(200);
    expect(await FarmerNetwork.countDocuments()).toBe(0);
  });
});
