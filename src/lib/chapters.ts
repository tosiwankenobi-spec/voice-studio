/**
 * Chapter splitter — find chapter breaks in a long recording at its
 * long pauses, then split it into numbered files + a YouTube-format
 * chapters.txt.
 *
 * Pure, browser-local DSP reusing the silence trimmer's RMS windows
 * (src/lib/silence-trim.ts). Free, no credits, nothing leaves the
 * device until Save, and the original is never overwritten.
 *
 * Honest limits: detection is pause-based, not speech-aware — a long
 * thoughtful pause inside a chapter looks exactly like a chapter
 * break, and a break with music or room tone under it won't be found.
 * Titles default to "Chapter N" and are the user's to edit. No
 * embedded ID3/MP4 chapter markers are written; chapters.txt is the
 * honest, portable version.
 */

import { batchFileNames } from "./batch";
import { SILENCE_WINDOW_SECONDS, windowLevelsDb } from "./silence-trim";

export type ChapterSettings = {
  /** RMS window level (dBFS) below which audio counts as silence. */
  thresholdDb: number;
  /** Only pauses at least this long (seconds) can be chapter breaks. */
  minPause: number;
  /** Chapters shorter than this (seconds) merge into a neighbour. */
  minChapter: number;
};

export const DEFAULT_CHAPTER_SETTINGS: ChapterSettings = {
  thresholdDb: -45,
  minPause: 2,
  minChapter: 20,
};

/** Bulk-save / zip cap — more chapters than this is a settings problem. */
export const MAX_CHAPTERS = 50;

export type Chapter = {
  index: number;
  /** Start in the original, seconds (break = midpoint of the pause). */
  start: number;
  end: number;
  seconds: number;
  /** The pause that created this chapter's start (null for chapter 1). */
  pauseSeconds: number | null;
};

export type ChapterPlan = {
  chapters: Chapter[];
  originalSeconds: number;
  /** Whole clip sits below the threshold — one chapter, UI warns. */
  allSilent: boolean;
  /** Breaks dropped by the MAX_CHAPTERS cap. */
  droppedBreaks: number;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);

export function sanitizeChapterSettings(s: ChapterSettings): ChapterSettings {
  return {
    thresholdDb: clamp(finite(s.thresholdDb, -45), -70, -20),
    minPause: clamp(finite(s.minPause, 2), 0.5, 10),
    minChapter: clamp(finite(s.minChapter, 20), 1, 600),
  };
}

export function defaultChapterTitle(index: number): string {
  return `Chapter ${index + 1}`;
}

/**
 * Detect chapters. Interior silent runs ≥ minPause are candidate
 * breaks at the pause midpoint (each split file keeps half the pause).
 * A break is accepted only when the chapter it ends AND the audio
 * remaining after it are both at least minChapter long — short
 * segments merge into their neighbour instead of becoming chapters.
 */
export function detectChapters(
  channels: Float32Array[],
  sampleRate: number,
  rawSettings: ChapterSettings,
): ChapterPlan {
  const settings = sanitizeChapterSettings(rawSettings);
  const length = channels[0]?.length ?? 0;
  const originalSeconds = sampleRate ? length / sampleRate : 0;
  const single: ChapterPlan = {
    chapters: originalSeconds
      ? [{ index: 0, start: 0, end: originalSeconds, seconds: originalSeconds, pauseSeconds: null }]
      : [],
    originalSeconds,
    allSilent: false,
    droppedBreaks: 0,
  };
  if (!length || !sampleRate) return { ...single, chapters: [] };

  const levels = windowLevelsDb(channels, sampleRate);
  const silent = levels.map((db) => db < settings.thresholdDb);
  if (silent.every(Boolean)) return { ...single, allSilent: true };

  // Candidate breaks: interior silent runs long enough.
  const candidates: Array<{ at: number; pauseSeconds: number }> = [];
  let runStart: number | null = null;
  for (let i = 0; i <= silent.length; i++) {
    const isSilent = i < silent.length && silent[i];
    if (isSilent && runStart === null) runStart = i;
    if (!isSilent && runStart !== null) {
      const start = runStart * SILENCE_WINDOW_SECONDS;
      const end = Math.min(originalSeconds, i * SILENCE_WINDOW_SECONDS);
      const interior = runStart > 0 && i < silent.length;
      if (interior && end - start >= settings.minPause) {
        candidates.push({ at: (start + end) / 2, pauseSeconds: end - start });
      }
      runStart = null;
    }
  }

  const breaks: Array<{ at: number; pauseSeconds: number }> = [];
  let chapterStart = 0;
  let droppedBreaks = 0;
  for (const candidate of candidates) {
    const endsLongEnough = candidate.at - chapterStart >= settings.minChapter;
    const leavesLongEnough = originalSeconds - candidate.at >= settings.minChapter;
    if (!endsLongEnough || !leavesLongEnough) continue; // merge short segment
    if (breaks.length >= MAX_CHAPTERS - 1) {
      droppedBreaks++;
      continue;
    }
    breaks.push(candidate);
    chapterStart = candidate.at;
  }

  const starts = [0, ...breaks.map((b) => b.at)];
  const chapters = starts.map((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1]! : originalSeconds;
    return {
      index: i,
      start,
      end,
      seconds: Math.max(0, end - start),
      pauseSeconds: i === 0 ? null : breaks[i - 1]!.pauseSeconds,
    };
  });
  return { chapters, originalSeconds, allSilent: false, droppedBreaks };
}

/** Slice one chapter's samples out of the original channels (a copy). */
export function sliceChapter(
  channels: Float32Array[],
  sampleRate: number,
  chapter: Pick<Chapter, "start" | "end">,
): Float32Array[] {
  const length = channels[0]?.length ?? 0;
  const from = clamp(Math.round(chapter.start * sampleRate), 0, length);
  const to = clamp(Math.round(chapter.end * sampleRate), from, length);
  return channels.map((ch) => ch.slice(from, to));
}

/** m:ss for chapter lists (h:mm:ss past an hour). */
export function formatChapterTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(finite(totalSeconds, 0)));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

/** YouTube timestamp: 00:00, 04:35, 1:02:03 — minutes always 2-digit. */
export function formatYoutubeTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(finite(totalSeconds, 0)));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

/**
 * YouTube-format chapters.txt: "00:00 Title" lines, first chapter
 * forced to 00:00 (YouTube requires it), ascending starts, blank
 * titles fall back to the default. Titles are single-line cleaned.
 */
export function youtubeChaptersText(
  chapters: readonly Pick<Chapter, "start">[],
  titles: readonly string[],
): string {
  const lines = chapters.map((chapter, i) => {
    const title =
      (titles[i] ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || defaultChapterTitle(i);
    const at = i === 0 ? 0 : chapter.start;
    return `${formatYoutubeTime(at)} ${title}`;
  });
  return lines.length ? `${lines.join("\n")}\n` : "";
}

/**
 * YouTube chapter rules worth warning about: at least 3 chapters,
 * each at least 10 seconds, first at 00:00 (ours always is).
 */
export function youtubeChapterWarnings(chapters: readonly Pick<Chapter, "seconds">[]): string[] {
  const warnings: string[] = [];
  if (chapters.length < 3)
    warnings.push(
      `YouTube needs at least 3 chapters to show them — this split has ${chapters.length}.`,
    );
  const short = chapters.filter((c) => c.seconds < 10).length;
  if (short)
    warnings.push(
      `${short} chapter${short === 1 ? " is" : "s are"} under 10 seconds — YouTube ignores chapters shorter than that.`,
    );
  return warnings;
}

/** Numbered split filenames via the Batch naming rules: 01-title.mp3… */
export function chapterFileNames(titles: readonly string[], ext: string): string[] {
  return batchFileNames(
    titles.map((title, i) => ({ title: title.trim() || defaultChapterTitle(i), ext })),
  );
}

export function chaptersZipName(sourceName: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  return `${base} - chapters.zip`;
}

/* ---------------- Publish Kit handoff ---------------- */

export const publishChaptersKey = "vocalis:publish-chapters";

/** Validate a chapters.txt handoff (plain text, bounded, timestamp-led). */
export function readPublishChaptersHandoff(raw: string | null): string | null {
  if (!raw || raw.length > 20000) return null;
  const lines = raw.trim().split("\n");
  if (!lines.length || lines.length > MAX_CHAPTERS) return null;
  if (!lines.every((line) => /^\d{1,2}:\d{2}(:\d{2})?\s+\S/.test(line.trim()))) return null;
  return `${lines.map((l) => l.trim()).join("\n")}\n`;
}
