import crypto from "node:crypto";

// Signatures are always enforced in production. In dev, opt in with
// WHATSAPP_REQUIRE_SIGNATURES=1 (ngrok testing) or leave off for curl.
function signaturesRequired() {
  return process.env.NODE_ENV === "production" || process.env.WHATSAPP_REQUIRE_SIGNATURES === "1";
}

const MAX_BODY = 1600; // Twilio's per-message body limit

function basicAuth(accountSid, authToken) {
  return "Basic " + Buffer.from(`${accountSid}:${authToken}`).toString("base64");
}

export const twilioProvider = {
  name: "twilio",

  verifyRequest(req) {
    if (!signaturesRequired()) return true;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const signature = req.get("x-twilio-signature");
    if (!token || !signature) return false;
    // Must be the exact URL configured in the Twilio console (scheme, host,
    // path, query). Behind a proxy req.protocol is often "http", so set
    // TWILIO_WEBHOOK_URL in production.
    const url = process.env.TWILIO_WEBHOOK_URL || `${req.protocol}://${req.get("host")}${req.originalUrl}`;
    const payload = Object.keys(req.body ?? {})
      .sort()
      .reduce((value, key) => `${value}${key}${req.body[key]}`, url);
    const expected = crypto.createHmac("sha1", token).update(payload).digest("base64");
    const actual = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    return actual.length === expectedBuffer.length && crypto.timingSafeEqual(actual, expectedBuffer);
  },

  /**
   * Parse inbound webhook payload from Twilio (application/x-www-form-urlencoded).
   * @param {import("express").Request} req
   */
  async parseInbound(req) {
    const body = req.body ?? {};

    const rawFrom = body.From;
    if (!rawFrom || !rawFrom.startsWith("whatsapp:")) return null;

    // Status callbacks (sent/delivered/read/failed) come From YOUR sender.
    // If one reaches /webhook, don't treat it as a user message.
    if (body.MessageStatus && body.MessageStatus !== "received") return null;
    if (body.SmsStatus && body.SmsStatus !== "received") return null;

    const fromPhoneE164 = rawFrom.replace("whatsapp:", "");
    let text = (body.Body || "").trim();

    // Quick-reply button taps on Content templates (YES / NO / CALL).
    if (!text && (body.ButtonPayload || body.ButtonText)) {
      text = body.ButtonPayload || body.ButtonText;
    }

    // "Share location" arrives as Latitude/Longitude with an empty Body.
    // Surface it as "lat,lng" so parseCoords() in parse.js picks it up.
    let location;
    if (body.Latitude && body.Longitude) {
      location = { lat: Number(body.Latitude), lng: Number(body.Longitude) };
      if (!text) text = `${body.Latitude},${body.Longitude}`;
    }

    const numMedia = parseInt(body.NumMedia || "0", 10);
    const mediaUrls = [];
    for (let i = 0; i < numMedia; i++) {
      const url = body[`MediaUrl${i}`];
      if (url) mediaUrls.push(url);
    }

    return {
      fromPhoneE164,
      text,
      messageId: body.MessageSid,
      mediaUrls: mediaUrls.length > 0 ? mediaUrls : undefined,
      location,
      profileName: body.ProfileName || undefined,
    };
  },

  /**
   * Send outbound message via Twilio.
   * Free-form:  { to, text }                         — inside the 24h window only
   * Template:   { to, contentSid, contentVariables } — business-initiated messages
   */
  async sendOutbound({ to, text, contentSid, contentVariables }) {
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const serviceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
    const fromNumber = process.env.TWILIO_WHATSAPP_FROM;

    if (!accountSid || !authToken || (!serviceSid && !fromNumber)) {
      console.error("[twilio] Missing credentials or sender (TWILIO_MESSAGING_SERVICE_SID or TWILIO_WHATSAPP_FROM)");
      throw new Error("Twilio WhatsApp not configured");
    }

    const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
    const toWhatsApp = to.startsWith("whatsapp:") ? to : `whatsapp:${to}`;
    const params = new URLSearchParams({ To: toWhatsApp });

    // A Messaging Service picks the sender from its pool; the WhatsApp number
    // must be in that pool or the message won't go out over WhatsApp.
    if (serviceSid) {
      params.set("MessagingServiceSid", serviceSid);
    } else {
      params.set("From", fromNumber.startsWith("whatsapp:") ? fromNumber : `whatsapp:${fromNumber}`);
    }

    if (contentSid) {
      params.set("ContentSid", contentSid);
      if (contentVariables) params.set("ContentVariables", JSON.stringify(contentVariables));
    } else {
      const body = String(text ?? "");
      params.set("Body", body.length > MAX_BODY ? body.slice(0, MAX_BODY - 1) + "…" : body);
    }

    const statusCallback = process.env.TWILIO_STATUS_CALLBACK_URL;
    if (statusCallback) params.set("StatusCallback", statusCallback);

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: basicAuth(accountSid, authToken),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });

    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({}));
      const err = new Error(
        `Twilio API error ${response.status}${errorBody.code ? ` (code ${errorBody.code})` : ""}: ${errorBody.message ?? ""}`.trim(),
      );
      err.status = response.status;
      err.code = errorBody.code;
      console.error("[twilio] sendOutbound failed:", err.message);
      throw err;
    }

    const result = await response.json();
    console.log("[twilio] queued:", result.sid, "status:", result.status, "to:", toWhatsApp);
    return { sid: result.sid, status: result.status };
  },
};