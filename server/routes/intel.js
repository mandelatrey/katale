import express from "express";
import { getNetworkIntel, getFreshness, confirmPriceReport } from "../services/intel.js";
import { handler, actorFromRequest } from "../lib/routeAdapter.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";

const router = express.Router();

// Stored weather and price intel. Coordinators are scoped to their own
// networks by the service; confirming reports is for the team only.
router.use(requireAuth, requireRole("admin", "staff", "coordinator"));

router.get("/networks/:id", handler((req) => getNetworkIntel(req.params, actorFromRequest(req))));
router.get("/freshness", handler(() => getFreshness()));
router.post(
  "/reports/:id/confirm",
  requireRole("admin", "staff"),
  handler((req) => confirmPriceReport(req.params.id, actorFromRequest(req))),
);

export default router;
