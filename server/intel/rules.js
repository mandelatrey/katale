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

// "YYYY-MM-DD": a date string as is, else the EAT calendar date of a Date.
function eatDate(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return new Date(new Date(value).getTime() + EAT_OFFSET_MS).toISOString().slice(0, 10);
}

// ISO 8601 week of a "YYYY-MM-DD" date, e.g. "2026-W41".
function isoWeek(dateStr) {
  const d = new Date(dateStr.slice(0, 10) + "T00:00:00Z");
  const weekday = d.getUTCDay() || 7; // Mon=1 … Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - weekday); // the Thursday of this week decides the year
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / DAY_MS + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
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

function weatherAlerts(forecast, today, cellId) {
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
      key: `rain:${cellId}:${eatDate(wet.date)}`,
      line: `Heavy rain ${weekdayName(wet.date)} (≈${formatNumber(Math.round(wet.rainMm))} mm). Hold off spraying and drying.`,
    });
  }

  if (days.length >= cfg.drySpellDays && cfg.growingMonths.includes(eatMonth(today))) {
    const total = days.slice(0, cfg.drySpellDays).reduce((s, d) => s + (Number(d.rainMm) || 0), 0);
    if (total < cfg.drySpellMm) {
      out.push({
        kind: "dry_spell",
        key: `dry:${cellId}:${isoWeek(eatDate(days[0].date))}`, // at most once per ISO week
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
      key: `price:${p.item}:${p.unit}:${p.priceType}:${eatDate(p.asOf)}`,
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
      key: `harvest:${h.crop}:${eatDate(h.readyDate)}`,
      line: `Your ${labelFor({ label: h.label || p.label, item: h.crop }).toLowerCase()} is ready soon; price ${marketText(p)} is above its 8-week average ${sourceNote(p)}`,
    });
  }
  return out;
}

/**
 * Every alert that fires today, each with a `key` that changes only when the
 * underlying data does (the job uses it to avoid repeating an alert).
 * `cellId` is the farmer's weather cell.
 */
export function evaluateAlerts({ forecast = null, prices = [], nearHarvest = [], today, cellId = null }) {
  return [
    ...weatherAlerts(forecast, today, cellId),
    ...priceMoveAlerts(prices || [], today),
    ...harvestAlerts(nearHarvest || [], today),
  ];
}

const PRIORITY = ["heavy_rain", "dry_spell", "price_move", "harvest_price"];
const LINE_JOINER = " · "; // as intelAlertParams joins them

/**
 * The alerts that fit one farm update: highest priority first, at most
 * maxAlertLines, and dropped from the end until the joined text is within
 * maxAlertChars.
 */
export function capAlerts(alerts, { maxLines = INTEL_CONFIG.maxAlertLines, maxChars = INTEL_CONFIG.maxAlertChars } = {}) {
  const rank = (a) => (PRIORITY.includes(a.kind) ? PRIORITY.indexOf(a.kind) : PRIORITY.length);
  const out = [...alerts].sort((a, b) => rank(a) - rank(b)).slice(0, maxLines);
  while (out.length && out.map((a) => a.line).join(LINE_JOINER).length > maxChars) out.pop();
  return out;
}
