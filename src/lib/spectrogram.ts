import { fft } from "./noise-reduction";

/**
 * Spectrogram & audio analysis — pure logic/DSP, free/browser-local.
 * STFT reuses the radix-2 FFT from noise-reduction (Hann window).
 * Magnitudes are normalized so a full-scale sine reads ~0 dB at its
 * peak bin (Hann coherent gain: peak magnitude = A·N/4).
 * Everything here is an estimate: window size trades time detail
 * against frequency detail, and readouts average over the clip.
 */

export const FFT_SIZES = [512, 1024, 2048, 4096, 8192] as const;
export type FftSize = (typeof FFT_SIZES)[number];
export const DEFAULT_FFT_SIZE: FftSize = 2048;
export const MIN_FREQ_HZ = 20;
export const MAX_FREQ_HZ = 20_000;
export const MIN_FLOOR_DB = -100;
export const MAX_FLOOR_DB = -30;
export const DEFAULT_FLOOR_DB = -80;
export const MAX_COLUMNS = 900;

export type SpectrogramSettings = {
  fftSize: FftSize;
  /** Bottom of the colour scale, dB. */
  floorDb: number;
  /** Top of the colour scale, dB. */
  ceilingDb: number;
};

export const DEFAULT_SPECTROGRAM: SpectrogramSettings = {
  fftSize: DEFAULT_FFT_SIZE,
  floorDb: DEFAULT_FLOOR_DB,
  ceilingDb: 0,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);

export function sanitizeSpectrogram(s: SpectrogramSettings): SpectrogramSettings {
  const fftSize = (FFT_SIZES as readonly number[]).includes(s.fftSize)
    ? s.fftSize
    : DEFAULT_FFT_SIZE;
  const floorDb = clamp(finiteOr(s.floorDb, DEFAULT_FLOOR_DB), MIN_FLOOR_DB, MAX_FLOOR_DB);
  const ceilingDb = clamp(finiteOr(s.ceilingDb, 0), floorDb + 10, 6);
  return { fftSize, floorDb, ceilingDb };
}

export type SpectrogramData = {
  fftSize: number;
  hop: number;
  /** Number of time frames (columns). */
  frames: number;
  /** Frequency bins per frame (fftSize/2 + 1). */
  bins: number;
  /** Row-major dB magnitudes: frames × bins. */
  db: Float32Array;
  /** Centre time of each frame, seconds. */
  frameTimes: Float32Array;
  binHz: number;
  duration: number;
  sampleRate: number;
};

function mixDown(channels: Float32Array[]): Float32Array {
  const n = channels[0]?.length ?? 0;
  const mono = new Float32Array(n);
  if (!channels.length) return mono;
  for (const ch of channels) for (let i = 0; i < n; i++) mono[i]! += ch[i]! / channels.length;
  return mono;
}

/**
 * STFT magnitude spectrogram of the mono mix. Hop is fftSize/4 for
 * short clips and grows so long clips stay within MAX_COLUMNS frames
 * (time detail is traded away, stated in UI).
 */
export function computeSpectrogram(
  channels: Float32Array[],
  sampleRate: number,
  fftSize: number,
  maxColumns = MAX_COLUMNS,
): SpectrogramData {
  const size = (FFT_SIZES as readonly number[]).includes(fftSize) ? fftSize : DEFAULT_FFT_SIZE;
  const mono = mixDown(channels);
  const n = mono.length;
  const bins = size / 2 + 1;
  const duration = sampleRate > 0 ? n / sampleRate : 0;
  const hop = Math.max(size / 4, Math.ceil(n / Math.max(1, maxColumns)) || size / 4);
  const frames = n === 0 ? 0 : Math.max(1, Math.ceil(n / hop));
  const db = new Float32Array(frames * bins);
  const frameTimes = new Float32Array(frames);
  const win = new Float32Array(size);
  for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  const norm = 4 / size;
  for (let f = 0; f < frames; f++) {
    const start = f * hop;
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < size; i++) {
      const idx = start + i;
      if (idx < n) re[i] = mono[idx]! * win[i]!;
    }
    fft(re, im);
    for (let b = 0; b < bins; b++) {
      const mag = Math.hypot(re[b]!, im[b]!) * norm;
      db[f * bins + b] = mag > 0 ? 20 * Math.log10(mag) : -Infinity;
    }
    frameTimes[f] = sampleRate > 0 ? (start + size / 2) / sampleRate : 0;
  }
  return {
    fftSize: size,
    hop,
    frames,
    bins,
    db,
    frameTimes,
    binHz: sampleRate > 0 ? sampleRate / size : 0,
    duration,
    sampleRate,
  };
}

/** Peak-frequency estimate for one frame (bins below minHz ignored). */
export function framePeakFrequency(
  data: SpectrogramData,
  frame: number,
  minHz = MIN_FREQ_HZ,
): { hz: number; db: number } | null {
  if (frame < 0 || frame >= data.frames || data.binHz <= 0) return null;
  const startBin = Math.max(1, Math.ceil(minHz / data.binHz));
  let bestBin = -1;
  let bestDb = -Infinity;
  for (let b = startBin; b < data.bins; b++) {
    const v = data.db[frame * data.bins + b]!;
    if (v > bestDb) {
      bestDb = v;
      bestBin = b;
    }
  }
  if (bestBin < 0 || !Number.isFinite(bestDb)) return null;
  return { hz: bestBin * data.binHz, db: bestDb };
}

/** Peak frequency at a time in seconds (nearest frame). */
export function peakFrequencyAt(
  data: SpectrogramData,
  seconds: number,
): { hz: number; db: number } | null {
  if (!data.frames) return null;
  const hopSeconds = data.sampleRate > 0 ? data.hop / data.sampleRate : 0;
  const frame = hopSeconds > 0 ? clamp(Math.round(seconds / hopSeconds), 0, data.frames - 1) : 0;
  return framePeakFrequency(data, frame);
}

export type SpectralStats = {
  /** Strongest bin of the average spectrum, Hz (null for silence). */
  peakHz: number | null;
  /** Power-weighted mean frequency, Hz. */
  centroidHz: number | null;
  /** Power-weighted spread around the centroid, Hz. */
  bandwidthHz: number | null;
  /** Frequency below which 85% of power sits, Hz. */
  rolloffHz: number | null;
};

/** Whole-clip spectral shape from the frame-averaged power spectrum. */
export function spectralStats(data: SpectrogramData, minHz = MIN_FREQ_HZ): SpectralStats {
  const empty: SpectralStats = {
    peakHz: null,
    centroidHz: null,
    bandwidthHz: null,
    rolloffHz: null,
  };
  if (!data.frames || data.binHz <= 0) return empty;
  const startBin = Math.max(1, Math.ceil(minHz / data.binHz));
  const power = new Float64Array(data.bins);
  // Stride frames on very long spectrograms; average shape is stable.
  const stride = Math.max(1, Math.floor(data.frames / 450));
  let used = 0;
  for (let f = 0; f < data.frames; f += stride) {
    used++;
    for (let b = startBin; b < data.bins; b++) {
      const v = data.db[f * data.bins + b]!;
      if (Number.isFinite(v)) power[b]! += Math.pow(10, v / 10);
    }
  }
  if (!used) return empty;
  let total = 0;
  let weighted = 0;
  let peakBin = -1;
  let peakPower = 0;
  for (let b = startBin; b < data.bins; b++) {
    const p = power[b]! / used;
    power[b] = p;
    total += p;
    weighted += p * b * data.binHz;
    if (p > peakPower) {
      peakPower = p;
      peakBin = b;
    }
  }
  if (!(total > 0) || peakBin < 0) return empty;
  const centroid = weighted / total;
  let variance = 0;
  let cumulative = 0;
  let rolloff: number | null = null;
  for (let b = startBin; b < data.bins; b++) {
    const hz = b * data.binHz;
    variance += power[b]! * (hz - centroid) * (hz - centroid);
    cumulative += power[b]!;
    if (rolloff === null && cumulative >= 0.85 * total) rolloff = hz;
  }
  return {
    peakHz: peakBin * data.binHz,
    centroidHz: centroid,
    bandwidthHz: Math.sqrt(variance / total),
    rolloffHz: rolloff,
  };
}

export type TimeDomainStats = {
  peakDb: number;
  rmsDb: number;
  /** Peak minus RMS, dB — headroom usage of the waveform. */
  crestDb: number | null;
  /** Mean sample value (0 is ideal; |x| > ~0.01 wastes headroom). */
  dcOffset: number;
  /** Samples at/above 0.999 full scale across all channels. */
  clippingCount: number;
  clippingPercent: number;
  /** Sign changes per second on the mono mix. */
  zeroCrossingsPerSecond: number;
  /** 95th minus 10th percentile 50 ms frame RMS, dB (estimate). */
  dynamicRangeDb: number | null;
};

const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export function timeDomainStats(channels: Float32Array[], sampleRate: number): TimeDomainStats {
  const n = channels[0]?.length ?? 0;
  let peak = 0;
  let sumSq = 0;
  let sum = 0;
  let count = 0;
  let clipping = 0;
  for (const ch of channels)
    for (let i = 0; i < n; i++) {
      const v = ch[i]!;
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (a >= 0.999) clipping++;
      sumSq += v * v;
      sum += v;
      count++;
    }
  const rms = count ? Math.sqrt(sumSq / count) : 0;
  const mono = mixDown(channels);
  let crossings = 0;
  for (let i = 1; i < mono.length; i++) {
    if ((mono[i - 1]! < 0 && mono[i]! >= 0) || (mono[i - 1]! >= 0 && mono[i]! < 0)) crossings++;
  }
  const seconds = sampleRate > 0 ? n / sampleRate : 0;
  // Dynamic range estimate from 50 ms frame levels.
  let dynamicRangeDb: number | null = null;
  if (sampleRate > 0 && n > 0) {
    const frame = Math.max(1, Math.round(sampleRate * 0.05));
    const levels: number[] = [];
    for (let start = 0; start < n; start += frame) {
      const end = Math.min(n, start + frame);
      let s = 0;
      for (let i = start; i < end; i++) s += mono[i]! * mono[i]!;
      const level = toDb(Math.sqrt(s / Math.max(1, end - start)));
      if (Number.isFinite(level)) levels.push(level);
    }
    if (levels.length >= 4) {
      levels.sort((a, b) => a - b);
      const p10 = levels[Math.floor(levels.length * 0.1)]!;
      const p95 = levels[Math.min(levels.length - 1, Math.floor(levels.length * 0.95))]!;
      dynamicRangeDb = Math.max(0, p95 - p10);
    }
  }
  return {
    peakDb: toDb(peak),
    rmsDb: toDb(rms),
    crestDb: peak > 0 && rms > 0 ? toDb(peak) - toDb(rms) : null,
    dcOffset: count ? sum / count : 0,
    clippingCount: clipping,
    clippingPercent: count ? (clipping / count) * 100 : 0,
    zeroCrossingsPerSecond: seconds > 0 ? crossings / seconds : 0,
    dynamicRangeDb,
  };
}

/* ---------------- colour + axes ---------------- */

// Inferno-like stops: black → purple → red → orange → pale yellow.
const COLOR_STOPS: Array<[number, number, number, number]> = [
  [0, 0, 0, 4],
  [0.25, 87, 16, 110],
  [0.5, 188, 55, 84],
  [0.75, 249, 142, 9],
  [1, 252, 255, 164],
];

/** Map 0..1 to an RGB triple (clamped, always finite 0–255). */
export function spectrogramColor(t: number): [number, number, number] {
  const x = clamp(finiteOr(t, 0), 0, 1);
  for (let i = 1; i < COLOR_STOPS.length; i++) {
    const [x1, r1, g1, b1] = COLOR_STOPS[i]!;
    if (x <= x1) {
      const [x0, r0, g0, b0] = COLOR_STOPS[i - 1]!;
      const f = x1 > x0 ? (x - x0) / (x1 - x0) : 0;
      return [
        Math.round(r0 + (r1 - r0) * f),
        Math.round(g0 + (g1 - g0) * f),
        Math.round(b0 + (b1 - b0) * f),
      ];
    }
  }
  const last = COLOR_STOPS[COLOR_STOPS.length - 1]!;
  return [last[1], last[2], last[3]];
}

/** dB → 0..1 within the colour scale; -Infinity/silence maps to 0. */
export function dbToUnit(db: number, floorDb: number, ceilingDb: number): number {
  if (!Number.isFinite(db)) return 0;
  if (!(ceilingDb > floorDb)) return 0;
  return clamp((db - floorDb) / (ceilingDb - floorDb), 0, 1);
}

/** Log-frequency axis: fraction 0 at minHz (bottom) → 1 at maxHz (top). */
export function freqToFraction(hz: number, minHz = MIN_FREQ_HZ, maxHz = MAX_FREQ_HZ): number {
  if (!(hz > 0) || !(maxHz > minHz)) return 0;
  return clamp(Math.log(hz / minHz) / Math.log(maxHz / minHz), 0, 1);
}

export function fractionToFreq(fraction: number, minHz = MIN_FREQ_HZ, maxHz = MAX_FREQ_HZ): number {
  const f = clamp(finiteOr(fraction, 0), 0, 1);
  return minHz * Math.pow(maxHz / minHz, f);
}

export function formatHz(hz: number | null): string {
  if (hz === null || !Number.isFinite(hz)) return "—";
  if (hz >= 1000) return `${(hz / 1000).toFixed(hz >= 10_000 ? 1 : 2)} kHz`;
  return `${Math.round(hz)} Hz`;
}

export function spectrogramFileName(sourceName: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  return `${base}-spectrogram.png`;
}

export function spectrogramSummary(data: SpectrogramData, spectral: SpectralStats): string {
  const peak = spectral.peakHz ? `peak ${formatHz(spectral.peakHz)}` : "no clear peak";
  const centroid = spectral.centroidHz
    ? `centroid ${formatHz(spectral.centroidHz)}`
    : "no centroid";
  return `Spectrogram · FFT ${data.fftSize} · ${peak} · ${centroid}`;
}
