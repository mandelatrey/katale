// Reads a farmer's crop list from free text ("maize and beans").

import { cropKeyFor } from "./cropInputs.js";

const SEPARATORS = /\s*(?:,|;|&|\band\b)\s*/i;

function splitParts(text) {
  return String(text ?? "")
    .split(SEPARATORS)
    .map((p) => p.trim().replace(/[.!]+$/, ""))
    .filter(Boolean);
}

/** Unique commodity keys for every part of `text` that names a commodity. */
export function parseCrops(text, commodities) {
  const out = new Set();
  for (const part of splitParts(text)) {
    const key = cropKeyFor(part, commodities);
    if (key) out.add(key);
  }
  return [...out];
}

/** True only when every part of `text` is a commodity: "maize, beans", not "I grow maize". */
export function isBareCropList(text, commodities) {
  const parts = splitParts(text);
  return parts.length > 0 && parts.every((p) => cropKeyFor(p, commodities));
}
