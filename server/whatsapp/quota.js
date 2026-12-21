// Daily cap on AI answers per user, so one number can't run up the
// OpenRouter bill. Admins have no cap. Fixed commands (HELP, MENU, STOCK,
// PRICE, ...) never count.
//
// WHATSAPP_AI_DAILY_LIMIT   AI answers per user per day, default 20; 0 = no cap.
// The day is the calendar day in Uganda (Africa/Kampala).

import WhatsappUsage from "../models/WhatsappUsage.js";

const DEFAULT_LIMIT = 20;

export function aiDailyLimit() {
  const raw = process.env.WHATSAPP_AI_DAILY_LIMIT;
  if (raw === undefined || raw === "") return DEFAULT_LIMIT;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_LIMIT;
}

/** "2026-12-11" for the given moment, in Uganda. */
export function kampalaDay(date = new Date()) {
  return date.toLocaleDateString("en-CA", { timeZone: "Africa/Kampala" });
}

/**
 * Count one AI answer for this user and say whether it is within today's cap.
 * Counted before the AI runs, so messages sent at the same time can't slip
 * past the cap together.
 * @returns {Promise<{ allowed: boolean, limit: number | null, used?: number }>}
 */
export async function claimAiMessage(user) {
  const limit = aiDailyLimit();
  if (!limit || user?.role === "admin") return { allowed: true, limit: null };
  try {
    const usage = await WhatsappUsage.findOneAndUpdate(
      { userId: user._id, day: kampalaDay() },
      { $inc: { aiMessages: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
    return { allowed: usage.aiMessages <= limit, limit, used: usage.aiMessages };
  } catch (err) {
    // Don't stop answering because the counter failed; say so in the logs.
    console.error(`[whatsapp] AI usage count failed, allowing the message: ${err.message}`);
    return { allowed: true, limit };
  }
}

// Voice notes are transcribed before anything else happens to them, so they
// have their own cap: a farmer over the AI limit can still send "price
// maize" by voice, but nobody can send a thousand voice notes a day.
//
// WHATSAPP_VOICE_DAILY_LIMIT   voice notes transcribed per user per day, default 30; 0 = no cap.

const DEFAULT_VOICE_LIMIT = 30;

export function voiceDailyLimit() {
  const raw = process.env.WHATSAPP_VOICE_DAILY_LIMIT;
  if (raw === undefined || raw === "") return DEFAULT_VOICE_LIMIT;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_VOICE_LIMIT;
}

/**
 * Count one voice note for this user and say whether it is within today's cap.
 * @returns {Promise<{ allowed: boolean, limit: number | null, used?: number }>}
 */
export async function claimVoiceNote(user) {
  const limit = voiceDailyLimit();
  if (!limit || user?.role === "admin") return { allowed: true, limit: null };
  try {
    const usage = await WhatsappUsage.findOneAndUpdate(
      { userId: user._id, day: kampalaDay() },
      { $inc: { voiceNotes: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
    return { allowed: usage.voiceNotes <= limit, limit, used: usage.voiceNotes };
  } catch (err) {
    console.error(`[whatsapp] voice note count failed, allowing it: ${err.message}`);
    return { allowed: true, limit };
  }
}
