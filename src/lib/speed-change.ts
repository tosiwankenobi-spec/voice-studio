/**
 * Speed changer maths + DSP (Studio Sound page panel) — free and
 * browser-local. Two honest modes:
 *  - "keep-pitch": overlap-add (OLA) time-stretch with a Hann window.
 *    Pitch stays put; artefacts (echoey/doubled transients) grow the
 *    further the speed moves from 1x, especially past ~1.5x / under
 *    ~0.7x. It is a simple OLA, not a phase vocoder or WSOLA search.
 *  - "pitch-shift": plain resampling. Faster = chipmunk, slower =
 *    deep; pitch moves by exactly the speed factor.
 * Pure functions on decoded channels so tests can pin the maths.
 */

export type SpeedMode = "keep-pitch" | "pitch-shift";

export const MIN_SPEED = 0.5;
export const MAX_SPEED = 2;
export const SPEED_PRESETS = [0.75, 0.9, 1, 1.1, 1.25, 1.5] as const;

export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 1;
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
}

export function formatSpeed(speed: number): string {
  const s = clampSpeed(speed);
  return `${Number(s.toFixed(2))}x`;
}

/** Duration after applying `speed` (2x = half as long). */
export function speedDuration(seconds: number, speed: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return seconds / clampSpeed(speed);
}

export type TargetSpeed = {
  /** Speed to apply (already clamped to the supported range). */
  speed: number;
  /** True when the requested length needed a speed outside 0.5x–2x. */
  clamped: boolean;
  /** Duration actually achieved at the clamped speed. */
  achievedSeconds: number;
};

/** Speed needed to turn `seconds` into `targetSeconds`, clamped. */
export function speedForTarget(seconds: number, targetSeconds: number): TargetSpeed {
  if (
    !Number.isFinite(seconds) ||
    seconds <= 0 ||
    !Number.isFinite(targetSeconds) ||
    targetSeconds <= 0
  ) {
    return { speed: 1, clamped: false, achievedSeconds: Math.max(0, seconds || 0) };
  }
  const wanted = seconds / targetSeconds;
  const speed = clampSpeed(wanted);
  return {
    speed,
    clamped: speed !== wanted,
    achievedSeconds: seconds / speed,
  };
}

export function speedModeLabel(mode: SpeedMode): string {
  return mode === "keep-pitch" ? "keep pitch" : "pitch shifts";
}

export function speedLabel(speed: number, mode: SpeedMode): string {
  return `Speed ${formatSpeed(speed)} · ${speedModeLabel(mode)}`;
}

export function speedFileName(
  sourceName: string,
  speed: number,
  mode: SpeedMode,
  ext: string,
): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  const tag = mode === "keep-pitch" ? "keep-pitch" : "pitch-shift";
  return `${base} - speed ${formatSpeed(speed)} ${tag}.${ext}`;
}

/** Output sample count for `inputSamples` at `speed`. */
export function outputSamples(inputSamples: number, speed: number): number {
  if (!Number.isFinite(inputSamples) || inputSamples <= 0) return 0;
  return Math.max(1, Math.round(inputSamples / clampSpeed(speed)));
}

/**
 * Resample one channel by linear interpolation: out[i] reads the
 * input at i * speed, so pitch scales by exactly `speed`.
 */
export function resampleChannel(input: Float32Array, speed: number): Float32Array {
  const s = clampSpeed(speed);
  if (s === 1) return input.slice();
  const out = new Float32Array(outputSamples(input.length, s));
  for (let i = 0; i < out.length; i++) {
    const pos = i * s;
    const lo = Math.floor(pos);
    const frac = pos - lo;
    const a = input[Math.min(lo, input.length - 1)] ?? 0;
    const b = input[Math.min(lo + 1, input.length - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/**
 * Overlap-add time-stretch of one channel. Synthesis hop is a
 * quarter frame; the analysis position advances synthesisHop * speed
 * per frame, so frames repeat (slow down) or skip (speed up) while
 * each frame keeps its original pitch. Output is divided by the
 * accumulated Hann window weight (WOLA normalization) so level
 * stays put instead of pulsing at the hop rate.
 */
export function timeStretchChannel(
  input: Float32Array,
  speed: number,
  frameSize = 2048,
): Float32Array {
  const s = clampSpeed(speed);
  if (s === 1 || input.length === 0) return input.slice();
  const frame = Math.max(256, Math.min(frameSize, input.length));
  const synthHop = Math.max(1, Math.floor(frame / 4));
  const target = outputSamples(input.length, s);
  // Extra frame of room so the last analysis frame can land fully;
  // the result is trimmed/padded to the exact target length after.
  const out = new Float32Array(target + frame);
  const weights = new Float32Array(target + frame);
  const window = new Float32Array(frame);
  for (let i = 0; i < frame; i++) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frame - 1));
  }
  let inPos = 0;
  let outPos = 0;
  while (inPos < input.length && outPos < target) {
    const start = Math.round(inPos);
    for (let i = 0; i < frame; i++) {
      const src = start + i;
      if (src >= input.length) break;
      const w = window[i] ?? 0;
      out[outPos + i] = (out[outPos + i] ?? 0) + (input[src] ?? 0) * w;
      weights[outPos + i] = (weights[outPos + i] ?? 0) + w;
    }
    inPos += synthHop * s;
    outPos += synthHop;
  }
  const result = new Float32Array(target);
  for (let i = 0; i < target; i++) {
    const w = weights[i] ?? 0;
    // Near the edges the window sum is tiny; dividing there would
    // blow up noise, so fade those samples in/out instead.
    result[i] = w > 0.25 ? (out[i] ?? 0) / w : (out[i] ?? 0) * 4 * w;
  }
  return result;
}

/** Render every channel at `speed` in the chosen mode. */
export function renderSpeedChange(
  channels: Float32Array[],
  speed: number,
  mode: SpeedMode,
): Float32Array[] {
  const s = clampSpeed(speed);
  if (s === 1) return channels.map((ch) => ch.slice());
  return channels.map((ch) =>
    mode === "keep-pitch" ? timeStretchChannel(ch, s) : resampleChannel(ch, s),
  );
}
