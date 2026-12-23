import { EQ_BANDS, renderEq, sanitizeEqGains } from "@/lib/eq";
import { fft } from "@/lib/noise-reduction";

/**
 * Auto EQ for voice (Studio Sound page) — measures the recording's
 * long-term average spectrum in the same five bands as the 5-band
 * EQ (src/lib/eq, reused for rendering — no second EQ), compares
 * it with a balanced-voice target curve, and proposes clamped
 * per-band corrections the user can then adjust by hand. Classic
 * DSP, not AI: a long-term average over the louder frames, so
 * pauses don't skew it. Tuned for speech — on music the target is
 * the wrong reference and the UI says so. Free, browser-local,
 * nothing leaves the device until Save.
 */

/** Analysis ranges per EQ band (Hz), aligned with EQ_BANDS order. */
export const AUTO_EQ_RANGES: [number, number][] = [
  [40, 180],
  [180, 550],
  [550, 1800],
  [1800, 6000],
  [6000, 14000],
];

/**
 * Balanced-voice target: long-term power density per band in dB
 * relative to the 1 kHz band. Speech energy concentrates in the
 * low-mids and falls away above a few kHz, so a flat spectrum
 * would sound harsh and thin — the target is deliberately tilted.
 */
export const AUTO_EQ_TARGET_DB = [5, 7, 0, -5, -13];

/** Auto corrections never exceed this; sliders can go further. */
export const AUTO_EQ_MAX_DB = 6;
/** Fraction of the measured deviation the proposal corrects. */
export const AUTO_EQ_STRENGTH = 0.7;
/** Deviations smaller than this are left alone. */
export const AUTO_EQ_DEADBAND_DB = 1;

const FFT_SIZE = 4096;
const HOP = FFT_SIZE / 2;

export type AutoEqAnalysis = {
  ok: boolean;
  /** Why not, when ok is false (silence / too short). */
  reason: string | null;
  /** Measured band power density, dB relative to the mid band. */
  measuredDb: number[];
  /** Measured minus target, mean-centred so level doesn't skew it. */
  deviationDb: number[];
  /** Proposed gains per band, clamped to ±AUTO_EQ_MAX_DB. */
  proposed: number[];
  /** Plain-language findings, only where measurements support them. */
  diagnosis: string[];
  /** Seconds of audio that went into the average. */
  analysedSeconds: number;
};

const insufficient = (reason: string): AutoEqAnalysis => ({
  ok: false,
  reason,
  measuredDb: EQ_BANDS.map(() => 0),
  deviationDb: EQ_BANDS.map(() => 0),
  proposed: EQ_BANDS.map(() => 0),
  diagnosis: [],
  analysedSeconds: 0,
});

const roundHalf = (v: number) => Math.round(v * 2) / 2;

/** Diagnosis phrases per band for excess / deficit, ±3 dB trigger. */
const DIAGNOSIS: { excess: string; deficit: string }[] = [
  { excess: "Boomy lows", deficit: "Thin low end" },
  { excess: "Muddy, boxy low-mids", deficit: "Hollow low-mids" },
  { excess: "Honky, forward mids", deficit: "Thin, recessed mids" },
  { excess: "Harsh presence range", deficit: "Muffled clarity range" },
  { excess: "Bright, hissy top end", deficit: "Dull top end" },
];

/**
 * Analyse channels and propose corrections. Frames quieter than
 * 35 dB below the loudest frame are excluded so pauses and room
 * tone don't drag the average; at least ~1 s of active audio is
 * required, otherwise the result is an honest insufficient state.
 */
export function analyseAutoEq(channels: Float32Array[], sampleRate: number): AutoEqAnalysis {
  const length = channels[0]?.length ?? 0;
  if (!length || sampleRate <= 0 || length < sampleRate) {
    return insufficient("Not enough signal — auto EQ needs at least a second of speech to measure.");
  }
  const mono = new Float32Array(length);
  for (const ch of channels) {
    for (let i = 0; i < Math.min(length, ch.length); i++) mono[i]! += ch[i]! / channels.length;
  }
  let sumSq = 0;
  for (let i = 0; i < length; i++) sumSq += mono[i]! * mono[i]!;
  const rmsDb = 10 * Math.log10(sumSq / length + 1e-12);
  if (rmsDb < -55) {
    return insufficient("Not enough signal — this clip is near-silent, so there's no voice spectrum to measure.");
  }

  const starts: number[] = [];
  for (let s = 0; s + FFT_SIZE <= length; s += HOP) starts.push(s);
  if (!starts.length) starts.push(0);

  const frameRmsDb = starts.map((s) => {
    let acc = 0;
    const end = Math.min(length, s + FFT_SIZE);
    for (let i = s; i < end; i++) acc += mono[i]! * mono[i]!;
    return 10 * Math.log10(acc / Math.max(1, end - s) + 1e-12);
  });
  const loudest = Math.max(...frameRmsDb);
  const active = starts.filter((_, i) => frameRmsDb[i]! >= loudest - 35);
  const analysedSeconds = (active.length * HOP) / sampleRate;
  if (active.length < 4) {
    return insufficient("Not enough signal — auto EQ needs at least a second of speech to measure.");
  }

  const power = new Float64Array(FFT_SIZE / 2 + 1);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  for (const s of active) {
    for (let i = 0; i < FFT_SIZE; i++) {
      const x = s + i < length ? mono[s + i]! : 0;
      re[i] = x * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < power.length; k++) power[k]! += re[k]! * re[k]! + im[k]! * im[k]!;
  }

  const binHz = sampleRate / FFT_SIZE;
  const bandDb = AUTO_EQ_RANGES.map(([lo, hi]) => {
    const top = Math.min(hi, sampleRate * 0.49);
    const kLo = Math.max(1, Math.floor(lo / binHz));
    const kHi = Math.min(power.length - 1, Math.ceil(top / binHz));
    let acc = 0;
    for (let k = kLo; k <= kHi; k++) acc += power[k]!;
    const density = acc / Math.max(1, top - lo);
    return 10 * Math.log10(density + 1e-12);
  });
  const measuredDb = bandDb.map((db) => db - bandDb[2]!);
  const rawDeviation = measuredDb.map((db, i) => db - AUTO_EQ_TARGET_DB[i]!);
  const mean = rawDeviation.reduce((a, b) => a + b, 0) / rawDeviation.length;
  const deviationDb = rawDeviation.map((d) => d - mean);

  const proposed = deviationDb.map((d) => {
    if (Math.abs(d) < AUTO_EQ_DEADBAND_DB) return 0;
    const gain = -AUTO_EQ_STRENGTH * d;
    return roundHalf(Math.min(AUTO_EQ_MAX_DB, Math.max(-AUTO_EQ_MAX_DB, gain)));
  });

  const diagnosis = deviationDb.flatMap((d, i) =>
    d >= 3 ? [DIAGNOSIS[i]!.excess] : d <= -3 ? [DIAGNOSIS[i]!.deficit] : [],
  );
  if (!diagnosis.length) diagnosis.push("Already fairly balanced for voice");

  return { ok: true, reason: null, measuredDb, deviationDb, proposed, diagnosis, analysedSeconds };
}

/** Render with the (possibly hand-adjusted) gains via the shared EQ. */
export function renderAutoEq(
  channels: Float32Array[],
  sampleRate: number,
  gains: readonly number[],
): Float32Array[] {
  return renderEq(channels, sampleRate, sanitizeEqGains(gains));
}

export const AUTO_EQ_LABEL = "Auto EQ · voice";

export function autoEqFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-auto-eq-voice.${ext}`;
}
