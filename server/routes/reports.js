import express from "express";
import { listReports, getReportById } from "../services/reports.js";
import { handler, actorFromRequest } from "../lib/routeAdapter.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requirePermission } from "../lib/permissions.js";

// Needs a signed-in user allowed to view reports (see lib/permissions.js).
const router = express.Router();
const canRead = [requireAuth, requirePermission("reports", "read")];

router.get(
  "/",
  ...canRead,
  handler((req) => listReports(req.query, actorFromRequest(req))),
);

router.get(
  "/:id",
  ...canRead,
  handler((req) => getReportById(req.params, actorFromRequest(req))),
);

export default router;
