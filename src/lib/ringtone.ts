/**
 * Ringtone maker — cut a phone-length section (up to 40s, the iPhone
 * ringtone limit) with fades, an optional loop-friendly tail-to-head
 * crossfade and optional loudness normalize.
 *
 * Pure, browser-local DSP on Float32Array channels. Free, no credits,
 * nothing leaves the device until Save, and the original is never
 * overwritten — rendering always produces a new buffer.
 *
 * Format honesty: this renders samples only. The panel encodes MP3
 * (Android ringtones) and WAV. Browsers here cannot encode AAC, so
 * there is no .m4r export — iPhone steps in the UI go through
 * GarageBand or a computer conversion, never a renamed MP3.
 */

import { fadeGainAt, formatClock } from "./clip-trim";
import { applyLimiter } from "./enhance";
import { normalizeChannels } from "./loudness";

/** iPhone ringtones must be 40 seconds or shorter. */
export const MAX_RINGTONE_SECONDS = 40;
export const MIN_RINGTONE_SECONDS = 0.1;
export const MAX_RINGTONE_FADE_SECONDS = 5;
export const MAX_LOOP_CROSSFADE_SECONDS = 2;
export const RINGTONE_PRESET_SECONDS = [15, 30, 40] as const;
/** Normalize target: streaming -14 LUFS, loud enough for a phone speaker. */
export const RINGTONE_TARGET_LUFS = -14;

export type RingtoneSettings = {
  /** Selection start in the original, seconds. */
  start: number;
  /** Selection end in the original, seconds (start + at most 40). */
  end: number;
  /** Fade-in length at the head, seconds (0–5). */
  fadeIn: number;
  /** Fade-out length at the tail, seconds (0–5). */
  fadeOut: number;
  /**
   * Loop crossfade, seconds (0–2): the last stretch is blended into
   * the head so the file loops without a jump. Output shortens by
   * exactly this much. 0 = off.
   */
  loopCrossfade: number;
  /** Normalize toward -14 LUFS (true BS.1770) before export. */
  normalize: boolean;
};

export const DEFAULT_RINGTONE: RingtoneSettings = {
  start: 0,
  end: 30,
  fadeIn: 0,
  fadeOut: 0.5,
  loopCrossfade: 0,
  normalize: true,
};

const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Sanitize settings against the clip duration: selection inside the
 * clip, at least MIN long (or the whole clip when shorter), never
 * longer than 40s, fades 0–5s within the selection, loop crossfade
 * 0–2s and never more than a third of the selection. Junk input
 * (NaN, reversed, out of range) clamps safely.
 */
export function clampRingtone(sel: RingtoneSettings, duration: number): RingtoneSettings {
  const dur = Math.max(0, finite(duration, 0));
  if (!dur)
    return { ...DEFAULT_RINGTONE, start: 0, end: 0, fadeIn: 0, fadeOut: 0, loopCrossfade: 0 };
  const minLen = Math.min(MIN_RINGTONE_SECONDS, dur);
  const maxLen = Math.min(MAX_RINGTONE_SECONDS, dur);
  let start = clamp(finite(sel.start, 0), 0, dur - minLen);
  let end = clamp(finite(sel.end, Math.min(dur, DEFAULT_RINGTONE.end)), minLen, dur);
  if (end - start < minLen) {
    end = Math.min(dur, start + minLen);
    start = Math.max(0, end - minLen);
  }
  if (end - start > maxLen) {
    // Keep the start the user picked; the 40s cap trims the tail.
    end = start + maxLen;
    if (end > dur) {
      end = dur;
      start = Math.max(0, end - maxLen);
    }
  }
  const len = end - start;
  const fadeCap = Math.min(MAX_RINGTONE_FADE_SECONDS, len);
  return {
    start,
    end,
    fadeIn: clamp(finite(sel.fadeIn, 0), 0, fadeCap),
    fadeOut: clamp(finite(sel.fadeOut, 0), 0, fadeCap),
    loopCrossfade: clamp(
      finite(sel.loopCrossfade, 0),
      0,
      Math.min(MAX_LOOP_CROSSFADE_SECONDS, len / 3),
    ),
    normalize: sel.normalize === true,
  };
}

/** Set the selection to a preset length from the current start. */
export function ringtonePreset(
  sel: RingtoneSettings,
  seconds: number,
  duration: number,
): RingtoneSettings {
  const wanted = clamp(finite(seconds, 30), MIN_RINGTONE_SECONDS, MAX_RINGTONE_SECONDS);
  const start = clamp(finite(sel.start, 0), 0, Math.max(0, duration - Math.min(wanted, duration)));
  return clampRingtone({ ...sel, start, end: start + wanted }, duration);
}

/** Exact output length: selection minus the loop-crossfade overlap. */
export function ringtoneOutputSeconds(sel: RingtoneSettings, duration: number): number {
  const s = clampRingtone(sel, duration);
  return Math.max(0, s.end - s.start - s.loopCrossfade);
}

export type RingtoneRender = {
  channels: Float32Array[];
  /** Exact rendered length in seconds. */
  seconds: number;
  /** Gain applied by normalize, dB (0 when off or silence). */
  appliedGainDb: number;
  /** Measured loudness before/after, LUFS (NaN for silence). */
  beforeLufs: number;
  afterLufs: number;
};

/**
 * Render the ringtone into new channel buffers.
 *
 * Order: slice the selection, blend the tail into the head when a
 * loop crossfade is set (equal-power; the first sample continues
 * from the tail so the loop point has no jump), apply fades, then
 * normalize toward -14 LUFS when asked. Non-normalized renders still
 * pass the -1 dB limiter unless the render is an untouched slice
 * (no fades, no crossfade, normalize off = exact copy).
 */
export function renderRingtone(
  channels: Float32Array[],
  sampleRate: number,
  sel: RingtoneSettings,
): RingtoneRender {
  const length = channels[0]?.length ?? 0;
  if (!length || !sampleRate) {
    return {
      channels: channels.map((ch) => ch.slice()),
      seconds: 0,
      appliedGainDb: 0,
      beforeLufs: NaN,
      afterLufs: NaN,
    };
  }
  const duration = length / sampleRate;
  const s = clampRingtone(sel, duration);
  const startSample = clamp(Math.round(s.start * sampleRate), 0, length - 1);
  const endSample = clamp(Math.round(s.end * sampleRate), startSample + 1, length);
  const sliceLength = endSample - startSample;
  const xfSamples = Math.min(Math.round(s.loopCrossfade * sampleRate), Math.floor(sliceLength / 3));
  const outLength = sliceLength - xfSamples;
  const outSeconds = outLength / sampleRate;
  const hasFade = s.fadeIn > 0 || s.fadeOut > 0;

  let out: Float32Array[] = channels.map((ch) => {
    const slice = ch.slice(startSample, endSample);
    const buf = new Float32Array(outLength);
    buf.set(slice.subarray(0, outLength));
    if (xfSamples > 0) {
      // Head of the output = tail blended into head, equal-power.
      for (let i = 0; i < xfSamples; i++) {
        const theta = (i / xfSamples) * (Math.PI / 2);
        const head = slice[i] ?? 0;
        const tail = slice[outLength + i] ?? 0;
        buf[i] = head * Math.sin(theta) + tail * Math.cos(theta);
      }
    }
    if (hasFade) {
      for (let i = 0; i < outLength; i++) {
        buf[i] = (buf[i] ?? 0) * fadeGainAt(i / sampleRate, outSeconds, s.fadeIn, s.fadeOut);
      }
    }
    return buf;
  });

  if (s.normalize) {
    const normalized = normalizeChannels(out, sampleRate, "streaming");
    return {
      channels: normalized.channels,
      seconds: outSeconds,
      appliedGainDb: normalized.appliedGainDb,
      beforeLufs: normalized.before.loudnessLufs,
      afterLufs: normalized.after.loudnessLufs,
    };
  }
  const untouched = xfSamples === 0 && !hasFade;
  if (!untouched) out = applyLimiter(out, sampleRate);
  return { channels: out, seconds: outSeconds, appliedGainDb: 0, beforeLufs: NaN, afterLufs: NaN };
}

/** "30s" / "29.5s" — whole seconds stay clean for labels. */
export function ringtoneSecondsLabel(seconds: number): string {
  const v = Math.max(0, finite(seconds, 0));
  const rounded = Math.round(v * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}s`;
}

export const ringtoneLabel = (outputSeconds: number) =>
  `Ringtone · ${ringtoneSecondsLabel(outputSeconds)}`;

export function ringtoneFileName(sourceName: string, outputSeconds: number, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  return `${base} - ringtone ${ringtoneSecondsLabel(outputSeconds)}.${ext}`;
}

/** One honest line for the Library clip text / readout. */
export function ringtoneSummary(sel: RingtoneSettings, duration: number): string {
  const s = clampRingtone(sel, duration);
  const parts = [
    `${formatClock(s.start)}–${formatClock(s.end)} of the original`,
    `${ringtoneSecondsLabel(ringtoneOutputSeconds(s, duration))} long`,
  ];
  if (s.fadeIn > 0) parts.push(`fade in ${s.fadeIn.toFixed(1)}s`);
  if (s.fadeOut > 0) parts.push(`fade out ${s.fadeOut.toFixed(1)}s`);
  if (s.loopCrossfade > 0) parts.push(`loop crossfade ${s.loopCrossfade.toFixed(1)}s`);
  parts.push(s.normalize ? `normalized to ${RINGTONE_TARGET_LUFS} LUFS` : "original level");
  return parts.join(", ");
}
