/**
 * Clip trimmer — cut a recording to a start/end selection with
 * equal-power fade in/out.
 *
 * Pure, browser-local DSP on Float32Array channels. Free, no credits,
 * nothing leaves the device until Save, and the original is never
 * overwritten — rendering always produces a new buffer.
 */

export const MIN_SELECTION_SECONDS = 0.1;
export const MAX_FADE_SECONDS = 5;

export type ClipSelection = {
  /** Selection start in the original, seconds. */
  start: number;
  /** Selection end in the original, seconds. */
  end: number;
  /** Fade-in length at the selection head, seconds (0–5). */
  fadeIn: number;
  /** Fade-out length at the selection tail, seconds (0–5). */
  fadeOut: number;
};

const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Sanitize a selection against the clip duration: start/end inside the
 * clip, at least MIN_SELECTION_SECONDS long (or the whole clip when the
 * clip itself is shorter), fades within 0–5s and never longer than the
 * selection. Junk input (NaN, reversed, out of range) clamps safely.
 */
export function clampSelection(sel: ClipSelection, duration: number): ClipSelection {
  const dur = Math.max(0, finite(duration, 0));
  if (!dur) return { start: 0, end: 0, fadeIn: 0, fadeOut: 0 };
  const minLen = Math.min(MIN_SELECTION_SECONDS, dur);
  let start = clamp(finite(sel.start, 0), 0, dur - minLen);
  let end = clamp(finite(sel.end, dur), minLen, dur);
  if (end - start < minLen) {
    // Grow end first, then pull start back if end hit the clip edge.
    end = Math.min(dur, start + minLen);
    start = Math.max(0, end - minLen);
  }
  const len = end - start;
  const fadeCap = Math.min(MAX_FADE_SECONDS, len);
  return {
    start,
    end,
    fadeIn: clamp(finite(sel.fadeIn, 0), 0, fadeCap),
    fadeOut: clamp(finite(sel.fadeOut, 0), 0, fadeCap),
  };
}

/** Move one edge by delta seconds, clamped like clampSelection. */
export function nudgeSelection(
  sel: ClipSelection,
  edge: "start" | "end",
  delta: number,
  duration: number,
): ClipSelection {
  const d = finite(delta, 0);
  return clampSelection(
    edge === "start" ? { ...sel, start: sel.start + d } : { ...sel, end: sel.end + d },
    duration,
  );
}

/**
 * Equal-power fade gain at time t (seconds from the selection head):
 * sin curve up over fadeIn, cos curve down over fadeOut, 1 in between.
 * Where the fades overlap the quieter gain wins, so the middle of a
 * fully-faded short clip still peaks below full level rather than
 * boosting. Zero-length fades are identity at that edge.
 */
export function fadeGainAt(
  t: number,
  selectionSeconds: number,
  fadeIn: number,
  fadeOut: number,
): number {
  let gain = 1;
  if (fadeIn > 0) {
    if (t <= 0) return 0;
    if (t < fadeIn) gain = Math.min(gain, Math.sin((t / fadeIn) * (Math.PI / 2)));
  }
  if (fadeOut > 0) {
    const remaining = selectionSeconds - t;
    if (remaining <= 0) return 0;
    if (remaining < fadeOut) {
      gain = Math.min(gain, Math.cos((1 - remaining / fadeOut) * (Math.PI / 2)));
    }
  }
  return gain;
}

export type ClipTrimSummary = {
  originalSeconds: number;
  selectionSeconds: number;
  removedHead: number;
  removedTail: number;
};

export function selectionSummary(sel: ClipSelection, duration: number): ClipTrimSummary {
  const s = clampSelection(sel, duration);
  return {
    originalSeconds: Math.max(0, finite(duration, 0)),
    selectionSeconds: s.end - s.start,
    removedHead: s.start,
    removedTail: Math.max(0, finite(duration, 0) - s.end),
  };
}

/**
 * Render the trimmed + faded audio into new channel buffers. Length is
 * exactly the selection in samples; fades apply per-sample via
 * fadeGainAt. Full-clip selection with no fades returns an exact copy.
 */
export function renderClipTrim(
  channels: Float32Array[],
  sampleRate: number,
  sel: ClipSelection,
): Float32Array[] {
  const length = channels[0]?.length ?? 0;
  if (!length || !sampleRate) return channels.map((ch) => ch.slice());
  const duration = length / sampleRate;
  const s = clampSelection(sel, duration);
  const startSample = clamp(Math.round(s.start * sampleRate), 0, length - 1);
  const endSample = clamp(Math.round(s.end * sampleRate), startSample + 1, length);
  const outLength = endSample - startSample;
  const selectionSeconds = outLength / sampleRate;
  const hasFade = s.fadeIn > 0 || s.fadeOut > 0;
  return channels.map((ch) => {
    const out = ch.slice(startSample, endSample);
    if (hasFade) {
      for (let i = 0; i < outLength; i++) {
        out[i] = (out[i] ?? 0) * fadeGainAt(i / sampleRate, selectionSeconds, s.fadeIn, s.fadeOut);
      }
    }
    return out;
  });
}

/** m:ss.t clock, e.g. 0:04.5, 8:46.3. Negative/junk clamps to 0:00.0. */
export function formatClock(seconds: number): string {
  const tenths = Math.round(Math.max(0, finite(seconds, 0)) * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = tenths - minutes * 600;
  const whole = Math.floor(rest / 10);
  const tenth = rest - whole * 10;
  return `${minutes}:${String(whole).padStart(2, "0")}.${tenth}`;
}

/**
 * Parse a time typed as plain seconds ("90", "12.5") or m:ss(.t)
 * ("1:30", "1:30.5"). Returns null for anything else so the UI can
 * keep the previous value instead of jumping.
 */
export function parseClockInput(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const plain = /^(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (plain) return Number(plain[1]);
  const clock = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(trimmed);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  return null;
}

export const clipTrimLabel = (sel: ClipSelection) =>
  `Trimmed · ${formatClock(sel.start)}–${formatClock(sel.end)}`;

export function clipTrimFileName(sourceName: string, sel: ClipSelection, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  const stamp = (v: number) => formatClock(v).replace(":", "m").replace(".", "s");
  return `${base} - trimmed ${stamp(sel.start)}-${stamp(sel.end)}.${ext}`;
}
