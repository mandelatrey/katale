import express from "express";
import {
  listStatements,
  getStatementById,
} from "../services/statements.js";
import { handler, actorFromRequest } from "../lib/routeAdapter.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requirePermission } from "../lib/permissions.js";

// Needs a signed-in user allowed to view statements (see lib/permissions.js).
const router = express.Router();
const canRead = [requireAuth, requirePermission("statements", "read")];

router.get(
  "/",
  ...canRead,
  handler((req) => listStatements(req.query, actorFromRequest(req))),
);

router.get(
  "/:id",
  ...canRead,
  handler((req) => getStatementById(req.params, actorFromRequest(req))),
);

export default router;
