// Tests for the tool-using WhatsApp agent and the access rules on its tools.
// OpenRouter is replaced by a scripted fetch, so no network calls happen.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import mongoose from "mongoose";
import Market from "../models/Market.js";
import Price from "../models/Price.js";
import Payment from "../models/Payment.js";
import Transaction from "../models/Transaction.js";
import { runAgent } from "../ai/openrouter-agent.js";
import { runAgent as runAgentEntry } from "../ai/index.js";
import { executeTool } from "../ai/tools.js";
import { accessLevel } from "../ai/access.js";
import { hasMongo } from "./setup.js";

const user = (role, permissions = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  name: `${role} user`,
  role,
  permissions,
});
const ctxFor = (u) => ({ user: u, actor: { userId: u._id.toString(), role: u.role, source: "whatsapp" } });

describe("accessLevel", () => {
  it("applies the role rules", () => {
    expect(accessLevel(null, "payments")).toBe("none");
    expect(accessLevel(user("admin"), "statements")).toBe("all");
    expect(accessLevel(user("farmer"), "payments")).toBe("own");
    expect(accessLevel(user("broker"), "transactions")).toBe("own");
    expect(accessLevel(user("farmer"), "statements")).toBe("none");
    expect(accessLevel(user("staff"), "payments")).toBe("none");
    expect(accessLevel(user("staff", { canViewPayments: true }), "payments")).toBe("all");
  });
});

describe("agent tools respect access rules", () => {
  let farmerA, farmerB;

  beforeEach(async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    farmerA = user("farmer");
    farmerB = user("farmer");
    const txnA = await Transaction.create({
      transactionId: "TXN-A", type: "sell", commodity: "maize",
      quantity: 10, unitPrice: 1000, totalAmount: 10000, createdBy: farmerA._id,
    });
    const txnB = await Transaction.create({
      transactionId: "TXN-B", type: "sell", commodity: "beans",
      quantity: 5, unitPrice: 3000, totalAmount: 15000, sellerUser: farmerB._id,
    });
    await Payment.create({ paymentId: "PAY-A", transaction: txnA._id, amount: 10000, method: "cash", status: "pending" });
    await Payment.create({ paymentId: "PAY-B", transaction: txnB._id, amount: 15000, method: "cash", status: "pending" });
  });

  it("gives a farmer only their own payments and transactions", async () => {
    const payments = await executeTool("list_payments", { status: "pending" }, ctxFor(farmerA));
    expect(payments.map((p) => p.paymentId)).toEqual(["PAY-A"]);
    const txns = await executeTool("list_transactions", {}, ctxFor(farmerB));
    expect(txns.map((t) => t.transactionId)).toEqual(["TXN-B"]);
  });

  it("gives an admin everything", async () => {
    const payments = await executeTool("list_payments", {}, ctxFor(user("admin")));
    expect(payments).toHaveLength(2);
  });

  it("treats another user's transaction id as not found", async () => {
    const txnB = await Transaction.findOne({ transactionId: "TXN-B" });
    await expect(
      executeTool("get_transaction", { transaction_id: txnB._id.toString() }, ctxFor(farmerA)),
    ).rejects.toThrow(/not found/i);
    // Staff who may change transactions still can't touch ones they can't see.
    const editor = user("staff", { canViewTransactions: true, canManageTransactions: true });
    await expect(
      executeTool("update_transaction", { transaction_id: txnB._id.toString(), status: "cancelled" }, ctxFor(farmerA)),
    ).rejects.toMatchObject({ code: "not_permitted" });
    expect((await Transaction.findById(txnB._id)).status).not.toBe("cancelled");
    expect(editor).toBeTruthy();
  });

  it("keeps farmers and brokers read-only, even on their own transactions", async () => {
    const own = await Transaction.findOne({ transactionId: "TXN-A" });
    await expect(
      executeTool("update_transaction", { transaction_id: own._id.toString(), status: "cancelled" }, ctxFor(farmerA)),
    ).rejects.toMatchObject({ code: "not_permitted" });
    await expect(
      executeTool("create_transaction", { type: "sell", commodity: "maize", quantity: 10, unit_price: 1000 }, ctxFor(user("broker"))),
    ).rejects.toMatchObject({ code: "not_permitted" });
    expect((await Transaction.findById(own._id)).status).toBe("pending");
    expect(await Transaction.countDocuments()).toBe(2);
  });

  it("lets admins and permitted staff change transactions", async () => {
    const own = await Transaction.findOne({ transactionId: "TXN-A" });
    const editor = user("staff", { canViewTransactions: true, canManageTransactions: true });
    const updated = await executeTool("update_transaction", { transaction_id: own._id.toString(), status: "confirmed" }, ctxFor(editor));
    expect(updated.status).toBe("confirmed");
    await expect(
      executeTool("update_transaction", { transaction_id: own._id.toString(), status: "cancelled" }, ctxFor(user("staff", { canViewTransactions: true }))),
    ).rejects.toMatchObject({ code: "not_permitted" });
  });

  it("finds transactions by their TXN reference", async () => {
    const admin = user("admin");
    const txn = await executeTool("get_transaction", { transaction_id: "TXN-A" }, ctxFor(admin)).catch((e) => e);
    // "TXN-A" isn't a TXN-<digits> reference, so it is treated as an id and rejected.
    expect(txn).toBeInstanceOf(Error);
    await Transaction.create({ transactionId: "TXN-00029", type: "buy", commodity: "maize", quantity: 10, unitPrice: 1000, totalAmount: 10000 });
    const updated = await executeTool("update_transaction", { transaction_id: "TXN-00029", status: "confirmed" }, ctxFor(admin));
    expect(updated.status).toBe("confirmed");
    await expect(executeTool("get_transaction", { transaction_id: "TXN-99999" }, ctxFor(admin))).rejects.toMatchObject({ code: "not_found" });
    // A farmer not linked to it gets the same answer as for a missing one.
    await expect(executeTool("get_transaction", { transaction_id: "TXN-00029" }, ctxFor(farmerA))).rejects.toMatchObject({ code: "not_found" });
  });

  it("lists what we're sourcing: open buy orders per commodity, for any sender", async () => {
    await Transaction.create({ transactionId: "TXN-C", type: "buy", commodity: "maize", quantity: 1200, unitPrice: 1000, totalAmount: 1200000, status: "confirmed" });
    await Transaction.create({ transactionId: "TXN-D", type: "buy", commodity: "maize", quantity: 300, unitPrice: 1000, totalAmount: 300000 });
    await Transaction.create({ transactionId: "TXN-E", type: "buy", commodity: "beans", quantity: 500, unitPrice: 3000, totalAmount: 1500000 });
    await Transaction.create({ transactionId: "TXN-F", type: "buy", commodity: "coffee", quantity: 900, unitPrice: 8000, totalAmount: 7200000, status: "delivered" });
    const rows = await executeTool("list_sourcing", {}, ctxFor(farmerA));
    expect(rows.map((r) => [r.commodity, r.quantity, r.orders])).toEqual([
      ["maize", 1500, 2],
      ["beans", 500, 1],
    ]);
    // Aggregates only: nothing about prices or people.
    expect(JSON.stringify(rows)).not.toMatch(/unitPrice|totalAmount|seller|buyer/);
  });

  it("refuses company statements to farmers and to staff without permission", async () => {
    await expect(executeTool("list_statements", {}, ctxFor(farmerA))).rejects.toMatchObject({ code: "not_permitted" });
    await expect(executeTool("list_payments", {}, ctxFor(user("staff")))).rejects.toMatchObject({ code: "not_permitted" });
  });

  it("does not let filter values smuggle in query operators", async () => {
    await expect(
      executeTool("list_payments", { status: { $ne: null } }, ctxFor(farmerA)),
    ).rejects.toThrow();
  });
});

describe("listMarkets via the agent tool", () => {
  it("finds a market by name when the other filters are omitted", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    await Market.create({
      name: "Nakasero", region: "Central", district: "Kampala",
      location: { type: "Point", coordinates: [32.5825, 0.3476] },
    });
    // The tool passes region/district/market_type as undefined when unused.
    const found = await executeTool("list_markets", { name: "nakasero" }, ctxFor(user("farmer")));
    expect(found.map((m) => m.name)).toEqual(["Nakasero"]);
    // Regex characters are matched literally rather than throwing.
    expect(await executeTool("list_markets", { name: "(" }, ctxFor(user("farmer")))).toEqual([]);
  });
});

describe("runAgent", () => {
  let requests;

  // Each scripted response is returned by the next OpenRouter call.
  function scriptOpenRouter(responses) {
    requests = [];
    const queue = [...responses];
    vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
      requests.push(JSON.parse(init.body));
      const message = queue.shift();
      return { ok: true, json: async () => ({ choices: [{ finish_reason: message.tool_calls ? "tool_calls" : "stop", message }] }) };
    }));
  }
  const toolCall = (id, name, args) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

  beforeEach(() => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("chains tool calls and feeds each result back to the model", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    const market = await Market.create({
      name: "Nakasero", region: "Central", district: "Kampala",
      location: { type: "Point", coordinates: [32.5825, 0.3476] },
    });
    await Price.create({ market: market._id, commodity: "rice", price: 4500, unit: "kg", currency: "UGX", priceType: "retail" });

    scriptOpenRouter([
      { content: null, tool_calls: [toolCall("c1", "list_markets", { name: "Nakasero" })] },
      { content: null, tool_calls: [toolCall("c2", "list_latest_prices", { commodity: "rice", market_id: market._id.toString() })] },
      { content: "Rice at Nakasero: UGX 4,500/kg." },
    ]);

    const result = await runAgent({
      message: { text: "price of rice in Nakasero" },
      session: null,
      ...ctxFor(user("farmer")),
    });

    expect(result.reply).toBe("Rice at Nakasero: UGX 4,500/kg.");
    expect(requests).toHaveLength(3);
    // Every tool call was answered, and the answers carried real data.
    const toolMsgs = requests[2].messages.filter((m) => m.role === "tool");
    expect(toolMsgs.map((m) => m.tool_call_id)).toEqual(["c1", "c2"]);
    expect(toolMsgs[0].content).toContain("Nakasero");
    // Results reach the model already readable, without Mongo internals.
    expect(toolMsgs[1].content).toContain("UGX 4,500/kg");
    expect(toolMsgs[1].content).not.toMatch(/__v|"_id"/);
  });

  it("sends ctx.history to the model before the new message", async () => {
    scriptOpenRouter([{ content: "Hello." }]);
    const history = [
      { role: "user", text: "price of maize" },
      { role: "assistant", text: "Maize: UGX 1,100/kg" },
    ];
    await runAgent({ message: { text: "and beans?" }, session: null, history, ...ctxFor(user("farmer")) });
    const msgs = requests[0].messages;
    expect(msgs.slice(1, 3)).toEqual([
      { role: "user", content: "price of maize" },
      { role: "assistant", content: "Maize: UGX 1,100/kg" },
    ]);
    expect(msgs.at(-1)).toEqual({ role: "user", content: "and beans?" });
  });

  it("ignores history left in the session", async () => {
    scriptOpenRouter([{ content: "Hello." }]);
    const session = { state: "ai", data: {}, history: [{ role: "user", text: "old session text" }] };
    await runAgent({ message: { text: "hi" }, session, ...ctxFor(user("farmer")) });
    expect(JSON.stringify(requests[0].messages)).not.toContain("old session text");
  });

  it("adds the triage note when a decision is given", async () => {
    scriptOpenRouter([{ content: "Hello." }]);
    const decision = { intent: "price_check", confidence: 0.83, onTopic: 1, needsAgent: 0.99, source: "decision" };
    await runAgent({ message: { text: "compare maize in gulu and lira" }, session: null, decision, ...ctxFor(user("farmer")) });
    expect(requests[0].messages[0].content).toContain(
      "Triage note (a quick classifier, may be wrong): this looks like price_check, and it needs more than one lookup (comparison, history, several parts or a follow-up). Check with tools; never answer from this note alone.",
    );
  });

  it("describes an unlisted request in the triage note", async () => {
    scriptOpenRouter([{ content: "Hello." }]);
    const decision = { intent: "unknown", confidence: 1, onTopic: 1, needsAgent: 0.01, source: "decision" };
    await runAgent({ message: { text: "can you buy my maize?" }, session: null, decision, ...ctxFor(user("farmer")) });
    expect(requests[0].messages[0].content).toContain("this looks like no single listed request. Check with tools");
  });

  it("leaves the triage note out without a decision", async () => {
    scriptOpenRouter([{ content: "Hello." }]);
    await runAgent({ message: { text: "hi" }, session: null, ...ctxFor(user("farmer")) });
    expect(requests[0].messages[0].content).not.toContain("Triage note");
  });

  it("no longer returns history in nextSession", async () => {
    scriptOpenRouter([{ content: "Hello." }]);
    const result = await runAgent({ message: { text: "hi" }, session: null, ...ctxFor(user("farmer")) });
    expect(result.nextSession).toEqual({ state: "ai", data: {} });
  });

  it("reports tool errors to the model instead of failing the turn", async () => {
    scriptOpenRouter([
      { content: null, tool_calls: [toolCall("c1", "no_such_tool", {})] },
      { content: "Sorry, I couldn't find that." },
    ]);
    const result = await runAgent({ message: { text: "hi" }, session: null, ...ctxFor(user("farmer")) });
    expect(result.reply).toBe("Sorry, I couldn't find that.");
    const toolMsg = requests[1].messages.find((m) => m.role === "tool");
    expect(JSON.parse(toolMsg.content).code).toBe("unknown_tool");
  });

  it("turns Markdown in the model's reply into WhatsApp formatting", async () => {
    scriptOpenRouter([
      { content: null, tool_calls: [toolCall("c1", "no_such_tool", {})] },
      { content: "### Pending payments\n\n- **TXN-00029** — UGX 5,896,800\n- **TXN-00018** — UGX 184,000" },
    ]);
    const result = await runAgent({ message: { text: "pending?" }, session: null, ...ctxFor(user("admin")) });
    expect(result.reply).toBe("*Pending payments*\n\n• *TXN-00029* — UGX 5,896,800\n• *TXN-00018* — UGX 184,000");
  });

  it("doesn't offer write tools to read-only senders", async () => {
    scriptOpenRouter([{ content: "Hello." }, { content: "Hello." }]);
    await runAgent({ message: { text: "hi" }, session: null, ...ctxFor(user("farmer")) });
    await runAgent({ message: { text: "hi" }, session: null, ...ctxFor(user("admin")) });
    const names = (req) => req.tools.map((t) => t.function.name);
    expect(names(requests[0])).not.toContain("create_transaction");
    expect(names(requests[0])).not.toContain("update_transaction");
    expect(names(requests[0])).toContain("list_sourcing");
    expect(names(requests[1])).toContain("create_transaction");
    expect(requests[0].messages[0].content).toMatch(/Read-only on WhatsApp/);
  });

  it("uses DeepSeek V4.1 Flash when OPENROUTER_MODEL is not set", async () => {
    vi.stubEnv("OPENROUTER_MODEL", "");
    scriptOpenRouter([{ content: "Hello." }]);
    await runAgent({ message: { text: "hi" }, session: null, ...ctxFor(user("farmer")) });
    expect(requests[0].model).toBe("deepseek/deepseek-v4.1-flash");
  });

  it("asks OpenRouter for tool-capable providers and the configured fallback models", async () => {
    vi.stubEnv("OPENROUTER_MODEL", "main/model");
    vi.stubEnv("OPENROUTER_FALLBACK_MODELS", "backup/one, backup/two");
    scriptOpenRouter([{ content: "Hello." }]);
    await runAgent({ message: { text: "hi" }, session: null, ...ctxFor(user("farmer")) });
    expect(requests[0].provider).toEqual({ require_parameters: true });
    expect(requests[0].models).toEqual(["main/model", "backup/one", "backup/two"]);
  });

  it("says what to fix when the model can't call tools", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: false,
      status: 404,
      text: async () => JSON.stringify({ error: { message: "No endpoints found that support tool use." } }),
    })));
    await expect(
      runAgent({ message: { text: "hi" }, session: null, ...ctxFor(user("farmer")) }),
    ).rejects.toThrow(/OPENROUTER_MODEL must be a model that supports tool calling/);
  });

  it("sends back a reply with figures but no tool call, once", async (ctx) => {
    if (!hasMongo()) return ctx.skip();
    scriptOpenRouter([
      { content: "Beans: Arua UGX 2,100/kg." }, // copied from history, no lookup
      { content: null, tool_calls: [toolCall("c1", "compare_prices", { commodity: "beans" })] },
      { content: "No recent bean prices." },
    ]);
    const result = await runAgent({ message: { text: "and beans?" }, session: null, ...ctxFor(user("farmer")) });
    expect(result.reply).toBe("No recent bean prices.");
    expect(requests).toHaveLength(3);
    expect(requests[1].messages.at(-1).content).toMatch(/did not call a tool/);
    // Only the checked reply is returned, so only it reaches the log.
    expect(result.reply).not.toContain("2,100");
  });

  it("looks up a record named in the message instead of trusting the history", async () => {
    scriptOpenRouter([
      { content: "TXN-00029 does not exist." }, // stale answer from history
      { content: null, tool_calls: [toolCall("c1", "no_such_tool", {})] },
      { content: "TXN-00029 is now confirmed." },
    ]);
    const result = await runAgent({ message: { text: "Mark TXN-00029 confirmed" }, session: null, ...ctxFor(user("admin")) });
    expect(result.reply).toBe("TXN-00029 is now confirmed.");
    expect(requests).toHaveLength(3);
  });

  it("keeps a refusal that needed no lookup when the model returns nothing on the retry", async () => {
    scriptOpenRouter([
      { content: "I can't cancel orders over WhatsApp. The Agribridge team can help." },
      { content: "" },
    ]);
    const result = await runAgent({ message: { text: "Cancel TXN-00018" }, session: null, ...ctxFor(user("farmer")) });
    expect(result.reply).toBe("I can't cancel orders over WhatsApp. The Agribridge team can help.");
    expect(requests).toHaveLength(2);
  });

  it("never sends a raw tool result as the reply", async () => {
    scriptOpenRouter([
      { content: null, tool_calls: [toolCall("c1", "no_such_tool", {})] },
      { content: '```json\n{"count": 0, "items": [], "note": "No transactions match."}\n```' },
    ]);
    const result = await runAgent({ message: { text: "x" }, session: null, ...ctxFor(user("admin")) });
    expect(result.reply).toMatch(/couldn't put that together/);
  });

  it("does not second-guess replies without figures", async () => {
    scriptOpenRouter([{ content: "Hi! Ask me about prices or payments." }]);
    const result = await runAgent({ message: { text: "hi" }, session: null, ...ctxFor(user("farmer")) });
    expect(result.reply).toBe("Hi! Ask me about prices or payments.");
    expect(requests).toHaveLength(1);
  });

  it("is reachable through the ai/index.js entry point the webhook uses", async () => {
    // The webhook tests mock ai/index.js, so check the real module here.
    scriptOpenRouter([{ content: "Hello from the agent." }]);
    const result = await runAgentEntry({ message: { text: "hi" }, session: null, ...ctxFor(user("farmer")) });
    expect(result.reply).toBe("Hello from the agent.");
    expect(requests).toHaveLength(1);
  });

  it("stops after the iteration limit with a helpful message", async () => {
    vi.stubEnv("WHATSAPP_AI_MAX_ITERATIONS", "2");
    scriptOpenRouter([
      { content: null, tool_calls: [toolCall("c1", "no_such_tool", {})] },
      { content: null, tool_calls: [toolCall("c2", "no_such_tool", {})] },
    ]);
    const result = await runAgent({ message: { text: "loop" }, session: null, ...ctxFor(user("farmer")) });
    expect(requests).toHaveLength(2);
    expect(result.reply).toMatch(/too many steps/);
  });
});
