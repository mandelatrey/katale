import FarmerNetwork from "../models/FarmerNetwork.js";
import { parse } from "../lib/validate.js";
import { badRequest, notFound } from "../lib/errors.js";
import {
  createFarmerNetworkSchema,
  updateFarmerNetworkSchema,
  farmerNetworkIdSchema,
  listFarmerNetworksSchema,
  addMembersSchema,
  updateMemberSchema,
  memberIdSchema,
  MAX_MEMBERS,
} from "./schemas/farmerNetworks.js";

// Farmer networks are recorded by the team (admin / staff) to track which
// groups grow what, when their harvests will be ready, and who to call.
// Access is enforced at the route layer; services trust the actor they get.

const DAY_MS = 24 * 60 * 60 * 1000;

const withAddedBy = (member, actor) => ({
  ...member,
  addedBy: actor?.userId || undefined,
});

const findPopulated = (id) =>
  FarmerNetwork.findById(id).populate("createdBy", "name").lean();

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
      { "members.name": rx },
      { "members.phoneE164": rx },
      { "members.village": rx },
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
    members: input.members.map((m) => withAddedBy(m, actor)),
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

// ── Members ────────────────────────────────────────────────────────────────

export async function addFarmerNetworkMembers(data, actor) {
  const { id, members } = parse(addMembersSchema, data, "farmers");
  const network = await FarmerNetwork.findById(id, "members.phoneE164").lean();
  if (!network) throw notFound("Farmer network not found");

  if (network.members.length + members.length > MAX_MEMBERS) {
    throw badRequest(`A network can hold at most ${MAX_MEMBERS} farmers`);
  }
  const existing = new Set(network.members.map((m) => m.phoneE164).filter(Boolean));
  const dupes = members.filter((m) => m.phoneE164 && existing.has(m.phoneE164));
  if (dupes.length) {
    throw badRequest(
      `Already in this network: ${dupes.map((m) => `${m.name} (${m.phoneE164})`).join(", ")}`,
    );
  }

  // Guard against a concurrent add of the same phone between the check above
  // and this write.
  const phones = members.map((m) => m.phoneE164).filter(Boolean);
  const res = await FarmerNetwork.updateOne(
    { _id: id, ...(phones.length ? { "members.phoneE164": { $nin: phones } } : {}) },
    {
      $push: { members: { $each: members.map((m) => withAddedBy(m, actor)) } },
      $set: { updatedBy: actor?.userId || undefined },
    },
    { runValidators: true },
  );
  if (!res.matchedCount) throw badRequest("One of these phone numbers was just added to this network");
  return findPopulated(id);
}

export async function updateFarmerNetworkMember(data, actor) {
  const { id, memberId, name, phoneE164, village } = parse(
    updateMemberSchema,
    data,
    "farmer",
  );

  const network = await FarmerNetwork.findById(id, "members._id members.phoneE164").lean();
  if (!network) throw notFound("Farmer network not found");
  if (!network.members.some((m) => String(m._id) === memberId)) {
    throw notFound("Farmer not found in this network");
  }
  if (
    phoneE164 &&
    network.members.some((m) => m.phoneE164 === phoneE164 && String(m._id) !== memberId)
  ) {
    throw badRequest(`${phoneE164} is already listed for another farmer in this network`);
  }

  const set = { "members.$.name": name, updatedBy: actor?.userId || undefined };
  const unset = {};
  if (phoneE164) set["members.$.phoneE164"] = phoneE164;
  else unset["members.$.phoneE164"] = 1;
  if (village) set["members.$.village"] = village;
  else unset["members.$.village"] = 1;

  const res = await FarmerNetwork.updateOne(
    { _id: id, "members._id": memberId },
    { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { runValidators: true },
  );
  if (!res.matchedCount) throw notFound("Farmer not found in this network");
  return findPopulated(id);
}

export async function removeFarmerNetworkMember(params, actor) {
  const { id, memberId } = parse(memberIdSchema, params, "farmer id");
  const res = await FarmerNetwork.updateOne(
    { _id: id, "members._id": memberId },
    {
      $pull: { members: { _id: memberId } },
      $set: { updatedBy: actor?.userId || undefined },
    },
  );
  if (!res.matchedCount) {
    const exists = await FarmerNetwork.exists({ _id: id });
    throw notFound(exists ? "Farmer not found in this network" : "Farmer network not found");
  }
  return findPopulated(id);
}
