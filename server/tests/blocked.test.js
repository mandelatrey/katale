import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import bcrypt from "bcryptjs";
import User from "../models/User.js";
import userRoutes from "../routes/users.js";
import authRoutes from "../routes/auth.js";
import { signToken } from "../lib/jwt.js";
import { hasMongo } from "./setup.js";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/users", userRoutes);
  app.use("/api/auth", authRoutes);
  return app;
}

const bearer = (user) => ({ Authorization: `Bearer ${signToken({ userId: String(user._id), role: user.role })}` });

describe("blocking a user", () => {
  it("lets an admin block someone, who can then no longer log in or use their token", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const admin = await User.create({ name: "Ada Admin", phoneE164: "+256701000001", role: "admin" });
    const broker = await User.create({
      name: "Bob Broker",
      phoneE164: "+256701000002",
      role: "broker",
      passwordHash: await bcrypt.hash("correct-horse", 10),
    });
    const app = makeApp();

    const login = () => request(app).post("/api/auth/login").send({ phoneE164: broker.phoneE164, password: "correct-horse" });
    expect((await login()).status).toBe(200);

    const res = await request(app).put(`/api/users/${broker._id}`).set(bearer(admin)).send({ blocked: true });
    expect(res.status).toBe(200);
    expect(res.body.blocked).toBe(true);

    expect((await login()).status).toBe(400);
    expect((await request(app).get("/api/auth/me").set(bearer(broker))).status).toBe(401);

    await request(app).put(`/api/users/${broker._id}`).set(bearer(admin)).send({ blocked: false });
    expect((await login()).status).toBe(200);
  });

  it("won't let an admin block their own account", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const admin = await User.create({ name: "Ada Admin", phoneE164: "+256701000003", role: "admin" });
    const res = await request(makeApp()).put(`/api/users/${admin._id}`).set(bearer(admin)).send({ blocked: true });
    expect(res.status).toBe(400);
  });
});
