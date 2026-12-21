// Meta Cloud API WhatsApp provider.
import crypto from "node:crypto";
import { maskPhone } from "../log.js";

// Meta retires Graph API versions roughly two years after release; keep this current.
const GRAPH_API_VERSION = process.env.META_GRAPH_VERSION || "v19.0";
const GRAPH_API_BASE = `https://graph.facebook.com/${GRAPH_API_VERSION}`;
const MAX_BODY = 4096;

function signaturesRequired() {
  return process.env.NODE_ENV === "production" || process.env.WHATSAPP_REQUIRE_SIGNATURES === "1";
}

export const metaProvider = {
  name: "meta",

  // Requires req.rawBody — capture it in express.json({ verify }).
  verifyRequest(req) {
    if (!signaturesRequired()) return true;
    const secret = process.env.META_APP_SECRET;
    const signature = req.get("x-hub-signature-256");
    const reject = (reason) => {
      console.warn(`[meta] signature check failed: ${reason}`);
      return false;
    };
    if (!secret) return reject("META_APP_SECRET is not set on this deployment");
    if (!signature?.startsWith("sha256=")) return reject("missing x-hub-signature-256 header");
    if (!req.rawBody) return reject("raw request body was not captured");
    const expected = `sha256=${crypto.createHmac("sha256", secret).update(req.rawBody).digest("hex")}`;
    const actual = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    const ok = actual.length === expectedBuffer.length && crypto.timingSafeEqual(actual, expectedBuffer);
    return ok || reject("signature mismatch — META_APP_SECRET does not match this app's secret");
  },

  /**
   * Parse inbound webhook payload from Meta Cloud API.
   * Every returned message carries messageId so idempotency can dedupe retries.
   * @param {import("express").Request} req
   */
  async parseInbound(req) {
    const body = req.body;
    if (body?.object !== "whatsapp_business_account") return null;

    const value = body.entry?.[0]?.changes?.[0]?.value;
    if (!value?.messages?.length) {
      // Status update (sent/delivered/read/failed). A reply Meta accepted
      // but could not deliver only shows up here, so log failures loudly.
      logStatuses(value?.statuses);
      return null;
    }

    const message = value.messages[0];
    const fromPhoneE164 = message.from.startsWith("+") ? message.from : `+${message.from}`;
    const base = {
      fromPhoneE164,
      messageId: message.id,
      profileName: value.contacts?.[0]?.profile?.name,
    };

    switch (message.type) {
      case "text":
        return { ...base, text: message.text?.body || "" };

      case "location": {
        const { latitude, longitude } = message.location ?? {};
        const location = latitude != null && longitude != null ? { lat: latitude, lng: longitude } : undefined;
        return { ...base, text: location ? `${latitude},${longitude}` : "", location };
      }

      // Quick-reply buttons on TEMPLATE messages arrive as type "button".
      case "button":
        return { ...base, text: message.button?.payload || message.button?.text || "" };

      // Buttons/lists on interactive (non-template) messages.
      case "interactive": {
        const i = message.interactive;
        return {
          ...base,
          text: i?.button_reply?.id || i?.list_reply?.id || i?.button_reply?.title || i?.list_reply?.title || "",
        };
      }

      // Voice notes (voice: true) and attached audio files. The audio is
      // downloaded and transcribed later, after Meta has its 200, so a slow
      // download can't make Meta retry the delivery. "[audio]" stays the
      // text for anyone the audio isn't transcribed for (e.g. sign-up).
      case "audio": {
        const a = message.audio ?? {};
        return {
          ...base,
          text: "[audio]",
          ...(a.id ? { audio: { mediaId: a.id, mimeType: a.mime_type, voice: Boolean(a.voice) } } : {}),
        };
      }

      case "image":
      case "document":
      case "video": {
        const mediaId = message[message.type]?.id;
        const caption = message[message.type]?.caption || "";
        const mediaUrls = [];
        if (mediaId) {
          try {
            const mediaUrl = await fetchMediaUrl(mediaId);
            if (mediaUrl) mediaUrls.push(mediaUrl);
          } catch (err) {
            console.error("[meta] Failed to fetch media URL:", err.message);
          }
        }
        return { ...base, text: caption || `[${message.type}]`, mediaUrls };
      }

      default:
        return { ...base, text: `[unsupported: ${message.type}]` };
    }
  },

  /**
   * Send outbound message via Meta Cloud API.
   * @param {{ to: string, text: string }} msg
   */
  async sendOutbound({ to, text }) {
    const phoneNumberId = process.env.META_PHONE_NUMBER_ID;
    const accessToken = process.env.META_ACCESS_TOKEN;
    if (!phoneNumberId || !accessToken) {
      console.error("[meta] Missing META_PHONE_NUMBER_ID or META_ACCESS_TOKEN");
      throw new Error("Meta WhatsApp not configured");
    }

    const body = String(text ?? "");
    const response = await fetch(`${GRAPH_API_BASE}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: to.startsWith("+") ? to.slice(1) : to,
        type: "text",
        text: { body: body.length > MAX_BODY ? body.slice(0, MAX_BODY - 1) + "…" : body },
      }),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      console.error("[meta] sendOutbound failed:", response.status, errorBody);
      throw new Error(`Meta API error: ${response.status}`);
    }
    const result = await response.json();
    console.log("[meta] Message sent:", result.messages?.[0]?.id);
    return { id: result.messages?.[0]?.id };
  },

  /**
   * Send an approved template message (body parameters only).
   * Body parameters must be single-line and non-empty, or Meta rejects the send.
   * @param {{ to: string, name: string, params: string[], lang?: string }} msg
   */
  async sendTemplate({ to, name, params, lang = process.env.META_TEMPLATE_LANG || "en" }) {
    for (const p of params) {
      if (typeof p !== "string" || p.trim() === "") throw invalidParams("Template parameter must be a non-empty string");
      if (/[\n\t]/.test(p)) throw invalidParams("Template parameter must not contain newlines or tabs");
    }
    const phoneNumberId = process.env.META_PHONE_NUMBER_ID;
    const accessToken = process.env.META_ACCESS_TOKEN;
    if (!phoneNumberId || !accessToken) {
      console.error("[meta] Missing META_PHONE_NUMBER_ID or META_ACCESS_TOKEN");
      throw new Error("Meta WhatsApp not configured");
    }

    const response = await fetch(`${GRAPH_API_BASE}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: to.startsWith("+") ? to.slice(1) : to,
        type: "template",
        template: {
          name,
          language: { code: lang },
          components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }],
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const errorBody = await response.text();
      console.error("[meta] sendTemplate failed:", response.status, errorBody);
      throw Object.assign(new Error(`Meta API error: ${response.status}`), { status: response.status });
    }
  },
  downloadMedia: (mediaId, opts) => downloadMedia(mediaId, opts),
};

/** Thrown before any request is made, so the message definitely was not sent. */
function invalidParams(message) {
  return Object.assign(new Error(message), { code: "invalid_params" });
}

/**
 * Download a media file Meta holds for us (a voice note, say).
 * Refuses files over maxBytes, by the size Meta reports and by what arrives.
 * @returns {Promise<{ bytes: Buffer, mimeType: string }>}
 */
export async function downloadMedia(mediaId, { maxBytes } = {}) {
  const accessToken = process.env.META_ACCESS_TOKEN;
  if (!accessToken) throw new Error("META_ACCESS_TOKEN is not set");
  const auth = { Authorization: `Bearer ${accessToken}` };

  const metaRes = await fetch(`${GRAPH_API_BASE}/${mediaId}`, { headers: auth });
  if (!metaRes.ok) throw new Error(`media lookup HTTP ${metaRes.status}`);
  const info = await metaRes.json();
  if (!info?.url) throw new Error("media lookup returned no url");
  if (maxBytes && Number(info.file_size) > maxBytes) {
    throw Object.assign(new Error(`media is ${info.file_size} bytes, over ${maxBytes}`), { tooLarge: true });
  }

  const fileRes = await fetch(info.url, { headers: auth });
  if (!fileRes.ok) throw new Error(`media download HTTP ${fileRes.status}`);
  const bytes = Buffer.from(await fileRes.arrayBuffer());
  if (maxBytes && bytes.length > maxBytes) {
    throw Object.assign(new Error(`media is ${bytes.length} bytes, over ${maxBytes}`), { tooLarge: true });
  }
  return { bytes, mimeType: info.mime_type || fileRes.headers.get("content-type") || "" };
}

/** Media URLs from Meta need the bearer token to download. */
async function fetchMediaUrl(mediaId) {
  const accessToken = process.env.META_ACCESS_TOKEN;
  if (!accessToken) return null;
  const response = await fetch(`${GRAPH_API_BASE}/${mediaId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  const data = await response.json();
  return data.url || null;
}

/** Log delivery statuses for outbound messages; failures include Meta's error. */
function logStatuses(statuses) {
  for (const s of statuses ?? []) {
    const line = `[meta] status ${s.status} for ${s.id} to ${maskPhone(s.recipient_id)}`;
    if (s.status === "failed") {
      const errors = (s.errors ?? [])
        .map((e) => `${e.code} ${e.title}${e.error_data?.details ? ` (${e.error_data.details})` : ""}`)
        .join("; ");
      console.error(`${line}: ${errors || "no error details"}`);
    } else {
      console.log(line);
    }
  }
}
