// The WhatsApp conversation log: what each registered user said and what the
// bot replied, kept 14 days (TTL index on WhatsappMessage). The AI agent reads
// its history from here and the decision model reads the last reply, so a
// fixed reply no longer wipes the conversation.

import WhatsappMessage from "../models/WhatsappMessage.js";

/** Write one user message and the reply to it. */
export async function recordTurn({ phoneE164, userId, userText, replyText, handledBy }) {
  const now = Date.now();
  await WhatsappMessage.insertMany([
    { phoneE164, userId, role: "user", text: userText, handledBy, createdAt: new Date(now) },
    // 1 ms later so the pair always sorts user-then-assistant.
    { phoneE164, userId, role: "assistant", text: replyText, handledBy, createdAt: new Date(now + 1) },
  ]);
}

// Reads are keyed by phone AND user: if the team moves someone to a new
// number and the old one is reissued, the new owner never sees their chat.

/** The last `turns` user/assistant pairs, oldest first. */
export async function recentHistory({ phoneE164, userId }, turns) {
  const docs = await WhatsappMessage.find({ phoneE164, userId })
    .sort({ createdAt: -1 })
    .limit(turns * 2)
    .select({ role: 1, text: 1, _id: 0 })
    .lean();
  return docs.reverse().map(({ role, text }) => ({ role, text }));
}

/** The bot's most recent reply to this number, or null. */
export async function lastReply({ phoneE164, userId }) {
  const doc = await WhatsappMessage.findOne({ phoneE164, userId, role: "assistant" })
    .sort({ createdAt: -1 })
    .select({ text: 1 })
    .lean();
  return doc?.text ?? null;
}

/** Delete this number's whole log (deletion requests, deleted users). */
export async function deleteConversation(phoneE164) {
  const { deletedCount } = await WhatsappMessage.deleteMany({ phoneE164 });
  return deletedCount;
}
