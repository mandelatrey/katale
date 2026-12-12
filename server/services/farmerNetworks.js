import FarmerNetwork from "../models/FarmerNetwork.js";
import User from "../models/User.js";
import { parse } from "../lib/validate.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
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
//
// Farmer coordinators (role "coordinator") also use them, limited to the
// networks they are linked to: a coordinator is linked to a network when
// their account's phone number is the network's contact person or one of its
// farmers. Within those networks they can manage farmers and update crops,
// harvest dates and notes, but cannot create, delete or rename networks or
// change the contact person. The route layer limits roles; the scoping below
// limits which networks a coordinator can reach.

const DAY_MS = 24 * 60 * 60 * 1000;

const isCoordinator = (actor) => actor?.role === "coordinator";

// Extra Mongo filter restricting a query to the networks the actor may see.
function scopeFilter(actor) {
  if (!isCoordinator(actor)) return {};
  const phone = actor.phoneE164;
  // No phone on the account means nothing can be linked to it.
  if (!phone) return { _id: { $exists: false } };
  return { $or: [{ "contact.phoneE164": phone }, { "members.phoneE164": phone }] };
}

const scoped = (filter, actor) => {
  const scope = scopeFilter(actor);
  return Object.keys(scope).length ? { $and: [filter, scope] } : filter;
};

function assertTeam(actor, action) {
  if (isCoordinator(actor)) {
    throw forbidden(`Only the Agribridge team can ${action}`);
  }
}

// Mark the contact person and farmers whose phone belongs to an active
// Agribridge account (a farmer coordinator, or a farmer who joined), and list
// the network's coordinators. linkedUser.role tells the two apart.
async function annotateLinks(networks) {
  const list = Array.isArray(networks) ? networks : [networks];
  const phones = new Set();
  for (const n of list) {
    if (n?.contact?.phoneE164) phones.add(n.contact.phoneE164);
    for (const m of n?.members || []) if (m.phoneE164) phones.add(m.phoneE164);
  }
  const accounts = phones.size
    ? await User.find(
        {
          role: { $in: ["coordinator", "farmer"] },
          active: true,
          blocked: { $ne: true },
          phoneE164: { $in: [...phones] },
        },
        "name phoneE164 role",
      ).lean()
    : [];
  const byPhone = new Map(
    accounts.map((u) => [u.phoneE164, { _id: u._id, name: u.name, role: u.role }]),
  );

  for (const n of list) {
    if (!n) continue;
    const coordinators = new Map();
    const link = (phone) => {
      const user = phone && byPhone.get(phone);
      if (user?.role === "coordinator") {
        coordinators.set(String(user._id), { _id: user._id, name: user.name });
      }
      return user || undefined;
    };
    if (n.contact) n.contact.linkedUser = link(n.contact.phoneE164);
    n.members = (n.members || []).map((m) => ({ ...m, linkedUser: link(m.phoneE164) }));
    n.coordinators = [...coordinators.values()];
  }
  return networks;
}

/**
 * Networks that list this phone number as a farmer or as the contact person.
 * Used to greet people who join on WhatsApp with the groups they belong to.
 * @returns {Promise<{ _id: any, name: string }[]>}
 */
export async function networksForPhone(phoneE164) {
  if (!phoneE164) return [];
  return FarmerNetwork.find(
    { $or: [{ "members.phoneE164": phoneE164 }, { "contact.phoneE164": phoneE164 }] },
    "name",
  )
    .sort({ name: 1 })
    .lean();
}

const withAddedBy = (member, actor) => ({
  ...member,
  addedBy: actor?.userId || undefined,
});

const findPopulated = async (id) =>
  annotateLinks(await FarmerNetwork.findById(id).populate("createdBy", "name").lean());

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

export async function listFarmerNetworks(params = {}, actor) {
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

  const networks = await FarmerNetwork.find(scoped(filter, actor))
    .populate("createdBy", "name")
    .sort({ updatedAt: -1 })
    .limit(limit)
    .skip(skip)
    .lean();
  return annotateLinks(networks);
}

export async function getFarmerNetworkById(params, actor) {
  const { id } = parse(farmerNetworkIdSchema, params, "farmer network id");
  const network = await FarmerNetwork.findOne(scoped({ _id: id }, actor))
    .populate("createdBy", "name")
    .lean();
  if (!network) throw notFound("Farmer network not found");
  return annotateLinks(network);
}

// Load just enough of a network to check members, within the actor's scope.
async function loadForMembers(id, actor) {
  const network = await FarmerNetwork.findOne(
    scoped({ _id: id }, actor),
    "members._id members.phoneE164",
  ).lean();
  if (!network) throw notFound("Farmer network not found");
  return network;
}

export async function createFarmerNetwork(data, actor) {
  assertTeam(actor, "add farmer networks");
  const input = parse(createFarmerNetworkSchema, data, "farmer network");
  const network = await FarmerNetwork.create({
    ...input,
    crops: sortCrops(input.crops),
    members: input.members.map((m) => withAddedBy(m, actor)),
    createdBy: actor?.userId || undefined,
    updatedBy: actor?.userId || undefined,
  });
  return annotateLinks(network.toObject());
}

export async function updateFarmerNetwork(data, actor) {
  const { id, ...fields } = parse(
    updateFarmerNetworkSchema,
    data,
    "farmer network update",
  );
  if (isCoordinator(actor)) {
    const restricted = ["name", "location", "contact"].filter((k) => fields[k] !== undefined);
    if (restricted.length) {
      throw forbidden(
        "Farmer coordinators can update crops, harvest dates and notes; " +
          "ask the Agribridge team to change the name, location or contact person",
      );
    }
  }
  const update = { updatedBy: actor?.userId || undefined };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) update[key] = value;
  }
  if (update.crops) update.crops = sortCrops(update.crops);

  // Optional text fields cleared in the form arrive as undefined; when the
  // caller sends the key explicitly we unset the stored value.
  const unset = {};
  if ("notes" in data && fields.notes === undefined) unset.notes = 1;

  const network = await FarmerNetwork.findOneAndUpdate(
    scoped({ _id: id }, actor),
    { $set: update, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { new: true, runValidators: true },
  )
    .populate("createdBy", "name")
    .lean();
  if (!network) throw notFound("Farmer network not found");
  return annotateLinks(network);
}

export async function deleteFarmerNetwork(params, actor) {
  assertTeam(actor, "remove farmer networks");
  const { id } = parse(farmerNetworkIdSchema, params, "farmer network id");
  const network = await FarmerNetwork.findByIdAndDelete(id);
  if (!network) throw notFound("Farmer network not found");
  return { deleted: true };
}

// ── Members ────────────────────────────────────────────────────────────────

export async function addFarmerNetworkMembers(data, actor) {
  const { id, members } = parse(addMembersSchema, data, "farmers");
  const network = await loadForMembers(id, actor);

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

  const network = await loadForMembers(id, actor);
  const current = network.members.find((m) => String(m._id) === memberId);
  if (!current) throw notFound("Farmer not found in this network");
  // A coordinator changing their own phone would cut their own access.
  if (
    isCoordinator(actor) &&
    current.phoneE164 === actor.phoneE164 &&
    phoneE164 !== actor.phoneE164
  ) {
    throw forbidden("You can't change your own phone number here; ask the Agribridge team");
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
  const network = await loadForMembers(id, actor);
  const current = network.members.find((m) => String(m._id) === memberId);
  if (!current) throw notFound("Farmer not found in this network");
  if (isCoordinator(actor) && current.phoneE164 === actor.phoneE164) {
    throw forbidden("You can't remove yourself from a network; ask the Agribridge team");
  }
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
