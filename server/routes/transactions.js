import express from "express";
import {
  listTransactions,
  getTransactionStats,
  getTransactionById,
  createTransaction,
  updateTransaction,
  deleteTransaction,
} from "../services/transactions.js";
import { handler, actorFromRequest } from "../lib/routeAdapter.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requirePermission } from "../lib/permissions.js";

// Every route needs a signed-in user with the matching permission
// (see lib/permissions.js): View to read, Change to edit or delete.
const router = express.Router();
const canRead = [requireAuth, requirePermission("transactions", "read")];

router.get(
  "/",
  ...canRead,
  handler((req) => listTransactions(req.query, actorFromRequest(req))),
);

router.get(
  "/stats",
  ...canRead,
  handler((req) => getTransactionStats({}, actorFromRequest(req))),
);

router.get(
  "/:id",
  ...canRead,
  handler((req) => getTransactionById(req.params, actorFromRequest(req))),
);

router.post(
  "/",
  requireAuth,
  requirePermission("transactions", "create"),
  handler(async (req, res) => {
    const txn = await createTransaction(req.body, actorFromRequest(req));
    res.status(201).json(txn);
  }),
);

router.put(
  "/:id",
  requireAuth,
  requirePermission("transactions", "write"),
  handler((req) =>
    updateTransaction(
      { id: req.params.id, ...req.body },
      actorFromRequest(req),
    ),
  ),
);

router.delete(
  "/:id",
  requireAuth,
  requirePermission("transactions", "write"),
  handler((req) => deleteTransaction({ id: req.params.id }, actorFromRequest(req))),
);

export default router;
