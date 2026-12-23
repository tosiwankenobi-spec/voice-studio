import { creditsFor } from "./costs";
import { spokenChars } from "./emotion-tags";
import { toSrt, toVtt } from "./captions";

/**
 * Dubbing studio pipeline: transcribe → translate → revoice.
 * Pure logic only — estimates price each stage from costs.ts exactly as the
 * server ledger charges it, segment timing is preserved across translation,
 * and nothing here spends credits.
 */

export type DubSegment = {
  id: string;
  /** Seconds from the start of the original recording (estimated for pasted text). */
  start: number;
  end: number;
  source: string;
  translation: string;
};

export type TimedWordLike = { w: string; s: number; e: number };

export const MAX_DUB_BYTES = 25 * 1024 * 1024;
export const MAX_DUB_SECONDS = 15 * 60;
export const MAX_DUB_CHARS = 20_000;
export const MAX_DUB_SEGMENTS = 200;

/** Plain-language reason a source file can't be dubbed, or null when it can. */
export function dubSourceBlock(opts: {
  seconds: number;
  bytes: number;
  type: string;
}): string | null {
  if (!opts.type.startsWith("audio/") && !opts.type.startsWith("video/"))
    return "That file isn't audio or video.";
  if (opts.bytes > MAX_DUB_BYTES) return "Recordings must be under 25 MB.";
  if (!(opts.seconds > 0)) return "We couldn't read that recording's length.";
  if (opts.seconds > MAX_DUB_SECONDS)
    return "Dubbing is limited to 15 minutes per recording. Trim it first.";
  return null;
}

/**
 * Transcription estimate. The server charges `transcription` plus word
 * timing (ElevenLabs Scribe at 2 credits/min when it succeeds, otherwise
 * the AI fallback at 1/min; a failed Scribe attempt can add the fallback).
 * We quote the expected total and the worst case honestly.
 */
export function transcribeEstimate(seconds: number): {
  base: number;
  expected: number;
  worst: number;
} {
  const base = creditsFor("transcription", seconds);
  const scribe = creditsFor("word_timings_elevenlabs", seconds);
  const fallback = creditsFor("word_timings_ai", seconds);
  return { base, expected: base + scribe, worst: base + scribe + fallback };
}

export function translateCredits(chars: number): number {
  return creditsFor("translation", chars);
}

export type DubVoiceKind = "stock" | "premium" | "copied";

/** Revoice estimate: stock 4cr/1,000 spoken chars, premium/copied 12cr/1,000. Tags never count. */
export function revoiceCredits(kind: DubVoiceKind, text: string): number {
  return creditsFor(kind === "stock" ? "tts" : "cloned_tts", spokenChars(text));
}

export type DubStage = "source" | "transcribed" | "translated" | "revoiced";
export type DubEvent =
  "transcribe" | "translate" | "revoice" | "edit-source" | "edit-translation" | "reset";

/**
 * Pipeline state machine. Editing the source invalidates translation and
 * dub; editing the translation invalidates only the dub. Completed stages
 * are kept when a later stage fails (failure is not an event here).
 */
export function nextDubStage(stage: DubStage, event: DubEvent): DubStage {
  switch (event) {
    case "reset":
      return "source";
    case "transcribe":
      return "transcribed";
    case "translate":
      return stage === "source" ? stage : "translated";
    case "revoice":
      return stage === "translated" || stage === "revoiced" ? "revoiced" : stage;
    case "edit-source":
      return stage === "source" ? stage : "transcribed";
    case "edit-translation":
      return stage === "revoiced" ? "translated" : stage;
  }
}

const SENTENCE_END = /[.!?…]["'”’)]?$/;

/**
 * Group timed words into caption-sized segments: break on sentence ends,
 * pauses over 0.9s, ~90 characters, or ~7 seconds — whichever comes first.
 */
export function segmentsFromWords(words: readonly TimedWordLike[]): DubSegment[] {
  const clean = words.filter((w) => w.w.trim() && w.e >= w.s);
  const segments: DubSegment[] = [];
  let current: TimedWordLike[] = [];
  const flush = () => {
    if (!current.length) return;
    segments.push({
      id: `seg-${segments.length}`,
      start: Math.round(current[0]!.s * 100) / 100,
      end: Math.round(current[current.length - 1]!.e * 100) / 100,
      source: current.map((w) => w.w).join(" "),
      translation: "",
    });
    current = [];
  };
  for (const word of clean) {
    const prev = current[current.length - 1];
    if (prev) {
      const chars = current.reduce((a, w) => a + w.w.length + 1, 0);
      const span = prev.e - current[0]!.s;
      if (word.s - prev.e > 0.9 || chars > 90 || span > 7) flush();
    }
    current.push(word);
    if (SENTENCE_END.test(word.w)) flush();
    if (segments.length >= MAX_DUB_SEGMENTS) break;
  }
  flush();
  return segments.slice(0, MAX_DUB_SEGMENTS);
}

/** Split pasted transcript text into sentence segments with estimated timing. */
export function segmentsFromText(text: string, seconds = 0): DubSegment[] {
  const sentences = text
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_DUB_SEGMENTS);
  const totalChars = sentences.reduce((a, s) => a + s.length, 0) || 1;
  const totalSeconds = seconds > 0 ? seconds : Math.max(1, totalChars / 15);
  let at = 0;
  return sentences.map((source, i) => {
    const span = Math.max(0.4, (source.length / totalChars) * totalSeconds);
    const seg: DubSegment = {
      id: `seg-${i}`,
      start: Math.round(at * 100) / 100,
      end: Math.round((at + span) * 100) / 100,
      source,
      translation: "",
    };
    at += span;
    return seg;
  });
}

/** Attach translations line-for-line; segment timing is untouched. */
export function applyTranslations(
  segments: readonly DubSegment[],
  lines: readonly string[],
): DubSegment[] {
  return segments.map((s, i) => ({ ...s, translation: (lines[i] ?? "").trim() }));
}

export function joinedTranslation(segments: readonly DubSegment[]): string {
  return segments
    .map((s) => s.translation.trim())
    .filter(Boolean)
    .join(" ");
}

export function sourceChars(segments: readonly DubSegment[]): number {
  return segments.reduce((a, s) => a + s.source.length, 0);
}

/**
 * Scale segment timing onto the dubbed clip's real duration so captions
 * and sync-highlight follow the dub, not the original. Segment-level only —
 * never word-accurate, and the UI says so.
 */
export function scaledSegments(
  segments: readonly DubSegment[],
  originalSeconds: number,
  dubbedSeconds: number,
): DubSegment[] {
  if (!(originalSeconds > 0) || !(dubbedSeconds > 0)) return segments.map((s) => ({ ...s }));
  const ratio = dubbedSeconds / originalSeconds;
  return segments.map((s) => ({
    ...s,
    start: Math.round(s.start * ratio * 100) / 100,
    end: Math.round(Math.max(s.end * ratio, s.start * ratio + 0.3) * 100) / 100,
  }));
}

/** Index of the segment playing at `t` seconds, or -1. */
export function activeSegment(segments: readonly DubSegment[], t: number): number {
  return segments.findIndex((s) => t >= s.start && t < s.end);
}

export function dubCaptionFile(segments: readonly DubSegment[], format: "srt" | "vtt"): string {
  const cues = segments
    .filter((s) => s.translation.trim())
    .map((s) => ({ text: s.translation.trim(), s: s.start, e: s.end }));
  return format === "vtt" ? toVtt(cues) : toSrt(cues);
}

export function dubbedLabel(languageName: string, voiceName: string): string {
  return `Dubbed · ${languageName} · ${voiceName} (AI-generated)`;
}

export function dubbedText(languageName: string, translation: string): string {
  return `${translation}\n\nAI-generated dub in ${languageName}, made with Vocalis. Segment timing is approximate; no lip-sync.`;
}

export function dubbedFileName(languageCode: string, ext: string): string {
  return `vocalis-dub-${languageCode}.${ext}`;
}

/* ---------------- Timeline handoff ---------------- */

export type DubTimelineHandoff = {
  title: string;
  path: string;
  seconds: number;
  text: string;
  captions: { start: number; end: number; text: string }[];
};

export function dubbingTimelineKey(userId: string) {
  return `vocalis:dubbing-timeline:${userId}`;
}

/** Validate a session handoff of a finished dub (own private path only). */
export function readDubbingTimelineHandoff(
  raw: string | null,
  userId: string,
): DubTimelineHandoff | null {
  if (!raw) return null;
  try {
    const e = JSON.parse(raw) as Partial<DubTimelineHandoff>;
    if (
      typeof e.title !== "string" ||
      typeof e.path !== "string" ||
      !e.path.startsWith(`${userId}/`) ||
      typeof e.seconds !== "number" ||
      !(e.seconds > 0) ||
      e.seconds > 4 * 3600 ||
      !Array.isArray(e.captions) ||
      e.captions.length > MAX_DUB_SEGMENTS
    )
      return null;
    const captions: DubTimelineHandoff["captions"] = [];
    for (const c of e.captions) {
      if (
        typeof c?.text !== "string" ||
        typeof c?.start !== "number" ||
        typeof c?.end !== "number" ||
        c.start < 0 ||
        c.end <= c.start ||
        c.end > e.seconds + 60
      )
        return null;
      captions.push({ start: c.start, end: c.end, text: c.text.slice(0, 500) });
    }
    return {
      title: e.title.slice(0, 120),
      path: e.path,
      seconds: e.seconds,
      text: typeof e.text === "string" ? e.text.slice(0, 5000) : "",
      captions,
    };
  } catch {
    return null;
  }
}
