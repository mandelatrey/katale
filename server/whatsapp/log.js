// Logging helpers for the WhatsApp webhook.
//
// Webhook problems are otherwise invisible in Vercel's Runtime Logs: a
// rejected signature or an ignored payload returns without printing
// anything. These helpers keep the diagnostic lines short and keep phone
// numbers out of the logs in full.

/** "+256700123456" → "+2567*****456". Keeps enough to tell numbers apart. */
export function maskPhone(phone) {
  const s = String(phone ?? "");
  if (s.length <= 7) return s ? "***" : "(none)";
  return `${s.slice(0, 5)}${"*".repeat(s.length - 8)}${s.slice(-3)}`;
}

/**
 * One-line summary of a webhook body, without message content.
 * Meta: object, field, and counts of messages/statuses.
 * Twilio: just notes that it is a Twilio form post.
 */
export function describeWebhookBody(body) {
  if (body?.object) {
    const change = body.entry?.[0]?.changes?.[0];
    const value = change?.value ?? {};
    return [
      `object=${body.object}`,
      `field=${change?.field ?? "?"}`,
      `messages=${value.messages?.length ?? 0}`,
      `statuses=${value.statuses?.length ?? 0}`,
    ].join(" ");
  }
  if (typeof body?.From === "string") return "twilio form post";
  return "unrecognised body";
}
