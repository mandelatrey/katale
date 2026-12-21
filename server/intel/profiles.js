import Commodity from "../models/Commodity.js";
import FarmerNetwork from "../models/FarmerNetwork.js";
import { resolvePlace } from "./places.js";
import { cropKeyFor, inputsForCrops } from "./cropInputs.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const NEAR_HARVEST_DAYS = 21;

function startOfUtcDay(now) {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

export function networksOfPhone(phoneE164, networks) {
  return networks.filter(
    (n) =>
      n.contact?.phoneE164 === phoneE164 ||
      (n.members ?? []).some((m) => m.phoneE164 && m.phoneE164 === phoneE164),
  );
}

// Free-text location used for a farmer: their own, else the first network's.
export function farmerLocationText(user, networks) {
  return user.location?.trim() || networks[0]?.location?.trim() || null;
}

// Network crops mapped to commodity keys (unmapped crops are skipped), with
// those ready within 21 days listed separately.
function networkCrops(network, commodities, now) {
  const crops = [];
  const nearHarvest = [];
  const from = startOfUtcDay(now);
  for (const c of network.crops ?? []) {
    const crop = cropKeyFor(c.crop, commodities);
    if (!crop) continue;
    crops.push(crop);
    if (c.readyDate) {
      const t = new Date(c.readyDate).getTime();
      if (t >= from && t <= now.getTime() + NEAR_HARVEST_DAYS * DAY_MS) {
        nearHarvest.push({ crop, readyDate: c.readyDate });
      }
    }
  }
  return { crops, nearHarvest };
}

export async function farmerProfile(
  user,
  { networks, commodities, fetchImpl, now = new Date() } = {},
) {
  commodities ??= await Commodity.find().lean();
  networks ??= await FarmerNetwork.find({
    $or: [{ "contact.phoneE164": user.phoneE164 }, { "members.phoneE164": user.phoneE164 }],
  }).lean();
  const mine = networksOfPhone(user.phoneE164, networks);

  const crops = new Set(user.crops ?? []);
  const nearHarvest = [];
  for (const n of mine) {
    const nc = networkCrops(n, commodities, now);
    nc.crops.forEach((c) => crops.add(c));
    nearHarvest.push(...nc.nearHarvest);
  }
  const text = farmerLocationText(user, mine);
  const place = text ? await resolvePlace(text, { fetchImpl }) : null;
  const cropList = [...crops];
  return {
    userId: user._id,
    phoneE164: user.phoneE164,
    place,
    crops: cropList,
    inputs: inputsForCrops(cropList),
    nearHarvest,
  };
}

export async function networkProfile(network, { commodities, fetchImpl, cacheOnly, now = new Date() } = {}) {
  commodities ??= await Commodity.find().lean();
  const nc = networkCrops(network, commodities, now);
  const crops = [...new Set(nc.crops)];
  const place = network.location ? await resolvePlace(network.location, { fetchImpl, cacheOnly }) : null;
  return {
    networkId: network._id,
    place,
    crops,
    inputs: inputsForCrops(crops),
    nearHarvest: nc.nearHarvest,
  };
}
