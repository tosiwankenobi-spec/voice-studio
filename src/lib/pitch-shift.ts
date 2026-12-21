/**
 * Pitch shifter maths + DSP (Studio Sound page panel) — free and
 * browser-local. A shift of n semitones is a frequency multiplier
 * of 2^(n/12): resample by that factor (pitch moves, duration
 * changes), then overlap-add time-stretch back to the original
 * duration with the speed changer's DSP. Both factors stay inside
 * its 0.5x–2x range across the whole -12..+12 semitone range.
 * Honest limits: formants shift with the pitch, so voice character
 * changes (deeper = bigger-sounding, higher = smaller-sounding),
 * and OLA artefacts grow at the extremes. This is not a voice
 * changer — identity changes live in /voice-changer.
 * Pure functions on decoded channels so tests can pin the maths.
 */

import { resampleChannel, timeStretchChannel } from "./speed-change";

export const MIN_SEMITONES = -12;
export const MAX_SEMITONES = 12;
export const SEMITONE_PRESETS = [-5, -2, 0, 2, 5, 12] as const;

/** Clamp to -12..+12 semitones in half-semitone steps; junk = 0. */
export function clampSemitones(semitones: number): number {
  if (!Number.isFinite(semitones)) return 0;
  const clamped = Math.min(MAX_SEMITONES, Math.max(MIN_SEMITONES, semitones));
  // Half-semitone steps keep labels/readouts clean; avoid -0.
  return Math.round(clamped * 2) / 2 + 0;
}

/** Frequency multiplier for a semitone shift: 2^(n/12). */
export function pitchFactor(semitones: number): number {
  return 2 ** (clampSemitones(semitones) / 12);
}

/** "+3 st", "-2.5 st", "0 st". */
export function formatSemitones(semitones: number): string {
  const st = clampSemitones(semitones);
  if (st === 0) return "0 st";
  return `${st > 0 ? "+" : ""}${Number(st.toFixed(1))} st`;
}

/** "×1.19" frequency multiplier readout. */
export function formatPitchFactor(semitones: number): string {
  return `×${pitchFactor(semitones).toFixed(2)}`;
}

export function pitchLabel(semitones: number): string {
  return `Pitch ${formatSemitones(semitones)}`;
}

export function pitchFileName(sourceName: string, semitones: number, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  const st = clampSemitones(semitones);
  const tag = st === 0 ? "0" : `${st > 0 ? "plus" : "minus"}${Math.abs(st)}`;
  return `${base} - pitch ${tag} st.${ext}`;
}

/** Trim or zero-pad to an exact sample count (rounding drift only). */
function fitLength(input: Float32Array, samples: number): Float32Array {
  if (input.length === samples) return input;
  const out = new Float32Array(samples);
  out.set(input.subarray(0, Math.min(input.length, samples)));
  return out;
}

/**
 * Pitch-shift one channel by `semitones`, keeping the exact
 * original sample count: resample by the pitch factor, then
 * time-stretch at the inverse speed back to the original duration.
 */
export function pitchShiftChannel(input: Float32Array, semitones: number): Float32Array {
  const st = clampSemitones(semitones);
  if (st === 0 || input.length === 0) return input.slice();
  const factor = pitchFactor(st);
  const resampled = resampleChannel(input, factor);
  const stretched = timeStretchChannel(resampled, 1 / factor);
  return fitLength(stretched, input.length);
}

/** Render every channel pitch-shifted by `semitones`. */
export function renderPitchShift(channels: Float32Array[], semitones: number): Float32Array[] {
  return channels.map((ch) => pitchShiftChannel(ch, semitones));
}
