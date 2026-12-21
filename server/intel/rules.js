// Pure alert rules: decide which WhatsApp alert lines a farmer gets.
import { INTEL_CONFIG, VALIDITY_MS } from "./config.js";
import { formatNumber, shortDateEat } from "./format.js";

const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// Calendar-day number (days since epoch) of a Date in EAT, or of a "YYYY-MM-DD" string.
function eatDayNumber(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return Math.floor(Date.parse(value.slice(0, 10)) / DAY_MS);
  }
  return Math.floor((new Date(value).getTime() + EAT_OFFSET_MS) / DAY_MS);
}

function eatMonth(date) {
  return new Date(date.getTime() + EAT_OFFSET_MS).getUTCMonth() + 1;
}

function weekdayName(dateStr) {
  return WEEKDAYS[new Date(dateStr.slice(0, 10) + "T00:00:00Z").getUTCDay()];
}

export function labelFor(entry) {
  if (entry.label) return entry.label;
  const s = String(entry.item || "").replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function marketText(price) {
  return price.market?.name ? `at ${price.market.name}` : "nationally";
}

// Unconfirmed coordinator reports never trigger alerts.
function isTrusted(price) {
  if (price.corroborated === false) return false;
  return !(price.reported && !price.corroborated);
}

// A price alert needs a recent observation: within the topic's validity window
// of today, judged on when it was observed (asOf), not when it was fetched.
function isRecent(price, today) {
  if (price.fresh === false) return false;
  if (!price.asOf) return false;
  const windowMs = VALIDITY_MS[price.topic] ?? VALIDITY_MS.crop_price;
  return new Date(today).getTime() - new Date(price.asOf).getTime() <= windowMs;
}

// "(WFP, 15 Oct)": where the price comes from and when it was observed.
function sourceNote(price) {
  return `(${price.source}, ${shortDateEat(price.asOf)})`;
}

function weatherAlerts(forecast, today) {
  const days = forecast?.days;
  if (!Array.isArray(days) || days.length === 0) return [];
  const out = [];
  const cfg = INTEL_CONFIG;

  const wet = days
    .slice(0, cfg.heavyRainWithinDays)
    .find((d) => Number(d.rainMm) >= cfg.heavyRainMmPerDay);
  if (wet) {
    out.push({
      kind: "heavy_rain",
      line: `Heavy rain ${weekdayName(wet.date)} (≈${formatNumber(Math.round(wet.rainMm))} mm). Hold off spraying and drying.`,
    });
  }

  if (days.length >= cfg.drySpellDays && cfg.growingMonths.includes(eatMonth(today))) {
    const total = days.slice(0, cfg.drySpellDays).reduce((s, d) => s + (Number(d.rainMm) || 0), 0);
    if (total < cfg.drySpellMm) {
      out.push({
        kind: "dry_spell",
        line: `Dry week ahead (under ${formatNumber(cfg.drySpellMm)} mm). Plan watering.`,
      });
    }
  }
  return out;
}

function priceMoveAlerts(prices, today) {
  const out = [];
  for (const p of prices) {
    if (typeof p.changePct !== "number" || !Number.isFinite(p.changePct)) continue;
    if (Math.abs(p.changePct) < INTEL_CONFIG.priceMovePct || !isTrusted(p) || !isRecent(p, today)) continue;
    const dir = p.changePct > 0 ? "up" : "down";
    out.push({
      kind: "price_move",
      line: `${labelFor(p)} ${formatNumber(p.price)}/${p.unit} ${marketText(p)}, ${dir} ${Math.round(Math.abs(p.changePct))}% ${sourceNote(p)}`,
    });
  }
  return out;
}

function harvestAlerts(nearHarvest, today) {
  const out = [];
  const cfg = INTEL_CONFIG;
  const todayNum = eatDayNumber(today);
  for (const h of nearHarvest) {
    if (!h.readyDate) continue;
    const diff = eatDayNumber(h.readyDate) - todayNum;
    if (diff < 0 || diff > cfg.harvestWithinDays) continue;
    const p = h.price;
    if (!p || p.avg8w == null || !isTrusted(p) || !isRecent(p, today)) continue;
    if (!(p.price >= (p.avg8w * cfg.harvestPriceMinPct) / 100)) continue;
    out.push({
      kind: "harvest_price",
      line: `Your ${labelFor({ label: h.label || p.label, item: h.crop }).toLowerCase()} is ready soon; price ${marketText(p)} is above its 8-week average ${sourceNote(p)}`,
    });
  }
  return out;
}

export function evaluateAlerts({ forecast = null, prices = [], nearHarvest = [], today }) {
  return [
    ...weatherAlerts(forecast, today),
    ...priceMoveAlerts(prices || [], today),
    ...harvestAlerts(nearHarvest || [], today),
  ];
}
