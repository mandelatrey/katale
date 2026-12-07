import express from "express";
import {
  listPayments,
  getPaymentStats,
  getPaymentById,
  updatePaymentStatus,
} from "../services/payments.js";
import { handler, actorFromRequest } from "../lib/routeAdapter.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { denyRole } from "../middleware/requireRole.js";

const router = express.Router();

router.get(
  "/",
  handler((req) => listPayments(req.query, actorFromRequest(req))),
);

router.get(
  "/stats",
  handler((req) => getPaymentStats({}, actorFromRequest(req))),
);

router.get(
  "/:id",
  handler((req) => getPaymentById(req.params, actorFromRequest(req))),
);

router.put(
  "/:id",
  requireAuth,
  denyRole("coordinator"),
  handler((req) =>
    updatePaymentStatus(
      { id: req.params.id, status: req.body.status },
      actorFromRequest(req),
    ),
  ),
);

export default router;
