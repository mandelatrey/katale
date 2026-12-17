import { INTEL_CONFIG } from "./config.js";

const FACTOR = 10 ** INTEL_CONFIG.cellDecimals;

// Round half away from zero so -0.05 and 0.05 land in mirrored cells.
function snap(x) {
  const r = (Math.sign(x) * Math.round(Math.abs(x) * FACTOR)) / FACTOR;
  return r === 0 ? 0 : r; // normalise -0
}

export function cellId(lat, lng) {
  const d = INTEL_CONFIG.cellDecimals;
  return `${snap(lat).toFixed(d)},${snap(lng).toFixed(d)}`;
}

export function cellCenter(id) {
  const [lat, lng] = id.split(",").map(Number);
  return { lat, lng };
}
