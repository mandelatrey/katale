import { describe, it, expect, vi, afterEach } from "vitest";
import { transcribeAudio, audioFormat, voiceStatus, voiceMaxBytes } from "../whatsapp/transcribe.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function mockFetch(response) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
}

describe("transcribeAudio", () => {
  it("sends base64 audio to OpenRouter's speech-to-text endpoint", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-test");
    const fetchSpy = mockFetch(new Response(JSON.stringify({ text: " Price of maize. ", usage: { cost: 0.0001 } })));

    const result = await transcribeAudio({ bytes: Buffer.from("OggS"), mimeType: "audio/ogg; codecs=opus" });

    expect(result).toEqual({ text: "Price of maize.", cost: 0.0001 });
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
    expect(init.headers.Authorization).toBe("Bearer sk-test");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      model: "openai/gpt-4o-mini-transcribe",
      input_audio: { data: Buffer.from("OggS").toString("base64"), format: "ogg" },
      temperature: 0,
    });
    expect(body.prompt).toMatch(/maize/);
    expect(body.language).toBeUndefined();
  });

  it("uses the configured model and language", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-test");
    vi.stubEnv("WHATSAPP_TRANSCRIBE_MODEL", "openai/whisper-1");
    vi.stubEnv("WHATSAPP_TRANSCRIBE_LANGUAGE", "en");
    const fetchSpy = mockFetch(new Response(JSON.stringify({ text: "hi" })));

    await transcribeAudio({ bytes: Buffer.from("x"), mimeType: "audio/mpeg" });
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body).toMatchObject({ model: "openai/whisper-1", language: "en", input_audio: { format: "mp3" } });
  });

  it("throws with the status when OpenRouter refuses", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-test");
    mockFetch(new Response("no such model", { status: 400 }));
    await expect(transcribeAudio({ bytes: Buffer.from("x") })).rejects.toThrow(/HTTP 400.*no such model/);
  });

  it("throws without a key", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    await expect(transcribeAudio({ bytes: Buffer.from("x") })).rejects.toThrow(/OPENROUTER_API_KEY/);
  });
});

describe("voice settings", () => {
  it("maps WhatsApp MIME types to OpenRouter formats", () => {
    expect(audioFormat("audio/ogg; codecs=opus")).toBe("ogg");
    expect(audioFormat("audio/mp4")).toBe("m4a");
    expect(audioFormat("AUDIO/MPEG")).toBe("mp3");
    expect(audioFormat(undefined)).toBe("ogg");
  });

  it("says why voice is off", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-test");
    expect(voiceStatus()).toMatchObject({ enabled: true });
    vi.stubEnv("WHATSAPP_VOICE", "0");
    expect(voiceStatus()).toMatchObject({ enabled: false, reason: expect.stringMatching(/WHATSAPP_VOICE=0/) });
    vi.stubEnv("WHATSAPP_VOICE", "");
    vi.stubEnv("OPENROUTER_API_KEY", "");
    expect(voiceStatus()).toMatchObject({ enabled: false, reason: expect.stringMatching(/OPENROUTER_API_KEY/) });
  });

  it("reads the size cap, defaulting to 2 MB", () => {
    expect(voiceMaxBytes()).toBe(2 * 1024 * 1024);
    vi.stubEnv("WHATSAPP_VOICE_MAX_BYTES", "500000");
    expect(voiceMaxBytes()).toBe(500000);
    vi.stubEnv("WHATSAPP_VOICE_MAX_BYTES", "nonsense");
    expect(voiceMaxBytes()).toBe(2 * 1024 * 1024);
  });
});
