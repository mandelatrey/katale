import mongoose from "mongoose";

const memoryClaims = new Map();
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Returns true only for the first delivery of a provider message ID. */
export async function claimInboundMessage(provider, messageId) {
  if (!messageId) return true; // Status/event payloads are never actionable.
  if (mongoose.connection.readyState === 1) {
    const { default: InboundWhatsappMessage } = await import("../models/InboundWhatsappMessage.js");
    try {
      await InboundWhatsappMessage.create({ provider, messageId });
      return true;
    } catch (err) {
      if (err?.code === 11000) return false;
      throw err;
    }
  }
  const key = `${provider}:${messageId}`;
  const now = Date.now();
  for (const [storedKey, at] of memoryClaims) if (now - at > TTL_MS) memoryClaims.delete(storedKey);
  if (memoryClaims.has(key)) return false;
  memoryClaims.set(key, now);
  return true;
}
