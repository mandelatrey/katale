import express from "express";
import {
  listFarmerNetworks,
  getFarmerNetworkById,
  createFarmerNetwork,
  updateFarmerNetwork,
  deleteFarmerNetwork,
} from "../services/farmerNetworks.js";
import { handler, actorFromRequest } from "../lib/routeAdapter.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";

const router = express.Router();

// Farmer networks hold contact details for group representatives, so the
// whole resource is limited to the team (admins and staff).
router.use(requireAuth, requireRole("admin", "staff"));

router.get(
  "/",
  handler((req) => listFarmerNetworks(req.query, actorFromRequest(req))),
);

router.get(
  "/:id",
  handler((req) => getFarmerNetworkById(req.params, actorFromRequest(req))),
);

router.post(
  "/",
  handler(async (req, res) => {
    const network = await createFarmerNetwork(req.body, actorFromRequest(req));
    res.status(201).json(network);
  }),
);

router.put(
  "/:id",
  handler((req) =>
    updateFarmerNetwork(
      { ...req.body, id: req.params.id },
      actorFromRequest(req),
    ),
  ),
);

router.delete(
  "/:id",
  handler((req) => deleteFarmerNetwork(req.params, actorFromRequest(req))),
);

export default router;
