// Tunable thresholds and validity windows for the farm intel feed.
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const INTEL_CONFIG = {
  // Weather alerts
  heavyRainMmPerDay: 30,
  heavyRainWithinDays: 3,
  drySpellMm: 2,
  drySpellDays: 7,
  growingMonths: [3, 4, 5, 9, 10, 11], // Mar–May, Sep–Nov (Uganda's two seasons)
  // Price alerts
  priceMovePct: 10,
  harvestWithinDays: 14,
  harvestPriceAvgWeeks: 8,
  harvestPriceMinPct: 100, // price must be >= 100 % of the 8-week average
  // Sending
  dailySendCap: 500,
  maxAlertLines: 4, // per farm update, highest priority first
  maxAlertChars: 900, // the joined {{2}} param, trimmed at a line boundary
  alertRepeatDays: 30, // an alert key already sent within this many days is not sent again
  // Geography
  cellDecimals: 1,
  // Retention
  weatherPruneDays: 30,
};

export const VALIDITY_MS = {
  weather: 24 * HOUR_MS,
  crop_price: 14 * DAY_MS,
  input_price: 45 * DAY_MS,
};
