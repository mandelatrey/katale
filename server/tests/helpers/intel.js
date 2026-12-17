import Place from "../../models/Place.js";
import { cellId } from "../../intel/cells.js";

// Seed geocode-cache Place docs so resolvePlace never hits the network.
// seedPlaces({ luwero: "0.8,32.5" }) -> Place { text: "luwero", status: "ok", ... }
export async function seedPlaces(map) {
  const docs = Object.entries(map).map(([text, ll]) => {
    const [lat, lng] = ll.split(",").map(Number);
    return {
      text: text.trim().toLowerCase(),
      lat,
      lng,
      district: text,
      country: "UG",
      cellId: cellId(lat, lng),
      status: "ok",
    };
  });
  return Place.create(docs);
}

// User fields for a farmer recipient (opted in by default).
export function farmer(phoneE164, { location, crops = [], optedIn = true, ...rest } = {}) {
  return {
    name: `Farmer ${phoneE164.slice(-4)}`,
    phoneE164,
    role: "farmer",
    location,
    crops,
    messagingConsent: { optedIn },
    ...rest,
  };
}
