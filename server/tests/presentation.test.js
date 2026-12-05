// Readable output: tool results shaped for the model, model text cleaned
// for WhatsApp, and the keyword router's fallback replies.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { presentToolResult, fmtMoney, fmtDate } from "../ai/present.js";
import { toWhatsAppText } from "../whatsapp/textFormat.js";
import { formatReply } from "../whatsapp/formatter.js";

const oid = () => new mongoose.Types.ObjectId();

describe("presentToolResult", () => {
  it("shapes payments with formatted money, words for enums and a readable date", () => {
    const out = presentToolResult("list_payments", [
      {
        _id: oid(),
        __v: 0,
        paymentId: "PAY-00029",
        amount: 5896800,
        currency: "UGX",
        method: "bank_transfer",
        status: "pending",
        paidBy: "Kato Farms",
        date: new Date("2026-12-03T09:00:00Z"),
        transaction: { _id: oid(), transactionId: "TXN-00029", commodity: "maize", quantity: 4914 },
      },
    ]);
    expect(out).toEqual({
      count: 1,
      items: [
        {
          reference: "TXN-00029",
          payment_id: "PAY-00029",
          amount: "UGX 5,896,800",
          status: "pending",
          method: "bank transfer",
          paid_by: "Kato Farms",
          commodity: "maize",
          quantity: "4,914 kg",
          date: "3 Dec 2026",
        },
      ],
    });
  });

  it("keeps the transaction id for follow-up calls and names markets and people", () => {
    const id = oid();
    const out = presentToolResult("list_transactions", [
      {
        _id: id,
        transactionId: "TXN-00001",
        type: "sell",
        commodity: "beans",
        quantity: 1200,
        unitPrice: 3000,
        totalAmount: 3600000,
        status: "in_transit",
        fromMarket: { _id: oid(), name: "Owino", district: "Kampala" },
        sellerUser: { _id: oid(), name: "Amina", phoneE164: "+256700000001" },
        date: new Date("2026-12-01T09:00:00Z"),
      },
    ]);
    expect(out.items[0]).toEqual({
      id: id.toString(),
      reference: "TXN-00001",
      type: "sell",
      commodity: "beans",
      quantity: "1,200 kg",
      unit_price: "UGX 3,000/kg",
      total: "UGX 3,600,000",
      status: "in transit",
      from_market: "Owino, Kampala",
      seller: "Amina",
      date: "1 Dec 2026",
    });
    // Phone numbers of linked users never reach the model.
    expect(JSON.stringify(out)).not.toContain("+2567");
  });

  it("says when a list is empty", () => {
    expect(presentToolResult("list_payments", [])).toEqual({ count: 0, items: [], note: "No payments match." });
  });

  it("formats prices per unit with the market", () => {
    const out = presentToolResult("list_latest_prices", [
      { commodity: "rice", price: 4500, unit: "kg", currency: "UGX", priceType: "retail", marketInfo: { _id: oid(), name: "Nakasero", district: "Kampala" } },
    ]);
    expect(out.items[0]).toMatchObject({ commodity: "rice", market: "Nakasero", price: "UGX 4,500/kg" });
  });

  it("strips Mongo internals from tools without a presenter", () => {
    const id = oid();
    expect(presentToolResult("future_tool", [{ _id: id, __v: 3, name: "x" }])).toEqual([{ id: id.toString(), name: "x" }]);
  });

  it("formats money and dates in one shape", () => {
    expect(fmtMoney(184000)).toBe("UGX 184,000");
    expect(fmtMoney(null)).toBe("UGX —");
    // Late evening UTC is already the next day in Kampala (UTC+3).
    expect(fmtDate("2026-12-04T22:30:00Z")).toBe("5 Dec 2026");
  });
});

describe("toWhatsAppText", () => {
  it("converts Markdown headings, bold and bullets", () => {
    expect(toWhatsAppText("## Payments\n* **TXN-1**: UGX 5\n- __TXN-2__: UGX 6")).toBe(
      "*Payments*\n• *TXN-1*: UGX 5\n• *TXN-2*: UGX 6",
    );
  });

  it("leaves WhatsApp formatting alone", () => {
    const text = "*Pending payments* (2):\n• TXN-00029 — UGX 5,896,800, bank transfer";
    expect(toWhatsAppText(text)).toBe(text);
  });

  it("turns tables into bullet lines", () => {
    const table = "| Ref | Amount |\n|-----|--------|\n| TXN-1 | UGX 5 |";
    expect(toWhatsAppText(table)).toBe("• Ref — Amount\n• TXN-1 — UGX 5");
  });

  it("removes reasoning blocks and links brackets", () => {
    expect(toWhatsAppText("<think>let me see</think>See [the app](https://x.io).")).toBe("See the app (https://x.io).");
  });

  it("cuts long replies at a line break", () => {
    const long = Array.from({ length: 100 }, (_, i) => `• line ${i} with some padding text`).join("\n");
    const out = toWhatsAppText(long, { maxChars: 200 });
    expect(out.length).toBeLessThanOrEqual(202);
    expect(out.endsWith("\n…")).toBe(true);
    expect(out.split("\n").slice(0, -1).every((l) => /^• line \d+ with some padding text$/.test(l))).toBe(true);
  });
});

describe("router fallback replies", () => {
  it("lists pending payments with who, what and how in plain words", () => {
    const out = formatReply({
      kind: "list_pending_payments",
      payments: [
        {
          paymentId: "PAY-1",
          amount: 5896800,
          currency: "UGX",
          method: "bank_transfer",
          paidBy: "Kato Farms",
          date: new Date("2026-12-03T09:00:00Z"),
          transaction: { transactionId: "TXN-00029", commodity: "maize" },
        },
        { paymentId: "PAY-2", amount: 184000, method: "cash" },
      ],
    });
    expect(out).toBe(
      "*Pending payments* (2):\n" +
        "• TXN-00029 — UGX 5,896,800 from Kato Farms (maize), bank transfer, 3 Dec\n" +
        "• PAY-2 — UGX 184,000, cash",
    );
  });

  it("apologises instead of blaming the sender when the AI is down", () => {
    expect(formatReply({ kind: "ai_unavailable" })).toMatch(/^Sorry, I can't answer questions like that right now/);
  });
});
