import crypto from "node:crypto";

function signaturesRequired() { return process.env.WHATSAPP_REQUIRE_SIGNATURES === "1"; }

export const twilioProvider = {
  name: "twilio",
  verifyRequest(req) {
    if (!signaturesRequired()) return true;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const signature = req.get("x-twilio-signature");
    if (!token || !signature) return false;
    const url = process.env.TWILIO_WEBHOOK_URL || `${req.protocol}://${req.get("host")}${req.originalUrl}`;
    const payload = Object.keys(req.body ?? {}).sort().reduce((value, key) => `${value}${key}${req.body[key]}`, url);
    const expected = crypto.createHmac("sha1", token).update(payload).digest("base64");
    const actual = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    return actual.length === expectedBuffer.length && crypto.timingSafeEqual(actual, expectedBuffer);
  },
  /**
   * Parse inbound webhook payload from Twilio.
   * Twilio sends application/x-www-form-urlencoded data.
   * @param {import("express").Request} req
   * @returns {Promise<{ fromPhoneE164: string, text: string, mediaUrls?: string[] } | null>}
   */
  
  

  async parseInbound(req) {
    const body = req.body ?? {};

    const rawFrom = body.From;
    if (!rawFrom || !rawFrom.startsWith("whatsapp:")) {
      return null;
    }

    const fromPhoneE164 = rawFrom.replace("whatsapp:", "");
    const text = body.Body || "";

    // Handle media attachments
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
    };
  },

  /**
   * Send outbound message via Twilio API.
   * @param {{ to: string, text: string }} msg
   */
  async sendOutbound({ to, text }) {
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const fromNumber = process.env.TWILIO_WHATSAPP_FROM;

    if (!accountSid || !authToken || !fromNumber) {
      console.error("[twilio] Missing TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, or TWILIO_WHATSAPP_FROM");
      throw new Error("Twilio WhatsApp not configured");
    }

    const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;

    // Twilio expects whatsapp: prefix
    const toWhatsApp = to.startsWith("whatsapp:") ? to : `whatsapp:${to}`;
    const fromWhatsApp = fromNumber.startsWith("whatsapp:") ? fromNumber : `whatsapp:${fromNumber}`;

    const params = new URLSearchParams({
      From: fromWhatsApp,
      To: toWhatsApp,
      Body: text,
    });

    const statusCallback = process.env.TWILIO_STATUS_CALLBACK_URL;
    if (statusCallback) params.set("StatusCallback", statusCallback);
    
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Authorization": "Basic " + Buffer.from(`${accountSid}:${authToken}`).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      console.error("[twilio] sendOutbound failed:", response.status, errorBody);
      throw new Error(`Twilio API error: ${response.status}`);
    }

    const result = await response.json();
    console.log("[twilio] queued:", result.sid, "status:", result.status, "to:", toWhatsApp);
  },
  
};
