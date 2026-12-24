import { geminiEnvKey } from "./env.server";
import { ProviderFailureError, providerFailureError } from "./provider-error";

/**
 * Direct Google Gemini API (Lovable-exit Phase 1). When GEMINI_API_KEY is
 * present in project secrets, stock voices and translation go straight to
 * Google; when absent, callers fall back to the Lovable AI gateway exactly
 * as before, so publishing this code before the secret exists is safe.
 */

export const GEMINI_TTS_MODEL = "gemini-3.8-flash-tts";
export const GEMINI_TEXT_MODEL = "gemini-3.8-flash";
/**
 * Nano Banana 2.1: US$0.0336 per 1K image (Google pricing, Dec 2026).
 * Model id re-verified 2026-12-24 against Google's image-generation model
 * list (docs.cloud.google.com/gemini/platform/models/capabilities/
 * image-generation lists gemini-nano-banana-2.1) — the id is valid. The
 * Dec 23 429s are quota, not a bad model: Gemini image models are
 * paid-tier only, so a key whose Google project is on the free tier (or
 * whose paid quota/billing is not active for that project) gets
 * 429 RESOURCE_EXHAUSTED with a free-tier limit of 0 on every call while
 * text/TTS on the same key keep working.
 */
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
 * A 429 that retrying cannot fix: the Google project's quota for this
 * model is zero (free tier — image models are paid-tier only) or its
 * billing/quota is exhausted. Google's message carries markers like
 * "generate_content_free_tier_requests, limit: 0" or "check your plan
 * and billing details". Transient per-minute rate limits carry none of
 * the zero-limit markers and are worth a bounded retry.
 */
export function isGeminiQuotaExhausted(detail: string): boolean {
  const text = String(detail ?? "");
  // Note: RESOURCE_EXHAUSTED alone is not a marker — Google puts it on
  // transient per-minute 429s too, and those are worth retrying.
  return (
    /free[_ ]tier/i.test(text) ||
    /limit:\s*0\b/.test(text) ||
    /check your plan and billing/i.test(text)
  );
}

/**
 * How long Google asked us to wait before retrying, in ms, or null when
 * it gave no usable hint. Reads the Retry-After header (seconds), the
 * RetryInfo detail ("retryDelay": "11.9s"), and the prose form
 * ("Please retry in 11.893s") in that order.
 */
export function geminiRetryDelayMs(
  detail: string,
  retryAfterHeader?: string | null,
): number | null {
  const headerSeconds = Number(retryAfterHeader);
  if (retryAfterHeader && Number.isFinite(headerSeconds) && headerSeconds >= 0)
    return Math.round(headerSeconds * 1000);
  const text = String(detail ?? "");
  const structured = /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(text);
  if (structured) return Math.round(Number(structured[1]) * 1000);
  const prose = /retry in ([\d.]+)\s*s/i.exec(text);
  if (prose) return Math.round(Number(prose[1]) * 1000);
  return null;
}

/** Bounded backoff for transient image 429s: at most 2 retries. */
export const GEMINI_IMAGE_MAX_ATTEMPTS = 3;
const GEMINI_IMAGE_BACKOFF_MS = [1000, 3000] as const;
/** Never hold the request open longer than this on Google's hint. */
const GEMINI_IMAGE_MAX_WAIT_MS = 10000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * One image direct from Gemini (Jeff's own key) — replaces the Lovable
 * gateway image model, which 502s while gateway credits are out.
 * Returns base64 image data; throws a refundable ProviderFailureError
 * naming Google Gemini on any provider-side failure, so the route's
 * refund path stays intact and the user is never charged for a failure.
 *
 * Transient 429s (per-minute rate limit) retry with backoff, honouring
 * Google's retry hint up to a cap. Quota-exhausted 429s (zero free-tier
 * limit / billing) fail immediately with a message that says so —
 * retrying those only delays the same answer.
 */
export async function generateGeminiImage(
  prompt: string,
  options?: { sleepMs?: (ms: number) => Promise<void> },
): Promise<{ b64: string; mime: string }> {
  const key = geminiKey();
  if (!key) throw new Error("AI is not configured.");
  const wait = options?.sleepMs ?? sleep;
  for (let attempt = 1; attempt <= GEMINI_IMAGE_MAX_ATTEMPTS; attempt++) {
    const res = await fetch(`${GEMINI_BASE}/models/${GEMINI_IMAGE_MODEL}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["IMAGE"] },
      }),
    });
    if (res.ok) {
      const j = (await res.json()) as {
        candidates?: {
          content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] };
        }[];
      };
      const part = j.candidates?.[0]?.content?.parts?.find((x) => x.inlineData?.data);
      if (!part?.inlineData?.data) {
        throw new ProviderFailureError(
          "Vocalis's image provider (Google Gemini) returned no image. You weren't charged any Vocalis credits for this attempt. Try a different description.",
          "gemini",
          502,
        );
      }
      return { b64: part.inlineData.data, mime: part.inlineData.mimeType || "image/png" };
    }
    if (res.status !== 429) throw await geminiFailure(res);
    const body = await res.text().catch(() => "");
    let detail = body;
    try {
      const j = JSON.parse(body);
      detail = String(j?.error?.message ?? j?.message ?? body);
    } catch {
      /* Keep the provider response when it is not JSON. */
    }
    if (isGeminiQuotaExhausted(detail) || isGeminiQuotaExhausted(body)) {
      throw new ProviderFailureError(
        "Image generation is temporarily unavailable — Vocalis's image provider (Google Gemini) reports its quota for images is exhausted. You weren't charged any Vocalis credits. Please try again later.",
        "gemini",
        429,
      );
    }
    if (attempt === GEMINI_IMAGE_MAX_ATTEMPTS) {
      throw providerFailureError("gemini", 429, detail);
    }
    const hinted = geminiRetryDelayMs(body, res.headers.get("retry-after"));
    const backoff = GEMINI_IMAGE_BACKOFF_MS[attempt - 1] ?? 3000;
    await wait(Math.min(Math.max(hinted ?? 0, backoff), GEMINI_IMAGE_MAX_WAIT_MS));
  }
  // Unreachable: the loop returns or throws on every attempt.
  throw providerFailureError("gemini", 429);
}
