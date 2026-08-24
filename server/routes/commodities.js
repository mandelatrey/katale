import express from "express";
import Commodity from "../models/Commodity.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { handler } from "../lib/routeAdapter.js";
import { badRequest, forbidden, HttpError } from "../lib/errors.js";

const router = express.Router();

// GET /api/commodities — public list of active commodities, used by the client
// to populate the commodity picker on load.
router.get(
  "/",
  handler(async () => {
    const commodities = await Commodity.find({ active: true })
      .sort({ createdAt: 1 })
      .lean();
    return commodities;
  }),
);

// Slugify a label to a stable key: lowercase, non-alphanumerics → `_`, collapse
// runs, trim leading/trailing underscores.
function slugify(input) {
  return String(input)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// POST /api/commodities — create a new commodity. Restricted to admins or
// staff/broker users with the `canManageCommodities` permission.
router.post(
  "/",
  requireAuth,
  handler(async (req) => {
    const { role, permissions } = req.user;
    if (role !== "admin" && !permissions?.canManageCommodities) {
      throw forbidden("You don't have permission to add commodities");
    }

    const { label } = req.body;
    if (!label?.trim()) throw badRequest("label is required");

    const key = req.body.key?.trim().toLowerCase() || slugify(label);
    if (!key || !/^[a-z0-9_]+$/.test(key)) {
      throw badRequest("key must contain only lowercase letters, numbers, and underscores");
    }

    const exists = await Commodity.findOne({ key });
    if (exists) throw badRequest(`Commodity "${key}" already exists`);

    const commodity = await Commodity.create({
      key,
      label: label.trim(),
      createdBy: req.user._id,
    });
    return commodity.toObject();
  }),
);

export default router;
