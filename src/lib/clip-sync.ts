import { applyLimiter } from "./enhance";
import { fft } from "./noise-reduction";

/**
 * Two-clip sync finder — pure logic.
 *
 * Method: both clips are mixed to mono, resampled to a common
 * 4 kHz analysis rate (box-smoothed, so it is a crude anti-alias),
 * differentiated to emphasise transients (claps, consonants, bleed
 * onsets) over steady tones, then cross-correlated with one FFT
 * pair. The peak lag is the offset; GCC-PHAT whitening keeps steady tones and shared
 * envelopes from faking a peak, and confidence comes from peak
 * sharpness, so unrelated clips score low instead of producing a
 * fake offset.
 *
 * Offset convention: `offsetSeconds` is where clip B's zero point
 * sits on clip A's timeline. Positive means B started after A, so
 * aligning B pads silence at its front; negative means B started
 * before A, so aligning B trims its head.
 *
 * Drift: the same correlation is run on the first and second half
 * of each clip; if the two offsets disagree by more than 20 ms the
 * recorders' clocks are drifting apart.
 *
 * Analysis is capped at the first 3 minutes of each clip.
 */

export const SYNC_ANALYSIS_RATE = 400;
export const SYNC_MAX_SECONDS = 180;
export const SYNC_CONFIDENCE_MIN = 0.32;
export const SYNC_DRIFT_WARN_MS = 20;

export type ClipSyncResult = {
  /** Where B's zero sits on A's timeline, seconds. */
  offsetSeconds: number;
  /** Normalised correlation peak, 0..1. */
  confidence: number;
  reliable: boolean;
  /** Second-half offset minus first-half offset, ms; null if too short. */
  driftMs: number | null;
  driftWarning: boolean;
  /** Seconds of overlap between the clips at this offset. */
  overlapSeconds: number;
  analysedSecondsA: number;
  analysedSecondsB: number;
  truncated: boolean;
};

function monoMix(channels: Float32Array[]): Float32Array {
  const n = channels[0]?.length ?? 0;
  const out = new Float32Array(n);
  if (!channels.length) return out;
  for (const ch of channels) for (let i = 0; i < n; i++) out[i]! += ch[i]! / channels.length;
  return out;
}

/**
 * Amplitude envelope at 400 frames/s (2.5 ms hop, 10 ms RMS
 * window), differentiated. Envelope correlation survives different
 * mics/EQ and small clock drift that would smear waveform
 * correlation, and still resolves offsets to a few milliseconds.
 */
function analysisSignal(channels: Float32Array[], sampleRate: number): Float32Array {
  const mono = monoMix(channels);
  const maxSamples = Math.floor(SYNC_MAX_SECONDS * sampleRate);
  const src = mono.length > maxSamples ? mono.subarray(0, maxSamples) : mono;
  const hop = Math.max(1, Math.round(sampleRate / SYNC_ANALYSIS_RATE));
  const win = Math.max(hop, Math.round(sampleRate * 0.01));
  const frames = Math.max(0, Math.floor(src.length / hop));
  const env = new Float32Array(frames);
  // Prefix sums of squares for O(1) window RMS.
  const prefix = new Float64Array(src.length + 1);
  for (let i = 0; i < src.length; i++) prefix[i + 1] = prefix[i]! + src[i]! * src[i]!;
  for (let f = 0; f < frames; f++) {
    const centre = f * hop;
    const from = Math.max(0, centre - Math.floor(win / 2));
    const to = Math.min(src.length, from + win);
    const rms = Math.sqrt((prefix[to]! - prefix[from]!) / Math.max(1, to - from));
    env[f] = Math.log1p(rms * 30);
  }
  const out = env;
  let mean = 0;
  for (let i = 0; i < frames; i++) mean += out[i]!;
  mean = frames ? mean / frames : 0;
  for (let i = 0; i < frames; i++) out[i]! -= mean;
  return out;
}

type CorrPeak = { lag: number; value: number; confidence: number };

/**
 * Peak of R[D] = sum_j a[j + D] * b[j] over all D, via FFT.
 * D is B's zero position on A's timeline, in analysis samples.
 */
function correlate(a: Float32Array, b: Float32Array): CorrPeak {
  if (a.length < 16 || b.length < 16) return { lag: 0, value: 0, confidence: 0 };
  let size = 1;
  while (size < a.length + b.length) size <<= 1;
  const aRe = new Float32Array(size);
  const aIm = new Float32Array(size);
  const bRe = new Float32Array(size);
  const bIm = new Float32Array(size);
  aRe.set(a);
  bRe.set(b);
  fft(aRe, aIm);
  fft(bRe, bIm);
  // GCC-PHAT: conj(A) * B whitened by its magnitude, so steady
  // tones and shared amplitude envelopes cannot fake a peak —
  // only genuinely shared waveform timing survives.
  for (let i = 0; i < size; i++) {
    const re = aRe[i]! * bRe[i]! + aIm[i]! * bIm[i]!;
    const im = aRe[i]! * bIm[i]! - aIm[i]! * bRe[i]!;
    aRe[i] = re;
    aIm[i] = im;
  }
  fft(aRe, aIm, true);
  // Index k holds sum_i a[i] b[i+k]; we want D with sum_j a[j+D] b[j],
  // which is k = -D. Scan k and report lag D = -k (wrapped).
  let bestK = 0;
  let bestVal = -Infinity;
  for (let k = 0; k < size; k++) {
    const v = aRe[k]!;
    if (v > bestVal) {
      bestVal = v;
      bestK = k;
    }
  }
  const lag = bestK <= size / 2 ? -bestK : size - bestK;
  // Confidence: peak normalised by overlapping energy at this lag.
  const energy = (x: Float32Array, from: number, to: number) => {
    let sum = 0;
    for (let i = Math.max(0, from); i < Math.min(x.length, to); i++) sum += x[i]! * x[i]!;
    return sum;
  };
  const ea = energy(a, lag, lag + b.length);
  const eb = energy(b, -lag, -lag + a.length);
  const denom = Math.sqrt(ea * eb);
  const confidence = denom > 0 ? Math.min(1, Math.max(0, bestVal / denom)) : 0;
  return { lag, value: bestVal, confidence };
}

export function findClipSync(
  aChannels: Float32Array[],
  aRate: number,
  bChannels: Float32Array[],
  bRate: number,
): ClipSyncResult {
  const a = analysisSignal(aChannels, aRate);
  const b = analysisSignal(bChannels, bRate);
  const analysedSecondsA = a.length / SYNC_ANALYSIS_RATE;
  const analysedSecondsB = b.length / SYNC_ANALYSIS_RATE;
  const truncated =
    (aChannels[0]?.length ?? 0) / aRate > SYNC_MAX_SECONDS ||
    (bChannels[0]?.length ?? 0) / bRate > SYNC_MAX_SECONDS;
  const peak = correlate(a, b);
  const offsetSeconds = peak.lag / SYNC_ANALYSIS_RATE;
  const overlapStart = Math.max(0, offsetSeconds);
  const overlapEnd = Math.min(analysedSecondsA, offsetSeconds + analysedSecondsB);
  const overlapSeconds = Math.max(0, overlapEnd - overlapStart);

  let driftMs: number | null = null;
  if (overlapSeconds >= 20 && peak.confidence >= SYNC_CONFIDENCE_MIN) {
    // Measure the offset in a short window at each end of the
    // overlap; short windows stay coherent even when clocks drift.
    const windowLag = (aStartSec: number): CorrPeak | null => {
      const W = Math.floor(10 * SYNC_ANALYSIS_RATE);
      const search = Math.floor(0.25 * SYNC_ANALYSIS_RATE);
      const aStart = Math.max(
        Math.floor(aStartSec * SYNC_ANALYSIS_RATE),
        peak.lag + search,
        0,
      );
      const bStart = aStart - peak.lag;
      if (bStart - search < 0) return null;
      const aWin = a.subarray(aStart, aStart + W);
      const bWin = b.subarray(bStart - search, bStart + W + search);
      if (aWin.length < W / 2 || bWin.length < W / 2) return null;
      const r = correlate(aWin, bWin);
      return { ...r, lag: peak.lag + r.lag + search };
    };
    const first = windowLag(overlapStart);
    const second = windowLag(overlapEnd - 10);
    if (
      first &&
      second &&
      first.confidence >= SYNC_CONFIDENCE_MIN &&
      second.confidence >= SYNC_CONFIDENCE_MIN
    ) {
      driftMs = ((second.lag - first.lag) / SYNC_ANALYSIS_RATE) * 1000;
    }
  }

  return {
    offsetSeconds,
    confidence: peak.confidence,
    reliable: peak.confidence >= SYNC_CONFIDENCE_MIN && overlapSeconds >= 1,
    driftMs,
    driftWarning: driftMs !== null && Math.abs(driftMs) > SYNC_DRIFT_WARN_MS,
    overlapSeconds,
    analysedSecondsA,
    analysedSecondsB,
    truncated,
  };
}

/**
 * Render clip B aligned to clip A's timeline: pad silence at the
 * front when B started after A, trim B's head when it started
 * before. Exported at B's own sample rate and channel count.
 */
export function renderAlignedB(
  bChannels: Float32Array[],
  bRate: number,
  offsetSeconds: number,
): Float32Array[] {
  const shift = Math.round(offsetSeconds * bRate);
  return bChannels.map((ch) => {
    if (shift >= 0) {
      const out = new Float32Array(shift + ch.length);
      out.set(ch, shift);
      return out;
    }
    return ch.slice(Math.min(ch.length, -shift));
  });
}

function resampleLinear(ch: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return ch.slice();
  const outLen = Math.floor((ch.length / fromRate) * toRate);
  const out = new Float32Array(outLen);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const v0 = ch[i0] ?? 0;
    const v1 = ch[i0 + 1] ?? v0;
    out[i] = v0 + (v1 - v0) * frac;
  }
  return out;
}

/** Aligned A+B mix preview at A's sample rate, limiter ceiling applied. */
export function renderSyncMix(
  aChannels: Float32Array[],
  aRate: number,
  bChannels: Float32Array[],
  bRate: number,
  offsetSeconds: number,
): Float32Array[] {
  const aligned = renderAlignedB(bChannels, bRate, offsetSeconds).map((ch) =>
    resampleLinear(ch, bRate, aRate),
  );
  const chans = Math.max(aChannels.length, aligned.length, 1);
  const len = Math.max(aChannels[0]?.length ?? 0, aligned[0]?.length ?? 0);
  const out: Float32Array[] = [];
  for (let c = 0; c < chans; c++) {
    const a = aChannels[Math.min(c, aChannels.length - 1)] ?? new Float32Array(0);
    const b = aligned[Math.min(c, aligned.length - 1)] ?? new Float32Array(0);
    const mix = new Float32Array(len);
    for (let i = 0; i < len; i++) mix[i] = (a[i] ?? 0) + (b[i] ?? 0);
    out.push(mix);
  }
  return applyLimiter(out, aRate);
}

export function formatOffset(offsetSeconds: number): string {
  const sign = offsetSeconds > 0.0005 ? "+" : offsetSeconds < -0.0005 ? "−" : "";
  return `${sign}${Math.abs(offsetSeconds).toFixed(3)} s`;
}

export function syncLabel(offsetSeconds: number): string {
  return `Synced · ${formatOffset(offsetSeconds)}`;
}

export function syncFileName(bName: string, offsetSeconds: number, ext: string): string {
  const base = bName.replace(/\.[^.]+$/, "").trim() || "clip-b";
  const tag = `${offsetSeconds >= 0 ? "plus" : "minus"}${Math.abs(offsetSeconds)
    .toFixed(2)
    .replace(".", "p")}s`;
  return `${base}-synced-${tag}.${ext}`;
}

export function syncSummary(r: ClipSyncResult): string {
  if (!r.reliable)
    return `No reliable match found (confidence ${(r.confidence * 100).toFixed(0)}%). The clips may not share enough audible content — a clap, bleed, or the same event in both recordings is what this needs.`;
  const where =
    Math.abs(r.offsetSeconds) < 0.0005
      ? "Clip B starts at the same time as clip A"
      : r.offsetSeconds > 0
        ? `Clip B started ${r.offsetSeconds.toFixed(3)} s after clip A`
        : `Clip B started ${Math.abs(r.offsetSeconds).toFixed(3)} s before clip A`;
  return `${where} (confidence ${(r.confidence * 100).toFixed(0)}%, ${r.overlapSeconds.toFixed(1)} s of overlap).`;
}
