// Per-section View / Change permissions on the dashboard API
// (lib/permissions.js), exercised through the real routes.
import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import User from "../models/User.js";
import Transaction from "../models/Transaction.js";
import Payment from "../models/Payment.js";
import { signToken } from "../lib/jwt.js";
import { can } from "../lib/permissions.js";
import { hasMongo } from "./setup.js";

const transactionRoutes = (await import("../routes/transactions.js")).default;
const paymentRoutes = (await import("../routes/payments.js")).default;
const reportRoutes = (await import("../routes/reports.js")).default;
const statementRoutes = (await import("../routes/statements.js")).default;

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/transactions", transactionRoutes);
  app.use("/api/payments", paymentRoutes);
  app.use("/api/reports", reportRoutes);
  app.use("/api/statements", statementRoutes);
  return app;
}

let phoneSeq = 0;
async function signedIn(role, permissions = {}) {
  phoneSeq += 1;
  const user = await User.create({
    name: `${role} ${phoneSeq}`,
    phoneE164: `+2567000${String(phoneSeq).padStart(5, "0")}`,
    role,
    active: true,
    permissions,
  });
  return { user, auth: { Authorization: `Bearer ${signToken({ userId: user._id.toString() })}` } };
}

async function seedTransaction() {
  return Transaction.create({
    transactionId: `TXN-${String(++phoneSeq).padStart(5, "0")}`,
    type: "buy",
    commodity: "maize",
    quantity: 100,
    unitPrice: 1000,
    totalAmount: 100000,
  });
}

const newTrade = { type: "buy", commodity: "maize", quantity: 10, unitPrice: 900 };

describe("can()", () => {
  it("gives admins everything and farmers and coordinators nothing", () => {
    for (const section of ["transactions", "payments", "reports", "statements"]) {
      expect(can({ role: "admin" }, section, "write")).toBe(true);
      expect(can({ role: "farmer" }, section, "read")).toBe(false);
      expect(can({ role: "coordinator" }, section, "read")).toBe(false);
    }
  });

  it("treats a staff Change switch as View too, and View alone as read-only", () => {
    const viewer = { role: "staff", permissions: { canViewTransactions: true } };
    expect(can(viewer, "transactions", "read")).toBe(true);
    expect(can(viewer, "transactions", "create")).toBe(false);
    expect(can(viewer, "transactions", "write")).toBe(false);

    const editor = { role: "staff", permissions: { canManageTransactions: true } };
    expect(can(editor, "transactions", "read")).toBe(true);
    expect(can(editor, "transactions", "write")).toBe(true);
    expect(can(editor, "payments", "read")).toBe(false);
  });

  it("lets brokers view and record trades but not edit, delete or change payments", () => {
    const broker = { role: "broker" };
    expect(can(broker, "transactions", "read")).toBe(true);
    expect(can(broker, "transactions", "create")).toBe(true);
    expect(can(broker, "transactions", "write")).toBe(false);
    expect(can(broker, "payments", "write")).toBe(false);
  });
});

describe("transaction routes", () => {
  it("401s without a sign-in, including reads", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const app = makeApp();
    expect((await request(app).get("/api/transactions")).status).toBe(401);
    expect((await request(app).get("/api/transactions/stats")).status).toBe(401);
  });

  it("403s a team member with no switches on", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const app = makeApp();
    const { auth } = await signedIn("staff");
    expect((await request(app).get("/api/transactions").set(auth)).status).toBe(403);
  });

  it("lets a View-only team member read but not record, edit or delete", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const app = makeApp();
    const txn = await seedTransaction();
    const { auth } = await signedIn("staff", { canViewTransactions: true });

    expect((await request(app).get("/api/transactions").set(auth)).status).toBe(200);
    expect((await request(app).post("/api/transactions").set(auth).send(newTrade)).status).toBe(403);
    expect((await request(app).put(`/api/transactions/${txn._id}`).set(auth).send({ status: "confirmed" })).status).toBe(403);

    const del = await request(app).delete(`/api/transactions/${txn._id}`).set(auth);
    expect(del.status).toBe(403);
    expect(await Transaction.countDocuments({ _id: txn._id })).toBe(1);
  });

  it("lets a team member with Change record, edit and delete", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const app = makeApp();
    const txn = await seedTransaction();
    const { auth } = await signedIn("staff", { canManageTransactions: true });

    expect((await request(app).post("/api/transactions").set(auth).send(newTrade)).status).toBe(201);
    expect((await request(app).put(`/api/transactions/${txn._id}`).set(auth).send({ status: "confirmed" })).status).toBe(200);
    expect((await request(app).delete(`/api/transactions/${txn._id}`).set(auth)).status).toBe(200);
    expect(await Transaction.countDocuments({ _id: txn._id })).toBe(0);
  });

  it("lets a broker record a trade but not delete one", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const app = makeApp();
    const txn = await seedTransaction();
    const { auth } = await signedIn("broker");

    expect((await request(app).post("/api/transactions").set(auth).send(newTrade)).status).toBe(201);
    expect((await request(app).delete(`/api/transactions/${txn._id}`).set(auth)).status).toBe(403);
  });

  it("lets an admin delete", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const app = makeApp();
    const txn = await seedTransaction();
    const { auth } = await signedIn("admin");
    expect((await request(app).delete(`/api/transactions/${txn._id}`).set(auth)).status).toBe(200);
  });
});

describe("payment, report and statement routes", () => {
  it("needs View to read and Change to update a payment status", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const app = makeApp();
    const txn = await seedTransaction();
    const payment = await Payment.create({
      paymentId: "PAY-00001",
      transaction: txn._id,
      amount: 100000,
      method: "cash",
      status: "pending",
    });

    const viewer = await signedIn("staff", { canViewPayments: true });
    expect((await request(app).get("/api/payments").set(viewer.auth)).status).toBe(200);
    expect((await request(app).put(`/api/payments/${payment._id}`).set(viewer.auth).send({ status: "completed" })).status).toBe(403);

    const editor = await signedIn("staff", { canManagePayments: true });
    expect((await request(app).put(`/api/payments/${payment._id}`).set(editor.auth).send({ status: "completed" })).status).toBe(200);
  });

  it("gates reports and statements on their View switches", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const app = makeApp();
    const none = await signedIn("staff");
    expect((await request(app).get("/api/reports").set(none.auth)).status).toBe(403);
    expect((await request(app).get("/api/statements").set(none.auth)).status).toBe(403);

    const viewer = await signedIn("staff", { canViewReports: true, canViewStatements: true });
    expect((await request(app).get("/api/reports").set(viewer.auth)).status).toBe(200);
    expect((await request(app).get("/api/statements").set(viewer.auth)).status).toBe(200);
  });
});
