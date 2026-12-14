import express from "express";
import {
  listPayments,
  getPaymentStats,
  getPaymentById,
  updatePaymentStatus,
} from "../services/payments.js";
import { handler, actorFromRequest } from "../lib/routeAdapter.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requirePermission } from "../lib/permissions.js";

// Every route needs a signed-in user with the matching permission
// (see lib/permissions.js): View to read, Change to update a status.
const router = express.Router();
const canRead = [requireAuth, requirePermission("payments", "read")];

router.get(
  "/",
  ...canRead,
  handler((req) => listPayments(req.query, actorFromRequest(req))),
);

router.get(
  "/stats",
  ...canRead,
  handler((req) => getPaymentStats({}, actorFromRequest(req))),
);

router.get(
  "/:id",
  ...canRead,
  handler((req) => getPaymentById(req.params, actorFromRequest(req))),
);

router.put(
  "/:id",
  requireAuth,
  requirePermission("payments", "write"),
  handler((req) =>
    updatePaymentStatus(
      { id: req.params.id, status: req.body.status },
      actorFromRequest(req),
    ),
  ),
);

export default router;
