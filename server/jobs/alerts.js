import User from "../models/User.js";
import Commodity from "../models/Commodity.js";
import Input from "../models/Input.js";
import AlertLog from "../models/AlertLog.js";
import { INTEL_CONFIG } from "../intel/config.js";
import { farmerProfile } from "../intel/profiles.js";
import { latestRecord, isFresh } from "../intel/store.js";
import { priceFor } from "../intel/prices.js";
import { evaluateAlerts, capAlerts, labelFor } from "../intel/rules.js";
import { formatNumber, shortDateEat } from "../intel/format.js";
import { metaProvider } from "../whatsapp/providers/meta.js";
import { maskPhone } from "../whatsapp/log.js";
import { intelAlertParams, weeklyIntelParams } from "../whatsapp/templates.js";

const BATCH = 50;
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
const ALERT_TEMPLATE = "agribridge_farm_update";
const WEEKLY_TEMPLATE = "agribridge_weekly_summary";

const DAY_MS = 24 * 60 * 60 * 1000;
const eatDay = (ms) => new Date(ms + EAT_OFFSET_MS).toISOString().slice(0, 10);

// Keys among `keys` already sent to this user within the repeat window (today included).
async function recentlySentKeys(userId, keys, nowMs) {
  if (!keys.length) return new Set();
  const since = eatDay(nowMs - INTEL_CONFIG.alertRepeatDays * DAY_MS);
  const logs = await AlertLog.find({ user: userId, kind: "alert", day: { $gte: since }, keys: { $in: keys } }, "keys").lean();
  return new Set(logs.flatMap((l) => l.keys));
}
// Delivery is certain not to have happened: validation failed before fetch, or Meta answered 4xx.
const definitelyNotDelivered = (err) => err?.code === "invalid_params" || (err?.status >= 400 && err.status < 500);
const isMondayEat = (ms) => new Date(ms + EAT_OFFSET_MS).getUTCDay() === 1;

// Recipient criteria, also re-checked on a fresh read right before sending.
const RECIPIENT = {
  role: "farmer",
  active: true,
  blocked: { $ne: true },
  "messagingConsent.optedIn": true,
};
const isRecipient = (u) =>
  !!u && u.role === "farmer" && u.active === true && u.blocked !== true && u.messagingConsent?.optedIn === true && !!u.phoneE164;

async function fresh(item, topic, place, now) {
  const p = await priceFor({ item, place, topic, now });
  return p && p.fresh !== false ? { ...p, topic } : null;
}

function weeklySummary(cropPrices, forecast, day) {
  const parts = cropPrices
    .filter((p) => !(p.reported && !p.corroborated))
    .slice(0, 3)
    .map((p) => {
      const where = p.market?.name ? `at ${p.market.name}` : "nationally";
      return `${p.label} ${formatNumber(p.price)}/${p.unit} ${where} (${p.source}, ${shortDateEat(p.asOf)})`;
    });
  const upcoming = (forecast?.days ?? []).filter((d) => String(d.date).slice(0, 10) >= day);
  if (upcoming.length) {
    const rain = upcoming.reduce((s, d) => s + (Number(d.rainMm) || 0), 0);
    parts.push(`Rain next 7 days: ${formatNumber(Math.round(rain))} mm (Open-Meteo)`);
  }
  return parts.join(" · ");
}

export const alertsJob = {
  name: "alerts",
  // A new run every Kampala day (the AlertLog day); yesterday's unfinished run is noted, not resumed.
  dayOffsetMs: EAT_OFFSET_MS,
  async step(cursor, { now = () => Date.now(), deps = {} } = {}) {
    const send = deps.send ?? ((msg) => metaProvider.sendTemplate(msg));
    const cap = deps.dailySendCap ?? INTEL_CONFIG.dailySendCap;
    const nowMs = now();
    const nowDate = new Date(nowMs);
    const day = eatDay(nowMs);
    const monday = isMondayEat(nowMs);

    const filter = { ...RECIPIENT };
    if (cursor?.lastUserId) filter._id = { $gt: cursor.lastUserId };
    const batch = await User.find(filter).sort({ _id: 1 }).limit(BATCH).select("_id").lean();
    if (!batch.length) return { cursor, done: true, counts: { users: 0, sent: 0, weekly: 0, skipped: 0, failed: 0, repeats: 0 } };

    const [commodities, inputs] = await Promise.all([Commodity.find().lean(), Input.find().lean()]);
    const labels = new Map([...commodities, ...inputs].map((x) => [x.key, x.label]));
    const labelOf = (key) => labels.get(key) ?? labelFor({ item: key });
    const budgetMs = deps.stepBudgetMs ?? (Number(process.env.JOB_TIME_BUDGET_MS) || 8000);
    const deadline = nowMs + budgetMs;

    const counts = { users: 0, sent: 0, weekly: 0, skipped: 0, failed: 0, repeats: 0 };
    const errors = [];
    let capped = 0;

    // Insert the log first (the unique index is the guard), then send.
    // Returns "sent" | "duplicate" | "capped" | "failed".
    async function deliver({ user, kind, name, params, lines, keys = [] }) {
      if ((await AlertLog.countDocuments({ day })) >= cap) return "capped"; // fresh count: runs may overlap
      try {
        await AlertLog.create({ user: user._id, day, kind, sentAt: nowDate, lines, keys });
      } catch (err) {
        if (err?.code === 11000) return "duplicate";
        throw err;
      }
      try {
        await send({ to: user.phoneE164, name, params });
      } catch (err) {
        // Keep the log when delivery is uncertain (timeout, network error, 5xx): a retry could double-message.
        if (definitelyNotDelivered(err)) await AlertLog.deleteOne({ user: user._id, day, kind });
        errors.push(`${maskPhone(user.phoneE164)}: ${err?.message ?? err}`);
        counts.failed += 1;
        return "failed";
      }
      return "sent";
    }

    let lastProcessed = null;
    let outOfTime = false;
    for (const { _id } of batch) {
      if (counts.users > 0 && now() >= deadline) {
        outOfTime = true;
        break;
      }
      lastProcessed = _id;
      counts.users += 1;
      const user = await User.findById(_id).lean(); // STOP/block may have happened since the batch was read
      if (!isRecipient(user)) {
        counts.skipped += 1;
        continue;
      }

      const profile = await farmerProfile(user, { commodities, fetchImpl: deps.fetchImpl, now: nowDate });
      const placeName = (profile.place?.district ?? user.location ?? "your area").replace(/\s+/g, " ").trim() || "your area";

      let forecast = null;
      if (profile.place?.cellId) {
        const rec = await latestRecord({ topic: "weather", place: profile.place.cellId });
        if (isFresh(rec, nowDate)) forecast = rec.payload;
      }

      // LESS turns price alerts off (weather warnings still go).
      const wantsPriceAlerts = user.intelPrefs?.priceAlerts !== false;
      const wantsWeekly = monday && user.intelPrefs?.weekly;

      const cropPrices = [];
      const cropPriceByKey = new Map();
      if (wantsPriceAlerts || wantsWeekly) {
        for (const crop of profile.crops) {
          const p = await fresh(crop, "crop_price", profile.place, nowDate);
          if (!p) continue;
          const withLabel = { ...p, label: labelOf(crop) };
          cropPrices.push(withLabel);
          cropPriceByKey.set(crop, withLabel);
        }
      }
      const prices = wantsPriceAlerts ? [...cropPrices] : [];
      const nearHarvest = [];
      if (wantsPriceAlerts) {
        for (const input of profile.inputs) {
          const p = await fresh(input, "input_price", profile.place, nowDate);
          if (p) prices.push({ ...p, label: labelOf(input) });
        }
        for (const h of profile.nearHarvest) {
          let price = cropPriceByKey.get(h.crop);
          if (!price) {
            const p = await fresh(h.crop, "crop_price", profile.place, nowDate);
            price = p ? { ...p, label: labelOf(h.crop) } : null;
          }
          if (price) nearHarvest.push({ crop: h.crop, readyDate: h.readyDate, price, label: labelOf(h.crop) });
        }
      }

      const fired = evaluateAlerts({ forecast, prices, nearHarvest, today: nowDate, cellId: profile.place?.cellId });
      const alreadySent = await recentlySentKeys(user._id, fired.map((a) => a.key), nowMs);
      const unsent = fired.filter((a) => !alreadySent.has(a.key));
      counts.repeats += fired.length - unsent.length;
      const alerts = capAlerts(unsent);
      const summary = wantsWeekly ? weeklySummary(cropPrices, forecast, day) : "";

      const outcomes = [];
      if (alerts.length) {
        outcomes.push(
          await deliver({
            user,
            kind: "alert",
            name: ALERT_TEMPLATE,
            params: intelAlertParams({ placeName, alerts }),
            lines: alerts.map((a) => a.line),
            keys: alerts.map((a) => a.key),
          }),
        );
      }
      if (summary) {
        outcomes.push(
          await deliver({
            user,
            kind: "weekly",
            name: WEEKLY_TEMPLATE,
            params: weeklyIntelParams({ placeName, summary }),
            lines: [summary],
          }),
        );
        if (outcomes.at(-1) === "sent") counts.weekly += 1;
      }
      if (alerts.length && outcomes[0] === "sent") counts.sent += 1;
      if (outcomes.includes("capped")) capped += 1;
      if (!outcomes.some((o) => o === "sent" || o === "capped" || o === "failed")) counts.skipped += 1;
    }

    if (capped) counts.capped = capped;
    const done = capped > 0 || (!outOfTime && batch.length < BATCH);
    return { cursor: { lastUserId: String(lastProcessed) }, done, counts, errors };
  },
};
