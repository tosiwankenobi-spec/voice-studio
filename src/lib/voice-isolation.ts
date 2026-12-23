import { creditsFor, PRICES } from "./costs";

/**
 * AI voice isolation (paid Studio Sound panel) — pure logic.
 *
 * Provider facts (ElevenLabs, re-verified 2026-12-23):
 * POST https://api.elevenlabs.io/v1/audio-isolation, multipart form field
 * `audio`, US$0.12/min API billing, returns processed audio bytes.
 * Vocalis prices it in costs.ts as "voice_isolation": 20 credits per
 * started minute, minimum 20. It does NOT count against the premium
 * character cap (it is not TTS). Trial and credit-pack credits spend on
 * it like any other paid kind; it is not trial-blocked.
 *
 * Unlike the free Studio Sound tools, this one is NOT browser-local:
 * the audio is sent to ElevenLabs for processing. Copy must say so.
 */

export const ISOLATION_ENDPOINT = "https://api.elevenlabs.io/v1/audio-isolation";
export const MAX_ISOLATE_SECONDS = 600; // 10 minutes per run (app cap)
export const MAX_ISOLATE_BYTES = 25 * 1024 * 1024; // 25 MB per run (app cap)
export const ISOLATION_CREDITS_PER_MINUTE = PRICES.voice_isolation.credits;

/** Exact Vocalis credit estimate: 20 per started minute, minimum 20. */
export function isolationCredits(seconds: number): number {
  if (!(seconds > 0) || !Number.isFinite(seconds)) return 0;
  return creditsFor("voice_isolation", seconds);
}

/** Formats the provider accepts; validated before any reservation. */
const ISOLATE_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/vnd.wave",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/aac",
  "audio/ogg",
  "audio/webm",
  "audio/flac",
  "audio/x-flac",
]);
const ISOLATE_EXT = /\.(mp3|wav|m4a|mp4|aac|ogg|oga|webm|flac)$/i;

export function isolationFormatOk(type: string, name = ""): boolean {
  const t = type.split(";")[0]!.trim().toLowerCase();
  if (ISOLATE_TYPES.has(t)) return true;
  // Some browsers report an empty/generic type for known audio files.
  if ((t === "" || t === "application/octet-stream") && ISOLATE_EXT.test(name)) return true;
  return false;
}

/** Null when the clip can be isolated; otherwise the plain reason it can't. */
export function isolationBlock(input: {
  seconds: number;
  bytes: number;
  type: string;
  name?: string;
}): string | null {
  if (!(input.seconds > 0) || !Number.isFinite(input.seconds))
    return "We couldn't read that audio's length. Try another file.";
  if (input.seconds > MAX_ISOLATE_SECONDS)
    return `AI voice isolation is limited to ${MAX_ISOLATE_SECONDS / 60} minutes per run. Trim it or split it into parts and isolate each part.`;
  if (input.bytes > MAX_ISOLATE_BYTES)
    return "That file is over 25 MB. Export a smaller copy first.";
  if (input.bytes <= 0) return "That file is empty.";
  if (!isolationFormatOk(input.type, input.name ?? ""))
    return "That file isn't a supported audio format. Use MP3, WAV, M4A, OGG, WebM or FLAC.";
  return null;
}

/** Library label — always AI-labelled. */
export function isolatedLabel(): string {
  return "Voice isolated · AI";
}

export function isolatedText(sourceName: string): string {
  return `AI voice isolation of "${sourceName}" (processed by ElevenLabs). Isolated audio is AI-processed — label it where required.`;
}

export function isolatedFileName(sourceName: string, ext: "mp3" | "wav"): string {
  const clean =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "clip";
  return `${clean}-voice-isolated.${ext}`;
}

export type IsolationDeps = {
  /** Reserve exact credits first; returns the reservation id. */
  reserve: (seconds: number) => Promise<string>;
  /** Refund a reservation exactly (zero its units, restore pack credits). */
  refund: (reservationId: string) => Promise<unknown>;
  fetchFn: typeof fetch;
  apiKey: string;
  file: Blob;
  fileName: string;
  seconds: number;
  /** Map a non-OK provider response to an Error (elevenFailure). */
  failure: (res: Response) => Promise<Error>;
};

/**
 * Reserve → call ElevenLabs → return audio bytes. ANY provider failure
 * (HTTP error, network, empty body) refunds the reservation before
 * rethrowing, and the error names ElevenLabs and says the user wasn't
 * charged. Validation happens in the caller before this runs, so a
 * rejected clip never reserves at all.
 */
export async function runVoiceIsolation(
  deps: IsolationDeps,
): Promise<{ audio: Uint8Array; mime: string; credits: number }> {
  const credits = isolationCredits(deps.seconds);
  const reservation = await deps.reserve(deps.seconds);
  try {
    const form = new FormData();
    form.append("audio", deps.file, deps.fileName || "recording.mp3");
    const res = await deps.fetchFn(ISOLATION_ENDPOINT, {
      method: "POST",
      headers: { "xi-api-key": deps.apiKey },
      body: form,
    });
    if (!res.ok) throw await deps.failure(res);
    const audio = new Uint8Array(await res.arrayBuffer());
    if (!audio.length) throw new Error("ElevenLabs returned no audio.");
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    return { audio, mime: type.startsWith("audio/") ? type : "audio/mpeg", credits };
  } catch (e) {
    await deps.refund(reservation).catch(() => undefined);
    const msg = e instanceof Error ? e.message : String(e);
    if (/weren't charged/i.test(msg)) throw e;
    throw new Error(
      `ElevenLabs voice isolation failed${msg ? `: ${msg.slice(0, 300)}` : ""}. You weren't charged any Vocalis credits for this attempt.`,
    );
  }
}
