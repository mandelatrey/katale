import { describe, it, expect, beforeEach } from "vitest";
import mongoose from "mongoose";
import { formatReply } from "../whatsapp/formatter.js";
import { parseIntent, simpleIntent } from "../whatsapp/intents/parse.js";
import { classifyIntent } from "../whatsapp/intents/classify.js";
import { route } from "../whatsapp/router.js";
import {
  getSessionStore,
  setSessionStore,
} from "../whatsapp/sessions.js";
import Market from "../models/Market.js";
import Price from "../models/Price.js";
import Payment from "../models/Payment.js";
import Transaction from "../models/Transaction.js";
import { hasMongo } from "./setup.js";

describe("whatsapp intent parser", () => {
  it("returns a confidence-gated classification for free-form messages", () => {
    expect(classifyIntent("how much is maize at Nakasero")).toMatchObject({
      intent: "price_check",
      source: "rules",
    });
    expect(classifyIntent("tell me something interesting").intent).toBe("unknown");
  });

  it("maps greetings to help", () => {
    expect(parseIntent("hi", null).kind).toBe("help");
    expect(parseIntent("HELP", null).kind).toBe("help");
    expect(parseIntent("menu", null).kind).toBe("help");
  });

  it("maps price queries with and without a commodity", () => {
    expect(parseIntent("prices", null)).toEqual({
      kind: "price_check",
      args: {},
    });
    expect(parseIntent("price of maize", null)).toEqual({
      kind: "price_check",
      args: { commodity: "maize" },
    });
  });

  it("accepts a natural-language price question without guessing its values", () => {
    expect(parseIntent("how much is maize at Nakasero", null)).toEqual({
      kind: "price_check",
      args: { commodity: "maize", market: "nakasero" },
    });
  });

  it("maps market queries and parses coordinates", () => {
    expect(parseIntent("markets near me", null)).toEqual({
      kind: "nearby_markets",
      args: {},
    });
    expect(
      parseIntent("nearby markets 0.3476, 32.5825", null),
    ).toEqual({
      kind: "nearby_markets",
      args: { lat: 0.3476, lng: 32.5825 },
    });
  });

  it("maps payment / statement keywords", () => {
    expect(parseIntent("pending payments", null).kind).toBe(
      "list_pending_payments",
    );
    expect(parseIntent("latest statement", null).kind).toBe(
      "latest_statement",
    );
  });

  it("maps pending-payment questions with words in between", () => {
    for (const text of [
      "What payments are pending?",
      "which payments are still pending",
      "any unpaid payments?",
      "show outstanding payments",
    ]) {
      expect(parseIntent(text, null).kind, text).toBe("list_pending_payments");
    }
    // Price questions must not be pulled into the payments intent.
    expect(parseIntent("price of rice in Nakasero", null).kind).toBe("price_check");
  });

  it("uses session state to interpret a follow-up reply", () => {
    expect(
      parseIntent("beans", { state: "awaiting_price_commodity", data: {} }),
    ).toEqual({ kind: "price_check", args: { commodity: "beans" } });
  });
});

describe("whatsapp router (no DB paths)", () => {
  it("routes unknown text back to an unknown result", async () => {
    const result = await route({
      message: { fromPhoneE164: "+256700000001", text: "lkjahsdf" },
      user: null,
      session: { state: "idle", data: {} },
      actor: { userId: null, source: "whatsapp" },
    });
    expect(result.kind).toBe("unknown");
    expect(result.nextSession).toEqual({ state: "idle", data: {} });
  });

  it("prompts for a commodity when none was provided", async () => {
    const result = await route({
      message: { fromPhoneE164: "+256700000001", text: "prices" },
      user: null,
      session: null,
      actor: { userId: null, source: "whatsapp" },
    });
    expect(result.kind).toBe("prompt_commodity");
    expect(result.nextSession.state).toBe("awaiting_price_commodity");
  });

  it("prompts for a location when markets are asked for without coords", async () => {
    const result = await route({
      message: { fromPhoneE164: "+256700000001", text: "markets near me" },
      user: null,
      session: null,
      actor: { userId: null, source: "whatsapp" },
    });
    expect(result.kind).toBe("prompt_location");
    expect(result.nextSession.state).toBe("awaiting_nearby_location");
  });

  it("returns help for greetings", async () => {
    const result = await route({
      message: { fromPhoneE164: "+256700000001", text: "hi" },
      user: null,
      session: null,
      actor: { userId: null, source: "whatsapp" },
    });
    expect(result.kind).toBe("help");
  });
});

// Plain user-shaped objects: the router and access rules only read
// _id, role and permissions.
const ADMIN = { _id: new mongoose.Types.ObjectId(), role: "admin", name: "Admin" };
const FARMER = { _id: new mongoose.Types.ObjectId(), role: "farmer", name: "Farmer" };

// Checked per test: describe.skipIf runs at import time, before the setup
// file has started the in-memory Mongo, which silently skipped this block.
describe("whatsapp router (DB-backed)", () => {
  beforeEach(async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    // seed a market + a price + a pending payment
    const market = await Market.create({
      name: "Nakasero",
      location: { type: "Point", coordinates: [32.5825, 0.3476] },
      region: "Central",
      district: "Kampala",
    });
    await Price.create({
      market: market._id,
      commodity: "maize",
      price: 2000,
      unit: "kg",
      currency: "UGX",
      priceType: "retail",
    });
    const txn = await Transaction.create({
      transactionId: "TXN-00001",
      type: "buy",
      commodity: "maize",
      quantity: 100,
      unitPrice: 2000,
      totalAmount: 200000,
    });
    await Payment.create({
      paymentId: "PAY-00001",
      transaction: txn._id,
      amount: 200000,
      method: "mobile_money",
      status: "pending",
    });
  });

  it("returns latest prices for a commodity", async () => {
    const result = await route({
      message: { fromPhoneE164: "+256700000001", text: "price of maize" },
      user: null,
      session: null,
      actor: { userId: null, source: "whatsapp" },
    });
    expect(result.kind).toBe("price_check");
    expect(result.prices).toHaveLength(1);
    expect(result.prices[0].marketInfo.name).toBe("Nakasero");
    expect(formatReply(result)).toMatch(/Nakasero/);
  });

  it("returns markets near the given coordinates", async () => {
    const result = await route({
      message: {
        fromPhoneE164: "+256700000001",
        text: "nearby markets 0.3476, 32.5825",
      },
      user: null,
      session: null,
      actor: { userId: null, source: "whatsapp" },
    });
    expect(result.kind).toBe("nearby_markets");
    expect(result.markets[0].name).toBe("Nakasero");
  });

  it("lists all pending payments for an admin", async () => {
    const result = await route({
      message: { fromPhoneE164: "+256700000001", text: "pending payments" },
      user: ADMIN,
      session: null,
      actor: { userId: ADMIN._id.toString(), role: "admin", source: "whatsapp" },
    });
    expect(result.kind).toBe("list_pending_payments");
    expect(result.payments).toHaveLength(1);
    expect(formatReply(result)).toMatch(/TXN-00001/);
  });

  it("hides payments a farmer is not linked to", async () => {
    const result = await route({
      message: { fromPhoneE164: "+256700000002", text: "pending payments" },
      user: FARMER,
      session: null,
      actor: { userId: FARMER._id.toString(), role: "farmer", source: "whatsapp" },
    });
    expect(result.kind).toBe("list_pending_payments");
    expect(result.payments).toHaveLength(0);
  });

  it("refuses payments to a sender with no account", async () => {
    const result = await route({
      message: { fromPhoneE164: "+256700000003", text: "pending payments" },
      user: null,
      session: null,
      actor: { userId: null, source: "whatsapp" },
    });
    expect(result.kind).toBe("error");
    expect(formatReply(result)).toMatch(/doesn't have access/);
  });

  it("cancels a transaction by id", async () => {
    const txn = await Transaction.findOne({ transactionId: "TXN-00001" });
    const result = await route({
      message: {
        fromPhoneE164: "+256700000001",
        text: `cancel ${txn._id.toString()}`,
      },
      user: ADMIN,
      session: null,
      actor: { userId: ADMIN._id.toString(), role: "admin", source: "whatsapp" },
    });
    expect(result.kind).toBe("cancel_transaction");
    expect(result.transaction.status).toBe("cancelled");
  });

  it("won't let a farmer cancel someone else's transaction", async () => {
    const txn = await Transaction.findOne({ transactionId: "TXN-00001" });
    const result = await route({
      message: { fromPhoneE164: "+256700000002", text: `cancel ${txn._id.toString()}` },
      user: FARMER,
      session: null,
      actor: { userId: FARMER._id.toString(), role: "farmer", source: "whatsapp" },
    });
    expect(result.kind).toBe("error");
    expect((await Transaction.findById(txn._id)).status).not.toBe("cancelled");
  });

  it("won't let a farmer cancel even their own transaction over WhatsApp", async () => {
    const txn = await Transaction.create({
      transactionId: "TXN-00077", type: "sell", commodity: "maize", quantity: 10,
      unitPrice: 1000, totalAmount: 10000, sellerUser: FARMER._id,
    });
    const result = await route({
      message: { fromPhoneE164: "+256700000002", text: `cancel ${txn._id.toString()}` },
      user: FARMER,
      session: null,
      actor: { userId: FARMER._id.toString(), role: "farmer", source: "whatsapp" },
    });
    expect(formatReply(result)).toMatch(/go through the Agribridge team/);
    expect((await Transaction.findById(txn._id)).status).toBe("pending");
  });

  it("answers STOCK with open buy orders per commodity", async () => {
    await Transaction.create({ transactionId: "TXN-00090", type: "buy", commodity: "maize", quantity: 12000, unitPrice: 1000, totalAmount: 12000000 });
    await Transaction.create({ transactionId: "TXN-00091", type: "buy", commodity: "beans", quantity: 3500, unitPrice: 3000, totalAmount: 10500000, status: "confirmed" });
    await Transaction.create({ transactionId: "TXN-00092", type: "sell", commodity: "rice", quantity: 999, unitPrice: 3000, totalAmount: 2997000 });
    const result = await route({
      message: { fromPhoneE164: "+256700000002", text: "STOCK" },
      user: FARMER,
      session: null,
      actor: { userId: FARMER._id.toString(), role: "farmer", source: "whatsapp" },
    });
    expect(formatReply(result)).toBe(
      "*What we're buying now*\n• Maize — 12,100 kg\n• Beans — 3,500 kg\n\nHave some to sell? Contact the Agribridge team.",
    );
  });
});

describe("whatsapp formatter", () => {
  it("renders known kinds and falls back for unknown ones", () => {
    expect(formatReply({ kind: "help" })).toMatch(/price/i);
    expect(formatReply({ kind: "unknown" })).toMatch(/PRICE/);
    expect(formatReply({ kind: "not_implemented" })).toMatch(/isn't wired/);
    expect(formatReply({ kind: "error", message: "boom" })).toBe("boom");
    expect(formatReply({ kind: "mystery" })).toMatch(/didn't understand/);
  });

  it("formats a price list with a money string", () => {
    const out = formatReply({
      kind: "price_check",
      commodity: "maize",
      prices: [
        {
          price: 2000,
          unit: "kg",
          currency: "UGX",
          priceType: "retail",
          marketInfo: { name: "Nakasero", district: "Kampala" },
        },
      ],
    });
    expect(out).toMatch(/UGX 2,000/);
    expect(out).toMatch(/Nakasero, Kampala/);
  });
});

describe("whatsapp session store", () => {
  it("in-memory store round-trips a session", async () => {
    const store = getSessionStore();
    await store.save("+256700000002", {
      state: "awaiting_price_commodity",
      data: { commodity: "Maize" },
    });
    const loaded = await store.load("+256700000002");
    expect(loaded.state).toBe("awaiting_price_commodity");
    expect(loaded.updatedAt).toBeTypeOf("number");
    await store.clear("+256700000002");
    expect(await store.load("+256700000002")).toBeNull();
  });

  it("setSessionStore swaps the impl", async () => {
    const prev = getSessionStore();
    const fake = {
      load: async () => ({ state: "x", data: {} }),
      save: async () => {},
      clear: async () => {},
    };
    setSessionStore(fake);
    expect(await getSessionStore().load("+")).toEqual({ state: "x", data: {} });
    setSessionStore(prev);
  });
});

// Keep mongoose reference alive so the import isn't tree-shaken.
void mongoose;

describe("simpleIntent", () => {
  const d = (intent, extra = {}) => ({ intent, confidence: 0.99, onTopic: 1, needsAgent: 0.02, source: "decision", ...extra });

  it("takes a clear single request", () => {
    expect(simpleIntent(d("price_check"), "how much is maize in gulu")).toEqual({
      kind: "price_check",
      args: { commodity: "maize", market: "gulu" },
    });
  });

  it("rejects a follow-up with nothing to extract", () => {
    expect(simpleIntent(d("price_check"), "and beans?")).toBeNull();
  });

  it("rejects when the agent is needed", () => {
    expect(simpleIntent(d("price_check", { needsAgent: 0.9 }), "compare maize prices in gulu and lira")).toBeNull();
  });

  it("rejects below the confidence floor", () => {
    expect(simpleIntent(d("cancel_transaction", { confidence: 0.9 }), "cancel TXN-00029")).toBeNull();
  });

  it("takes a cancel with a reference above the floor", () => {
    expect(simpleIntent(d("cancel_transaction"), "cancel TXN-00029")).toEqual({
      kind: "cancel_transaction",
      args: { ref: "TXN-00029" },
    });
  });

  it("rejects intents the router can't answer", () => {
    expect(simpleIntent(d("create_transaction"), "sell 600kg maize")).toBeNull();
  });

  it("rejects unknown", () => {
    expect(simpleIntent(d("unknown"), "hello there")).toBeNull();
  });

  it("takes intents with no required args", () => {
    expect(simpleIntent(d("latest_statement"), "whats my balance")).toEqual({ kind: "latest_statement", args: undefined });
  });

  it("route() uses a given intent instead of parsing", async () => {
    const r = await route({
      message: { fromPhoneE164: "+256700000001", text: "gibberish" },
      user: null,
      session: null,
      actor: { userId: null, source: "whatsapp" },
      intent: { kind: "help" },
    });
    expect(r.kind).toBe("help");
  });
});
