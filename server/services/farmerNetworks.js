import FarmerNetwork from "../models/FarmerNetwork.js";
import { parse } from "../lib/validate.js";
import { notFound } from "../lib/errors.js";
import {
  createFarmerNetworkSchema,
  updateFarmerNetworkSchema,
  farmerNetworkIdSchema,
  listFarmerNetworksSchema,
} from "./schemas/farmerNetworks.js";

// Farmer networks are recorded by the team (admin / staff) to track which
// groups grow what, when their harvests will be ready, and who to call.
// Access is enforced at the route layer; services trust the actor they get.

const DAY_MS = 24 * 60 * 60 * 1000;

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function startOfToday() {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

// Keep crops in harvest order: dated crops soonest first, undated last.
function sortCrops(crops = []) {
  return [...crops].sort((a, b) => {
    if (!a.readyDate && !b.readyDate) return 0;
    if (!a.readyDate) return 1;
    if (!b.readyDate) return -1;
    return new Date(a.readyDate) - new Date(b.readyDate);
  });
}

export async function listFarmerNetworks(params = {}, _actor) {
  const { q, crop, readyWithinDays, limit, skip } = parse(
    listFarmerNetworksSchema,
    params,
    "farmer network filter",
  );

  const filter = {};
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    filter.$or = [
      { name: rx },
      { location: rx },
      { "contact.name": rx },
      { "crops.crop": rx },
    ];
  }

  // crop and readyWithinDays must match the same crop entry, so combine them
  // with $elemMatch rather than two independent conditions.
  const cropMatch = {};
  if (crop) cropMatch.crop = new RegExp(`^${escapeRegex(crop)}$`, "i");
  if (readyWithinDays) {
    const from = startOfToday();
    cropMatch.readyDate = {
      $gte: from,
      $lt: new Date(from.getTime() + (readyWithinDays + 1) * DAY_MS),
    };
  }
  if (Object.keys(cropMatch).length) {
    filter.crops = { $elemMatch: cropMatch };
  }

  return FarmerNetwork.find(filter)
    .populate("createdBy", "name")
    .sort({ updatedAt: -1 })
    .limit(limit)
    .skip(skip)
    .lean();
}

export async function getFarmerNetworkById(params, _actor) {
  const { id } = parse(farmerNetworkIdSchema, params, "farmer network id");
  const network = await FarmerNetwork.findById(id)
    .populate("createdBy", "name")
    .lean();
  if (!network) throw notFound("Farmer network not found");
  return network;
}

export async function createFarmerNetwork(data, actor) {
  const input = parse(createFarmerNetworkSchema, data, "farmer network");
  const network = await FarmerNetwork.create({
    ...input,
    crops: sortCrops(input.crops),
    createdBy: actor?.userId || undefined,
    updatedBy: actor?.userId || undefined,
  });
  return network.toObject();
}

export async function updateFarmerNetwork(data, actor) {
  const { id, ...fields } = parse(
    updateFarmerNetworkSchema,
    data,
    "farmer network update",
  );
  const update = { updatedBy: actor?.userId || undefined };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) update[key] = value;
  }
  if (update.crops) update.crops = sortCrops(update.crops);

  // Optional text fields cleared in the form arrive as undefined; when the
  // caller sends the key explicitly we unset the stored value.
  const unset = {};
  if ("notes" in data && fields.notes === undefined) unset.notes = 1;

  const network = await FarmerNetwork.findByIdAndUpdate(
    id,
    { $set: update, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { new: true, runValidators: true },
  ).lean();
  if (!network) throw notFound("Farmer network not found");
  return network;
}

export async function deleteFarmerNetwork(params, _actor) {
  const { id } = parse(farmerNetworkIdSchema, params, "farmer network id");
  const network = await FarmerNetwork.findByIdAndDelete(id);
  if (!network) throw notFound("Farmer network not found");
  return { deleted: true };
}
