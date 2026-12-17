// Static crop -> farm input map. Keys are Commodity.key / Input.key.
export const CROP_INPUTS = {
  maize: ["dap", "can", "urea", "fall_armyworm_pesticide"],
  beans: ["dap", "npk_17_17_17", "bean_fungicide"],
  coffee: ["npk_17_17_17", "coffee_fungicide"],
  matooke: ["npk_17_17_17", "banana_weevil_pesticide"],
  irish_potatoes: ["npk_17_17_17", "potato_fungicide"],
};

// Labels and categories used by seedInputs.js for every input key above.
export const INPUT_META = {
  dap: { label: "DAP fertilizer", category: "fertilizer", defaultUnit: "50 kg bag" },
  can: { label: "CAN fertilizer", category: "fertilizer", defaultUnit: "50 kg bag" },
  urea: { label: "Urea fertilizer", category: "fertilizer", defaultUnit: "50 kg bag" },
  npk_17_17_17: { label: "NPK 17-17-17 fertilizer", category: "fertilizer", defaultUnit: "50 kg bag" },
  fall_armyworm_pesticide: { label: "Fall armyworm pesticide", category: "pesticide" },
  bean_fungicide: { label: "Bean fungicide", category: "pesticide" },
  coffee_fungicide: { label: "Coffee fungicide", category: "pesticide" },
  banana_weevil_pesticide: { label: "Banana weevil pesticide", category: "pesticide" },
  potato_fungicide: { label: "Potato fungicide", category: "pesticide" },
};

export function inputsForCrops(crops) {
  const out = new Set();
  for (const c of crops) for (const i of CROP_INPUTS[c] ?? []) out.add(i);
  return [...out];
}

// Matches a free-text label to a commodity key ("Maize" -> "maize"), by key or
// label, case-insensitively. Returns null when nothing matches.
export function cropKeyFor(label, commodities) {
  const t = String(label ?? "").trim().toLowerCase();
  if (!t) return null;
  const hit = commodities.find(
    (c) => c.key.toLowerCase() === t || String(c.label ?? "").trim().toLowerCase() === t,
  );
  return hit ? hit.key : null;
}
