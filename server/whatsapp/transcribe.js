// Voice notes: turn a WhatsApp voice note into text, so it goes through the
// same steps as a typed message. Uses OpenRouter's speech-to-text endpoint,
// so it needs no key beyond OPENROUTER_API_KEY.
//
//   WHATSAPP_VOICE                  0 turns voice notes off (they get a "please type" reply)
//   WHATSAPP_TRANSCRIBE_MODEL       default openai/gpt-4o-mini-transcribe
//   WHATSAPP_TRANSCRIBE_LANGUAGE    optional ISO-639-1 hint ("en"); auto-detected if unset
//   WHATSAPP_VOICE_MAX_BYTES        largest voice note transcribed, default 2 MB (~15 min)
//   WHATSAPP_AI_TIMEOUT_MS          per-request timeout, default 20000 (shared with the agent)

const TRANSCRIBE_URL = "https://openrouter.ai/api/v1/audio/transcriptions";
export const DEFAULT_TRANSCRIBE_MODEL = "openai/gpt-4o-mini-transcribe";
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

// Words the farmers use that a general model may mishear. Only some
// providers read the prompt; the others ignore it.
const VOCABULARY_PROMPT =
  "A farmer in Uganda asks Agribridge, a WhatsApp assistant, about crop prices, " +
  "stock, payments or statements. Words: maize, beans, coffee, robusta, arabica, " +
  "sorghum, millet, cassava, matooke, groundnuts, simsim, soya, UGX, shillings, " +
  "kilos, bags, Kampala, Gulu, Mbale, Masaka, Lira.";

/** Whether voice notes are transcribed, and if not, why not. */
export function voiceStatus() {
  if (process.env.WHATSAPP_VOICE === "0") {
    return { enabled: false, reason: "WHATSAPP_VOICE=0 turns voice notes off" };
  }
  if (!process.env.OPENROUTER_API_KEY) {
    return { enabled: false, reason: "OPENROUTER_API_KEY is not set on this deployment" };
  }
  return { enabled: true, model: transcribeModel(), maxBytes: voiceMaxBytes() };
}

export function transcribeModel() {
  return process.env.WHATSAPP_TRANSCRIBE_MODEL || DEFAULT_TRANSCRIBE_MODEL;
}

export function voiceMaxBytes() {
  const n = Number(process.env.WHATSAPP_VOICE_MAX_BYTES);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_BYTES;
}

/**
 * The format name OpenRouter expects, from a WhatsApp MIME type.
 * Voice notes are "audio/ogg; codecs=opus"; attached audio files can be others.
 */
export function audioFormat(mimeType) {
  const type = String(mimeType || "").split(";")[0].trim().toLowerCase();
  const formats = {
    "audio/ogg": "ogg",
    "audio/opus": "ogg",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/mp4": "m4a",
    "audio/m4a": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "aac",
    "audio/amr": "amr",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/webm": "webm",
    "audio/flac": "flac",
  };
  return formats[type] ?? "ogg";
}

/**
 * Transcribe audio bytes.
 * @param {{ bytes: Buffer | Uint8Array, mimeType?: string }} audio
 * @returns {Promise<{ text: string, cost?: number }>} text is "" when nothing was said
 * @throws when the key is missing or the request fails
 */
export async function transcribeAudio({ bytes, mimeType }) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY is not set");

  const body = {
    model: transcribeModel(),
    input_audio: { data: Buffer.from(bytes).toString("base64"), format: audioFormat(mimeType) },
    prompt: VOCABULARY_PROMPT,
    temperature: 0,
  };
  if (process.env.WHATSAPP_TRANSCRIBE_LANGUAGE) body.language = process.env.WHATSAPP_TRANSCRIBE_LANGUAGE;

  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };
  if (process.env.OPENROUTER_SITE_URL) headers["HTTP-Referer"] = process.env.OPENROUTER_SITE_URL;
  if (process.env.OPENROUTER_SITE_NAME) headers["X-Title"] = process.env.OPENROUTER_SITE_NAME;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Number(process.env.WHATSAPP_AI_TIMEOUT_MS) || 20000);
  let res;
  try {
    res = await fetch(TRANSCRIBE_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`OpenRouter transcription HTTP ${res.status} for ${body.model}: ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  return { text: String(data?.text ?? "").trim(), cost: data?.usage?.cost };
}
