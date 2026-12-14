// Who may see what through the WhatsApp agent.
//
// The service layer's list functions are not scoped to the caller, so the
// agent's account tools apply these rules before returning anything:
//
//   admin           — everything
//   staff           — payments / transactions / statements only when the
//                     matching permission flag is on (User.permissions)
//   broker, farmer, — only payments and transactions they are linked to;
//   coordinator       no company-wide statements
//
// Market data (prices, markets, reports, insights, what we're sourcing) is
// open to every registered sender.
//
// Changing records over WhatsApp (create, update, cancel a transaction) is
// limited to admins and to staff with permissions.canManageTransactions, the
// same "Change transactions" switch the web API checks (lib/permissions.js).
// Farmers and brokers are read-only on WhatsApp whatever their flags say.

import mongoose from "mongoose";
import Transaction from "../models/Transaction.js";

const STAFF_PERMISSION = {
  payments: "canViewPayments",
  transactions: "canViewTransactions",
  statements: "canViewStatements",
};

/**
 * @param {{ role?: string, permissions?: Record<string, boolean> } | null} user
 * @param {"payments" | "transactions" | "statements"} resource
 * @returns {"all" | "own" | "none"}
 */
export function accessLevel(user, resource) {
  if (!user) return "none";
  if (user.role === "admin") return "all";
  if (user.role === "staff") {
    return user.permissions?.[STAFF_PERMISSION[resource]] ? "all" : "none";
  }
  // Farmers, brokers and coordinators: their own records only. Statements are
  // company-wide, so there is no "own" slice of them.
  return resource === "statements" ? "none" : "own";
}

/** Whether the sender may create or change transactions over WhatsApp. */
export function canManageTransactions(user) {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (user.role === "staff") return !!user.permissions?.canManageTransactions;
  return false;
}

export function notPermittedToChange() {
  const err = new Error(
    "The sender has read-only access on WhatsApp and cannot create or change transactions.",
  );
  err.code = "not_permitted";
  return err;
}

export function notPermitted(what) {
  const err = new Error(`The sender is not permitted to view ${what}.`);
  err.code = "not_permitted";
  return err;
}

/** Mongo filter for transactions the user created or is a party to. */
export function ownTransactionFilter(userId) {
  const id = new mongoose.Types.ObjectId(String(userId));
  return { $or: [{ createdBy: id }, { buyerUser: id }, { sellerUser: id }] };
}

/** Mongo filter for payments the user made, received, or that belong to their transactions. */
export async function ownPaymentFilter(userId) {
  const id = new mongoose.Types.ObjectId(String(userId));
  const txnIds = await Transaction.find(ownTransactionFilter(userId)).distinct("_id");
  return {
    $or: [{ paidByUser: id }, { paidToUser: id }, { transaction: { $in: txnIds } }],
  };
}

/** True if the (possibly populated) transaction involves the user. */
export function ownsTransaction(txn, userId) {
  const uid = String(userId);
  return [txn?.createdBy, txn?.buyerUser, txn?.sellerUser].some(
    (ref) => ref && String(ref._id ?? ref) === uid,
  );
}
