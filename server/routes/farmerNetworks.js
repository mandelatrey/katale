import express from "express";
import {
  listFarmerNetworks,
  getFarmerNetworkById,
  createFarmerNetwork,
  updateFarmerNetwork,
  deleteFarmerNetwork,
  addFarmerNetworkMembers,
  updateFarmerNetworkMember,
  removeFarmerNetworkMember,
} from "../services/farmerNetworks.js";
import { sendNetworkInvites } from "../intel/invites.js";
import { handler, actorFromRequest } from "../lib/routeAdapter.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";

const router = express.Router();

// Farmer networks hold contact details for group representatives, so the
// resource is limited to the team (admins and staff) and to farmer
// coordinators, who the service scopes to their own networks.
router.use(requireAuth, requireRole("admin", "staff", "coordinator"));
const teamOnly = requireRole("admin", "staff");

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
  teamOnly,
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
  teamOnly,
  handler((req) => deleteFarmerNetwork(req.params, actorFromRequest(req))),
);

// Farmers in a network. Each call returns the whole updated network.
router.post(
  "/:id/members",
  handler(async (req, res) => {
    const network = await addFarmerNetworkMembers(
      { members: req.body.members, id: req.params.id },
      actorFromRequest(req),
    );
    res.status(201).json(network);
  }),
);

// Ask members with a phone to opt in to WhatsApp alerts (once each).
router.post(
  "/:id/invites",
  handler((req) => sendNetworkInvites({ networkId: req.params.id, actor: actorFromRequest(req) })),
);

router.put(
  "/:id/members/:memberId",
  handler((req) =>
    updateFarmerNetworkMember(
      { ...req.body, id: req.params.id, memberId: req.params.memberId },
      actorFromRequest(req),
    ),
  ),
);

router.delete(
  "/:id/members/:memberId",
  handler((req) => removeFarmerNetworkMember(req.params, actorFromRequest(req))),
);

export default router;
