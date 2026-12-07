import Transaction from "../models/Transaction.js";
import Payment from "../models/Payment.js";
import User from "../models/User.js";
import { parse } from "../lib/validate.js";
import { nextSeq } from '../lib/sequence.js';
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import {
  listTransactionsSchema,
  createTransactionSchema,
  updateTransactionSchema,
  transactionIdSchema,
} from "./schemas/transactions.js";

// Resolve one side of a transaction (buyer or seller) into { name, userId }.
//
// - Company side: look up the team member by userId and use their name +
//   _id directly. No user created — the team member already exists.
// - External side: if a name + phone are provided, upsert by phone (link to
//   existing user or create a new farmer). If only a name is provided, save
//   it as free text with no linked user — the row shows as "unlinked" in
//   the UI so a team member can complete it later.
async function resolveParty({ party, userId, name, phone, location }, side) {
  const trimmedName = name?.trim();

  if (party === "company") {
    if (!userId) throw badRequest(`${side}UserId is required for company party`);
    const teamMember = await User.findById(userId).lean();
    if (!teamMember) throw badRequest(`${side} team member not found`);
    if (!["staff", "admin"].includes(teamMember.role)) {
      throw badRequest(`${side} team member must be staff or admin`);
    }
    return { name: teamMember.name, userId: teamMember._id };
  }

  // External (default)
  if (trimmedName && phone) {
    const existing = await User.findOne({ phoneE164: phone });
    if (existing) {
      // Backfill missing location on an existing user when the operator
      // supplies one — otherwise leave the record alone.
      if (location && !existing.location) {
        await User.updateOne({ _id: existing._id }, { $set: { location: location.trim() } });
      }
      return { name: existing.name || trimmedName, userId: existing._id };
    }
    const created = await User.create({
      name: trimmedName,
      phoneE164: phone,
      role: "farmer",
      location: location?.trim() || undefined,
      phoneVerified: false,
      active: true,
    });
    return { name: created.name, userId: created._id };
  }

  // Only name (or nothing) — no user link.
  return { name: trimmedName || undefined, userId: undefined };
}

const POPULATE_OPTS = [
  { path: "fromMarket", select: "name district" },
  { path: "toMarket", select: "name district" },
  { path: "buyerUser", select: "name phoneE164 role location" },
  { path: "sellerUser", select: "name phoneE164 role location" },
  { path: "createdBy", select: "name role" },
];

export async function listTransactions(params = {}, _actor) {
  const { commodity, status, type, limit, skip } = parse(
    listTransactionsSchema,
    params,
    "transaction filter",
  );
  const filter = {};
  if (commodity) filter.commodity = commodity;
  if (status) filter.status = status;
  if (type) filter.type = type;
  return Transaction.find(filter)
    .populate(POPULATE_OPTS)
    .sort({ date: -1 })
    .limit(limit)
    .skip(skip);
}

export async function getTransactionStats(_params = {}, _actor) {
  const stats = await Transaction.aggregate([
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        totalVolume: { $sum: "$quantity" },
        totalValue: { $sum: "$totalAmount" },
        pending: {
          $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
        },
        delivered: {
          $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] },
        },
      },
    },
  ]);
  return (
    stats[0] || {
      total: 0,
      totalVolume: 0,
      totalValue: 0,
      pending: 0,
      delivered: 0,
    }
  );
}

// Buy orders that are still open: what Agribridge is sourcing right now.
// "in_transit" and "delivered" orders are already sourced, so they don't
// count. Totals per commodity only — no prices, buyers or sellers, since
// any registered WhatsApp sender may see this.
const OPEN_BUY_STATUSES = ["pending", "confirmed"];

export async function listSourcingDemand(_params = {}, _actor) {
  return Transaction.aggregate([
    { $match: { type: "buy", status: { $in: OPEN_BUY_STATUSES } } },
    {
      $group: {
        _id: "$commodity",
        quantity: { $sum: "$quantity" },
        orders: { $sum: 1 },
      },
    },
    { $match: { quantity: { $gt: 0 } } },
    { $lookup: { from: "commodities", localField: "_id", foreignField: "key", as: "info" } },
    {
      $project: {
        _id: 0,
        commodity: "$_id",
        label: { $ifNull: [{ $first: "$info.label" }, "$_id"] },
        quantity: 1,
        orders: 1,
      },
    },
    { $sort: { quantity: -1, commodity: 1 } },
  ]);
}

export async function getTransactionById(params, _actor) {
  const { id } = parse(transactionIdSchema, params, "transaction id");
  const txn = await Transaction.findById(id).populate([
    { path: "fromMarket", select: "name district region" },
    { path: "toMarket", select: "name district region" },
    { path: "buyerUser", select: "name phoneE164 role location" },
    { path: "sellerUser", select: "name phoneE164 role location" },
    { path: "createdBy", select: "name role" },
  ]);
  if (!txn) throw notFound("Transaction not found");
  return txn;
}

export async function createTransaction(data, actor) {
  const body = parse(createTransactionSchema, data, "transaction");
  const totalAmount = Math.round(body.quantity * body.unitPrice);

  // Only admins may attach a team member other than themselves as the
  // company party. Staff/broker are limited to attaching their own userId.
  const enforceCompanyAssignment = (party, userId, side) => {
    if (party !== "company" || !userId) return;
    if (!actor?.userId) throw forbidden(`sign in required to attach a ${side} team member`);
    if (actor.role !== "admin" && String(userId) !== String(actor.userId)) {
      throw forbidden(`only admins can attach another team member as ${side}`);
    }
  };
  enforceCompanyAssignment(body.buyerParty, body.buyerUserId, "buyer");
  enforceCompanyAssignment(body.sellerParty, body.sellerUserId, "seller");

  const seq = await nextSeq("transaction");
  const transactionId = `TXN-${String(seq).padStart(5, "0")}`;

  const buyerResolved = await resolveParty({
    party: body.buyerParty || "external",
    userId: body.buyerUserId,
    name: body.buyer,
    phone: body.buyerPhone,
    location: body.buyerLocation,
  }, "buyer");

  const sellerResolved = await resolveParty({
    party: body.sellerParty || "external",
    userId: body.sellerUserId,
    name: body.seller,
    phone: body.sellerPhone,
    location: body.sellerLocation,
  }, "seller");

  const txn = await Transaction.create({
    transactionId,
    type: body.type,
    commodity: body.commodity,
    quantity: body.quantity,
    unitPrice: body.unitPrice,
    totalAmount,
    date: body.date,
    currency: body.currency,
    fromMarket: body.fromMarket,
    toMarket: body.toMarket,
    buyer: buyerResolved.name,
    seller: sellerResolved.name,
    buyerUser: buyerResolved.userId,
    sellerUser: sellerResolved.userId,
    status: body.status || "pending",
    notes: body.notes,
    createdBy: actor?.userId || undefined,
  });

  if (body.paymentMethod) {
    try {
      const paySeq = await nextSeq("payment");
      await Payment.create({
        paymentId: `PAY-${String(paySeq).padStart(5, "0")}`,
        transaction: txn._id,
        amount: totalAmount,
        date: body.date,
        currency: body.currency,
        method: body.paymentMethod,
        provider: body.paymentProvider || null,
        status: "pending",
        paidBy: body.paymentPaidBy || buyerResolved.name || undefined,
        paidTo: body.paymentPaidTo || sellerResolved.name || undefined,
        reference: `REF${Math.floor(Math.random() * 900000) + 100000}`,
      });
    } catch (err) {
      // Best-effort: transaction is already committed. Log and roll it back
      // manually so the client isn't left with an orphan Transaction.
      console.error("[transactions] payment create failed, rolling back txn", err);
      await Transaction.deleteOne({ _id: txn._id });
      throw err;
    }
  }

  return Transaction.findById(txn._id).populate(POPULATE_OPTS);
}


export async function deleteTransaction(params, _actor) {
  const { id } = parse(transactionIdSchema, params, "transaction id");
  const txn = await Transaction.findByIdAndDelete(id);
  if (!txn) throw notFound("Transaction not found");
  await Payment.deleteMany({ transaction: id });
  return { ok: true };
}

export async function updateTransaction({ id, ...data }, actor) {
  const { id: tid } = parse(transactionIdSchema, { id }, "transaction id");
  const update = parse(updateTransactionSchema, data, "transaction update");

  if (update.date && actor?.role !== "admin") {
    throw forbidden("only admins can change a transaction date");
  }

  // Zod lets callers pass null to clear a ref; mongoose wants undefined.
  const clean = {};
  for (const [k, v] of Object.entries(update)) clean[k] = v ?? undefined;

  const txn = await Transaction.findByIdAndUpdate(tid, clean, {
    new: true,
  }).populate(POPULATE_OPTS);
  if (!txn) throw notFound("Transaction not found");
  return txn;
}
