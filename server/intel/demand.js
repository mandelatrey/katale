import User from "../models/User.js";
import Commodity from "../models/Commodity.js";
import FarmerNetwork from "../models/FarmerNetwork.js";
import { farmerProfile, networkProfile, networksOfPhone, farmerLocationText } from "./profiles.js";

// What the jobs must fetch: the unique weather cells, crops and inputs needed
// by every eligible farmer and every network. Fetching per group, not per farmer.
export async function buildDemand({ fetchImpl } = {}) {
  const [commodities, networks, farmers] = await Promise.all([
    Commodity.find().lean(),
    FarmerNetwork.find().lean(),
    User.find({
      role: "farmer",
      active: true,
      blocked: { $ne: true },
      "messagingConsent.optedIn": true,
    }).lean(),
  ]);

  const cells = new Map();
  const crops = new Set();
  const inputs = new Set();
  const unresolved = new Set();

  const add = (profile, text) => {
    if (profile.place) cells.set(profile.place.cellId, { lat: profile.place.lat, lng: profile.place.lng });
    else if (text) unresolved.add(text);
    profile.crops.forEach((c) => crops.add(c));
    profile.inputs.forEach((i) => inputs.add(i));
  };

  const opts = { commodities, fetchImpl };
  for (const n of networks) add(await networkProfile(n, opts), n.location?.trim());
  for (const u of farmers) {
    const mine = networksOfPhone(u.phoneE164, networks);
    add(await farmerProfile(u, { ...opts, networks }), farmerLocationText(u, mine));
  }

  if (unresolved.size) {
    console.warn(`[intel] unresolved locations: ${[...unresolved].join("; ")}`);
  }
  return { cells, crops, inputs, unresolved: [...unresolved] };
}
