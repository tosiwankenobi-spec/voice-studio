/**
 * Teleprompter (/teleprompter) — pure maths for reading time, scroll
 * speed and progress. The component measures the rendered script; this
 * module turns words + WPM + measured pixels into an exact scroll plan.
 * Free and browser-local; prompting costs no credits.
 */

export const MIN_WPM = 80;
export const MAX_WPM = 220;
export const DEFAULT_WPM = 140;
export const MIN_FONT_PX = 24;
export const MAX_FONT_PX = 96;
export const DEFAULT_FONT_PX = 48;
export const MIN_MARGIN_PCT = 0;
export const MAX_MARGIN_PCT = 30;
export const DEFAULT_MARGIN_PCT = 8;

export type TeleprompterSettings = {
  wpm: number;
  fontPx: number;
  marginPct: number;
  mirrorX: boolean;
  mirrorY: boolean;
  dark: boolean;
  countdown: boolean;
  focusBand: boolean;
};

export const DEFAULT_TELEPROMPTER: TeleprompterSettings = {
  wpm: DEFAULT_WPM,
  fontPx: DEFAULT_FONT_PX,
  marginPct: DEFAULT_MARGIN_PCT,
  mirrorX: false,
  mirrorY: false,
  dark: true,
  countdown: true,
  focusBand: true,
};

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function clampWpm(wpm: number): number {
  return Math.round(clamp(wpm, MIN_WPM, MAX_WPM, DEFAULT_WPM));
}

export function sanitizeTeleprompter(
  input: Partial<TeleprompterSettings> | null | undefined,
): TeleprompterSettings {
  const s = input ?? {};
  return {
    wpm: clampWpm(s.wpm ?? DEFAULT_WPM),
    fontPx: Math.round(
      clamp(s.fontPx ?? DEFAULT_FONT_PX, MIN_FONT_PX, MAX_FONT_PX, DEFAULT_FONT_PX),
    ),
    marginPct: Math.round(
      clamp(s.marginPct ?? DEFAULT_MARGIN_PCT, MIN_MARGIN_PCT, MAX_MARGIN_PCT, DEFAULT_MARGIN_PCT),
    ),
    mirrorX: s.mirrorX === true,
    mirrorY: s.mirrorY === true,
    dark: s.dark !== false,
    countdown: s.countdown !== false,
    focusBand: s.focusBand !== false,
  };
}

/** Words a reader actually speaks; bracketed direction is not counted. */
export function countSpokenWords(script: string): number {
  const cleaned = script.replace(/\[[^\]]{0,40}\]/g, " ");
  const matches = cleaned.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return matches ? matches.length : 0;
}

export function readingSeconds(words: number, wpm: number): number {
  if (words <= 0) return 0;
  return (words / clampWpm(wpm)) * 60;
}

/**
 * Pixels per second so the whole scrollable distance takes exactly the
 * reading time. Font size and line width change the measured distance,
 * so speed follows them automatically.
 */
export function scrollPxPerSecond(scrollablePx: number, words: number, wpm: number): number {
  const seconds = readingSeconds(words, wpm);
  if (seconds <= 0 || scrollablePx <= 0) return 0;
  return scrollablePx / seconds;
}

export function scrollProgress(offsetPx: number, scrollablePx: number): number {
  if (scrollablePx <= 0) return offsetPx > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, offsetPx / scrollablePx));
}

export function elapsedSeconds(progress: number, words: number, wpm: number): number {
  return Math.min(1, Math.max(0, progress)) * readingSeconds(words, wpm);
}

export function remainingSeconds(progress: number, words: number, wpm: number): number {
  return readingSeconds(words, wpm) - elapsedSeconds(progress, words, wpm);
}

export function formatPrompterClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function teleprompterSummary(words: number, wpm: number): string {
  if (words <= 0) return "Paste a script to see word count and reading time.";
  return `${words.toLocaleString()} words · about ${formatPrompterClock(readingSeconds(words, wpm))} at ${clampWpm(wpm)} wpm`;
}

export function takeLabel(title: string): string {
  const clean = title.trim().replace(/\s+/g, " ").slice(0, 80);
  return clean ? `Teleprompter take · ${clean}` : "Teleprompter take";
}
