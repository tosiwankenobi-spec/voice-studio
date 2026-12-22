import { fft } from "./noise-reduction";

/**
 * BPM & key detection (Studio Sound panel under the Ringtone maker).
 * Pure, browser-local analysis — nothing is changed, saved or sent.
 *
 * Tempo: spectral-flux onset envelope (1024 FFT, 512 hop) followed
 * by autocorrelation over lags for 40–240 BPM, scored as a comb
 * (the lag plus its multiples) with a mild prior favouring the
 * 60–180 range most music sits in, so a steady 120 BPM beat is not
 * reported as 60. First-beat offset is the phase that best lines
 * the beat grid up with the onset envelope.
 *
 * Key: chromagram (4096 FFT) folded to 12 pitch classes, correlated
 * against the Krumhansl–Schmuckler major/minor key profiles; the
 * top three keys come back with their correlation scores.
 *
 * Both are estimates. They work best on music with a steady beat
 * and clear harmony; speech, rubato and heavily syncopated or
 * atonal material can read wrong, and the UI/Vera say so.
 */

export const MIN_BPM = 40;
export const MAX_BPM = 240;
/** Analysis window cap so a long clip stays fast in-tab. */
export const MAX_ANALYSIS_SECONDS = 120;
/** sessionStorage handoff: detected BPM → Tone generator metronome. */
export const BPM_HANDOFF_KEY = "vocalis:bpm-handoff";

export type TempoResult = {
  bpm: number;
  /** 0..1 — how strongly the onset envelope repeats at this period. */
  confidence: number;
  /** Seconds between beats. */
  periodSeconds: number;
  /** Estimated time of the first beat, 0 ≤ offset < period. */
  firstBeatOffsetSeconds: number;
  /** Half/double-time alternatives inside 40–240, when they exist. */
  halfBpm: number | null;
  doubleBpm: number | null;
};

export type KeyCandidate = {
  /** e.g. "C major", "F# minor". */
  name: string;
  tonic: string;
  mode: "major" | "minor";
  /** Pearson correlation with the KS profile, -1..1. */
  score: number;
  /** The relative major/minor sharing this key signature. */
  relative: string;
};

export type KeyResult = {
  top: KeyCandidate[];
  /** Normalized chroma, C first, sums to 1. */
  chroma: number[];
};

export type BpmKeyResult = {
  tempo: TempoResult | null;
  key: KeyResult | null;
  analysedSeconds: number;
  truncated: boolean;
};

export const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

// Krumhansl–Schmuckler key profiles (C major / C minor orientation).
const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

function monoMix(channels: Float32Array[], maxSamples: number): Float32Array {
  const len = Math.min(channels[0]?.length ?? 0, maxSamples);
  const out = new Float32Array(len);
  const usable = channels.filter((c) => c.length >= len);
  if (!usable.length) return out;
  for (const ch of usable)
    for (let i = 0; i < len; i++) out[i] = (out[i] ?? 0) + (ch[i] ?? 0) / usable.length;
  return out;
}

const peakOf = (x: Float32Array) => {
  let p = 0;
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i] ?? 0));
  return p;
};

/** Spectral-flux onset envelope; framesPerSecond = sampleRate / hop. */
export function onsetEnvelope(
  mono: Float32Array,
  sampleRate: number,
): { envelope: Float32Array; framesPerSecond: number } {
  const size = 1024;
  const hop = 512;
  const frames = Math.max(0, Math.floor((mono.length - size) / hop) + 1);
  const envelope = new Float32Array(frames);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  let prev: Float32Array | null = null;
  for (let f = 0; f < frames; f++) {
    const start = f * hop;
    for (let i = 0; i < size; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
      re[i] = (mono[start + i] ?? 0) * w;
      im[i] = 0;
    }
    fft(re, im);
    const mag = new Float32Array(size / 2);
    let flux = 0;
    for (let k = 0; k < size / 2; k++) {
      mag[k] = Math.hypot(re[k] ?? 0, im[k] ?? 0);
      if (prev) flux += Math.max(0, (mag[k] ?? 0) - (prev[k] ?? 0));
    }
    envelope[f] = prev ? flux : 0;
    prev = mag;
  }
  return { envelope, framesPerSecond: sampleRate / hop };
}

export function detectTempo(mono: Float32Array, sampleRate: number): TempoResult | null {
  if (sampleRate <= 0 || mono.length < sampleRate * 2 || peakOf(mono) < 1e-4) return null;
  const raw = onsetEnvelope(mono, sampleRate);
  const framesPerSecond = raw.framesPerSecond;
  // Smooth twice: onset peaks are 1–2 frames wide and the true
  // period rarely lands on a whole frame, so unsmoothed
  // autocorrelation favours double-length lags that happen to align.
  const smooth = (src: Float32Array) => {
    const out = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const a = src[Math.max(0, i - 1)] ?? 0;
      const c = src[Math.min(src.length - 1, i + 1)] ?? 0;
      out[i] = 0.25 * a + 0.5 * (src[i] ?? 0) + 0.25 * c;
    }
    return out;
  };
  const envelope = smooth(smooth(raw.envelope));
  const n = envelope.length;
  if (n < 32) return null;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += envelope[i] ?? 0;
  mean /= n;
  if (mean <= 0) return null;
  const x = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    x[i] = (envelope[i] ?? 0) - mean;
    energy += (x[i] ?? 0) * (x[i] ?? 0);
  }
  if (energy <= 0) return null;

  const minLag = Math.max(2, Math.floor((60 / MAX_BPM) * framesPerSecond));
  const maxLag = Math.min(n - 2, Math.ceil((60 / MIN_BPM) * framesPerSecond));
  if (maxLag <= minLag) return null;

  // Normalized autocorrelation for every lag we might comb over.
  const maxCombLag = Math.min(n - 2, maxLag * 4);
  const autocorr = new Float32Array(maxCombLag + 1);
  for (let lag = 1; lag <= maxCombLag; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < n; i++) sum += (x[i] ?? 0) * (x[i + lag] ?? 0);
    autocorr[lag] = sum / energy;
  }

  let bestLag = minLag;
  let bestScore = -Infinity;
  const scores = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * framesPerSecond) / lag;
    // Mild log prior centred on 120 BPM: breaks half/double ties
    // toward the tempo most music actually sits at.
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 1.1, 2));
    let comb = 0;
    let weight = 0;
    for (let k = 1; k <= 4 && lag * k <= maxCombLag; k++) {
      comb += (autocorr[lag * k] ?? 0) / k;
      weight += 1 / k;
    }
    const score = (comb / weight) * (0.55 + 0.45 * prior);
    scores[lag] = score;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  // Fundamental correction: autocorrelation also peaks at multiples
  // of the true period, so if half the winning lag scores nearly as
  // well, the shorter period is the beat (90, not 45). A true slow
  // tempo scores poorly at half lag, so it is left alone.
  for (;;) {
    const half = Math.round(bestLag / 2);
    if (half < minLag) break;
    // Onset autocorrelation peaks are narrow; search ±2 frames.
    let cand = half;
    for (let d = -2; d <= 2; d++) {
      const l = half + d;
      if (l >= minLag && l <= maxLag && (scores[l] ?? 0) > (scores[cand] ?? 0)) cand = l;
    }
    if ((scores[cand] ?? 0) < 0.82 * bestScore) break;
    bestLag = cand;
    bestScore = scores[cand] ?? 0;
  }

  // Parabolic interpolation for a fractional lag.
  let lagFrac = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const a = scores[bestLag - 1] ?? 0;
    const b = scores[bestLag] ?? 0;
    const c = scores[bestLag + 1] ?? 0;
    const denom = a - 2 * b + c;
    if (denom !== 0) lagFrac = bestLag + clamp((0.5 * (a - c)) / denom, -0.5, 0.5);
  }
  const periodSeconds = lagFrac / framesPerSecond;
  const bpm = clamp(60 / periodSeconds, MIN_BPM, MAX_BPM);
  const confidence = clamp((autocorr[bestLag] ?? 0) * 1.6, 0, 1);

  // Beat phase: offset in [0, period) whose grid hits the most onset.
  let bestOffset = 0;
  let bestPhaseScore = -Infinity;
  const steps = Math.max(8, Math.round(lagFrac));
  for (let s = 0; s < steps; s++) {
    const offset = (s / steps) * lagFrac;
    let sum = 0;
    let count = 0;
    for (let t = offset; t < n; t += lagFrac) {
      sum += envelope[Math.min(n - 1, Math.round(t))] ?? 0;
      count++;
    }
    const score = count ? sum / count : 0;
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestOffset = offset;
    }
  }

  return {
    bpm,
    confidence,
    periodSeconds,
    firstBeatOffsetSeconds: bestOffset / framesPerSecond,
    halfBpm: bpm / 2 >= MIN_BPM - 1 ? Math.max(MIN_BPM, bpm / 2) : null,
    doubleBpm: bpm * 2 <= MAX_BPM + 2 ? Math.min(MAX_BPM, bpm * 2) : null,
  };
}

/** Normalized 12-bin chromagram (C first), or null for silence. */
export function chromagram(mono: Float32Array, sampleRate: number): number[] | null {
  if (sampleRate <= 0 || mono.length < 4096 || peakOf(mono) < 1e-4) return null;
  const size = 4096;
  const hop = 2048;
  const frames = Math.floor((mono.length - size) / hop) + 1;
  if (frames < 1) return null;
  // Cap frame count on long clips by striding.
  const stride = Math.max(1, Math.ceil(frames / 600));
  const chroma = new Array<number>(12).fill(0);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  let used = 0;
  for (let f = 0; f < frames; f += stride) {
    const start = f * hop;
    let framePeak = 0;
    for (let i = 0; i < size; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
      re[i] = (mono[start + i] ?? 0) * w;
      im[i] = 0;
      framePeak = Math.max(framePeak, Math.abs(mono[start + i] ?? 0));
    }
    if (framePeak < 1e-3) continue;
    fft(re, im);
    for (let k = 1; k < size / 2; k++) {
      const freq = (k * sampleRate) / size;
      if (freq < 50 || freq > 5000) continue;
      const mag = Math.hypot(re[k] ?? 0, im[k] ?? 0);
      if (mag <= 0) continue;
      const midi = Math.round(69 + 12 * Math.log2(freq / 440));
      const pc = ((midi % 12) + 12) % 12;
      // sqrt compresses loud harmonics so fundamentals still count.
      chroma[pc] = (chroma[pc] ?? 0) + Math.sqrt(mag);
    }
    used++;
  }
  if (!used) return null;
  const total = chroma.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  return chroma.map((v) => v / total);
}

function pearson(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += ((a[i] ?? 0) - ma) * ((b[i] ?? 0) - mb);
    da += ((a[i] ?? 0) - ma) ** 2;
    db += ((b[i] ?? 0) - mb) ** 2;
  }
  if (da <= 0 || db <= 0) return 0;
  return clamp(num / Math.sqrt(da * db), -1, 1);
}

export function keyCandidates(chroma: number[]): KeyCandidate[] {
  const out: KeyCandidate[] = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ["major", "minor"] as const) {
      const profile = mode === "major" ? KS_MAJOR : KS_MINOR;
      const rotated = profile.map((_, i) => profile[(i - tonic + 12) % 12] ?? 0);
      const relativeTonic = mode === "major" ? (tonic + 9) % 12 : (tonic + 3) % 12;
      out.push({
        name: `${NOTE_NAMES[tonic]} ${mode}`,
        tonic: NOTE_NAMES[tonic] ?? "C",
        mode,
        score: pearson(chroma, rotated),
        relative: `${NOTE_NAMES[relativeTonic]} ${mode === "major" ? "minor" : "major"}`,
      });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

export function detectKey(mono: Float32Array, sampleRate: number): KeyResult | null {
  const chroma = chromagram(mono, sampleRate);
  if (!chroma) return null;
  return { top: keyCandidates(chroma).slice(0, 3), chroma };
}

export function analyseBpmKey(channels: Float32Array[], sampleRate: number): BpmKeyResult {
  const totalSeconds = sampleRate > 0 ? (channels[0]?.length ?? 0) / sampleRate : 0;
  const mono = monoMix(channels, Math.floor(MAX_ANALYSIS_SECONDS * sampleRate));
  return {
    tempo: detectTempo(mono, sampleRate),
    key: detectKey(mono, sampleRate),
    analysedSeconds: sampleRate > 0 ? mono.length / sampleRate : 0,
    truncated: totalSeconds > MAX_ANALYSIS_SECONDS,
  };
}

/**
 * Tap-tempo from tap timestamps (ms). Uses the median interval of
 * the recent taps; a gap over 2s starts a fresh run. Null until
 * at least two taps in the current run.
 */
export function tapTempo(tapsMs: number[]): number | null {
  const taps = tapsMs.filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  let runStart = 0;
  for (let i = 1; i < taps.length; i++) {
    if ((taps[i] ?? 0) - (taps[i - 1] ?? 0) > 2000) runStart = i;
  }
  const run = taps.slice(runStart).slice(-9);
  if (run.length < 2) return null;
  const intervals: number[] = [];
  for (let i = 1; i < run.length; i++) intervals.push((run[i] ?? 0) - (run[i - 1] ?? 0));
  intervals.sort((a, b) => a - b);
  const median = intervals[Math.floor(intervals.length / 2)] ?? 0;
  if (median <= 0) return null;
  return clamp(60000 / median, MIN_BPM, MAX_BPM);
}

export function bpmKeySummary(result: BpmKeyResult, sourceName: string): string {
  const lines = [`BPM & key estimate — ${sourceName}`];
  if (result.tempo) {
    const t = result.tempo;
    lines.push(
      `Tempo: ${t.bpm.toFixed(1)} BPM (confidence ${Math.round(t.confidence * 100)}%, ` +
        `beat every ${t.periodSeconds.toFixed(3)}s, first beat ≈ ${t.firstBeatOffsetSeconds.toFixed(2)}s` +
        `${t.halfBpm ? `, half-time ${t.halfBpm.toFixed(1)}` : ""}` +
        `${t.doubleBpm ? `, double-time ${t.doubleBpm.toFixed(1)}` : ""})`,
    );
  } else {
    lines.push("Tempo: no steady beat found");
  }
  if (result.key?.top.length) {
    lines.push(
      `Key: ${result.key.top
        .map((k) => `${k.name} (${k.score.toFixed(2)})`)
        .join(", ")} — relative of the top key: ${result.key.top[0]?.relative ?? ""}`,
    );
  } else {
    lines.push("Key: no clear key found");
  }
  lines.push(
    `Analysed ${result.analysedSeconds.toFixed(1)}s${result.truncated ? ` (first ${MAX_ANALYSIS_SECONDS}s)` : ""} in Vocalis. Estimates — best on music with a steady beat.`,
  );
  return lines.join("\n");
}
