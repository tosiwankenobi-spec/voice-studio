import { creditsFor } from "./costs";

/**
 * Voice changer (speech-to-speech) pure logic.
 *
 * Provider facts (ElevenLabs docs/pricing, checked 2026-12-21):
 * POST /v1/speech-to-speech/{voice_id}, model eleven_multilingual_sts_v2,
 * billed by input duration at 1,000 ElevenLabs credits per minute
 * (US$0.12/min via API), max 5 minutes and 50 MB per conversion, available
 * on every plan with API access. Vocalis prices it in costs.ts as
 * "voice_changer" (20 credits per minute, minimum 1) and counts it against
 * the shared premium-voice cap at 1,000 character-equivalents per minute.
 */

export const VOICE_CHANGER_MODEL = "eleven_multilingual_sts_v2";
export const MAX_CHANGE_SECONDS = 300; // provider hard limit: 5 minutes
export const MAX_CHANGE_BYTES = 25 * 1024 * 1024; // app upload cap, same as recordings
/** ElevenLabs credits (== premium character-equivalents) per minute of input. */
export const CHANGE_CHAR_EQUIV_PER_MINUTE = 1000;

export type ChangeSource = "record" | "upload" | "library";
export type ChangeState = "idle" | "ready" | "converting" | "done" | "failed";

/** Exact Vocalis credit estimate for converting `seconds` of audio. */
export function changeCredits(seconds: number): number {
  if (!(seconds > 0)) return 0;
  return creditsFor("voice_changer", seconds);
}

/** Premium-cap character-equivalents a conversion of `seconds` consumes. */
export function changeCharEquiv(seconds: number): number {
  if (!(seconds > 0)) return 0;
  return Math.ceil((seconds / 60) * CHANGE_CHAR_EQUIV_PER_MINUTE);
}

/** Null when the source is convertible; otherwise the plain reason it isn't. */
export function changeBlock(input: {
  seconds: number;
  bytes: number;
  type: string;
}): string | null {
  if (!(input.seconds > 0) || !Number.isFinite(input.seconds))
    return "We couldn't read that audio's length. Try another file.";
  if (input.seconds > MAX_CHANGE_SECONDS)
    return `Voice changing is limited to ${MAX_CHANGE_SECONDS / 60} minutes per conversion — that's the voice provider's cap, not a recording limit (you can record up to 30 minutes). Trim it or split it into parts and convert each part.`;
  if (input.bytes > MAX_CHANGE_BYTES)
    return "That file is over 25 MB. Export a smaller copy first.";
  if (input.bytes <= 0) return "That file is empty.";
  if (!input.type.startsWith("audio/") && !input.type.startsWith("video/"))
    return "That file isn't audio.";
  return null;
}

/** State machine: a new source or target voice invalidates a finished result. */
export function nextChangeState(
  state: ChangeState,
  event: "source" | "convert" | "done" | "fail" | "reset",
): ChangeState {
  switch (event) {
    case "reset":
      return "idle";
    case "source":
      return state === "converting" ? state : "ready";
    case "convert":
      return state === "ready" || state === "done" || state === "failed" ? "converting" : state;
    case "done":
      return state === "converting" ? "done" : state;
    case "fail":
      return state === "converting" ? "failed" : state;
  }
}

/** Library label + disclosure text for a converted clip. Always AI-labelled. */
export function convertedLabel(voiceName: string): string {
  return `Voice changer · ${voiceName} (AI-generated)`;
}

export function convertedText(sourceName: string, voiceName: string): string {
  return `AI-generated voice conversion of "${sourceName}" into ${voiceName}. Converted audio is AI-generated — label it where required.`;
}

export function convertedFileName(sourceName: string, voiceName: string): string {
  const clean = (s: string) =>
    s
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "clip";
  return `${clean(sourceName)}-as-${clean(voiceName)}.mp3`;
}

/** "0:07" / "2:35" duration label. */
export function formatChangeDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
