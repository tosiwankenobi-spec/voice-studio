import { geminiEnvKey } from "./env.server";
import { providerFailureError } from "./provider-error";

/**
 * Direct Google Gemini API (Lovable-exit Phase 1). When GEMINI_API_KEY is
 * present in project secrets, stock voices and translation go straight to
 * Google; when absent, callers fall back to the Lovable AI gateway exactly
 * as before, so publishing this code before the secret exists is safe.
 */

export const GEMINI_TTS_MODEL = "gemini-3.8-flash-tts";
export const GEMINI_TEXT_MODEL = "gemini-3.8-flash";
/** Nano Banana 2.1: US$0.0336 per 1K image (Google pricing, Dec 2026). */
export const GEMINI_IMAGE_MODEL = "gemini-nano-banana-2.1";
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

export function geminiKey(): string | null {
  // Accept canonical GEMINI_API_KEY plus saved-name variants such as
  // Gemini_api_key; see env.server.ts for the resolution order.
  return geminiEnvKey();
}

export async function geminiFailure(res: Response) {
  const body = await res.text();
  let msg = body;
  try {
    const j = JSON.parse(body);
    msg = j?.error?.message ?? j?.message ?? body;
  } catch {
    /* Keep the provider response when it is not JSON. */
  }
  return providerFailureError("gemini", res.status, String(msg));
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Wrap raw 16-bit PCM in a WAV header so stitching/players see a real file. */
export function pcmToWav(pcm: Uint8Array, sampleRate = 24000, channels = 1): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const view = new DataView(out.buffer);
  const tag = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
  };
  tag(0, "RIFF");
  view.setUint32(4, 36 + pcm.length, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

/**
 * One stock-voice chunk direct from Gemini. Response is base64 audio in
 * candidates[0].content.parts[].inlineData — WAV, or raw PCM (audio/L16)
 * which we wrap. Returns WAV bytes + mime for the existing stitcher.
 */
export async function synthesizeGeminiDirect(
  text: string,
  voiceName: string,
): Promise<{ audio: Uint8Array; mime: string }> {
  const key = geminiKey();
  if (!key) throw new Error("AI is not configured.");
  const res = await fetch(`${GEMINI_BASE}/models/${GEMINI_TTS_MODEL}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName } },
        },
      },
    }),
  });
  if (!res.ok) throw await geminiFailure(res);
  const j = (await res.json()) as {
    candidates?: {
      content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] };
    }[];
  };
  const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part?.inlineData?.data) throw new Error("Gemini returned no audio — try again.");
  const bytes = fromBase64(part.inlineData.data);
  const mime = part.inlineData.mimeType || "audio/wav";
  const isRiff = bytes.length > 4 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF";
  if (isRiff || mime.includes("wav")) return { audio: bytes, mime: "audio/wav" };
  const rate = Number(/rate=(\d+)/.exec(mime)?.[1] ?? 24000);
  return { audio: pcmToWav(bytes, rate || 24000), mime: "audio/wav" };
}

/**
 * Gemini text/chat via Google's OpenAI-compatible endpoint — same
 * chat-completions shape the gateway used, so translation and the
 * word-timing fallback keep their request/response handling.
 */
export async function geminiChatCompletion(body: Record<string, unknown>): Promise<Response> {
  const key = geminiKey();
  if (!key) throw new Error("AI is not configured.");
  return fetch(`${GEMINI_BASE}/openai/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: GEMINI_TEXT_MODEL, ...body }),
  });
}

/** Translate via Gemini direct; returns the model's raw reply text. */
export async function translateWithGemini(system: string, user: string): Promise<string> {
  const res = await geminiChatCompletion({
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });
  if (!res.ok) throw await geminiFailure(res);
  const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = j.choices?.[0]?.message?.content ?? "";
  if (!text.trim()) throw new Error("Gemini returned nothing.");
  return text;
}

/**
 * One image direct from Gemini (Jeff's own key) — replaces the Lovable
 * gateway image model, which 502s while gateway credits are out.
 * Returns base64 image data; throws a refundable ProviderFailureError
 * naming Google Gemini on any provider-side failure.
 */
export async function generateGeminiImage(
  prompt: string,
): Promise<{ b64: string; mime: string }> {
  const key = geminiKey();
  if (!key) throw new Error("AI is not configured.");
  const res = await fetch(`${GEMINI_BASE}/models/${GEMINI_IMAGE_MODEL}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseModalities: ["IMAGE"] },
    }),
  });
  if (!res.ok) throw await geminiFailure(res);
  const j = (await res.json()) as {
    candidates?: {
      content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] };
    }[];
  };
  const part = j.candidates?.[0]?.content?.parts?.find((x) => x.inlineData?.data);
  if (!part?.inlineData?.data) {
    const { ProviderFailureError } = await import("./provider-error");
    throw new ProviderFailureError(
      "Vocalis's image provider (Google Gemini) returned no image. You weren't charged any Vocalis credits for this attempt. Try a different description.",
      "gemini",
      502,
    );
  }
  return { b64: part.inlineData.data, mime: part.inlineData.mimeType || "image/png" };
}
