import { applyLimiter } from "./enhance";
import { FFT_SIZE, fft } from "./noise-reduction";

/**
 * Spectral repair (Studio Sound page) — pure, browser-local,
 * free, no credits, nothing leaves the device until Save.
 *
 * The user drag-selects a time × frequency region on the
 * spectrogram (a beep, a phone ring, a chair squeak). Inside the
 * region each bin's magnitude is pulled toward what the
 * surrounding audio suggests it should be: log-domain
 * interpolation between the frames just before/after the region
 * (same bin) and between the bins just below/above it (same
 * frame), taking the quieter of the two estimates. Phase stays
 * the original's — only magnitudes move, and only downward
 * (repair never boosts). A feathered mask (time + log-frequency)
 * blends the edges so the patch doesn't click or leave a hard
 * rectangular hole.
 *
 * Honest limits: this works on narrowband or short sounds that
 * stand out from their surroundings. It cannot remove a voice or
 * music that overlaps the wanted sound in time and frequency —
 * the interpolation has nothing clean to copy from, and a big
 * region leaves an audible dull patch. Classic spectral editing,
 * not AI source separation.
 */

export type RepairRegion = {
  startSec: number;
  endSec: number;
  lowHz: number;
  highHz: number;
};

export type SpectralRepairSettings = {
  /** How fully magnitudes move to the interpolated estimate, 0–100. */
  strength: number;
  /** Edge blend width, 0–100 (time + log-frequency feather). */
  feather: number;
};

export type SpectralGuideId = "beep" | "phone-ring" | "chair-squeak";

export const SPECTRAL_GUIDES: Array<{
  id: SpectralGuideId;
  label: string;
  blurb: string;
  settings: SpectralRepairSettings;
}> = [
  {
    id: "beep",
    label: "Remove a beep/whistle",
    blurb:
      "A beep is a thin bright line on the spectrogram. Drag a tight box around just the line, a little wider in time than the beep itself.",
    settings: { strength: 95, feather: 30 },
  },
  {
    id: "phone-ring",
    label: "Phone ring",
    blurb:
      "Rings repeat in bursts. Box each burst separately (several regions), covering the ring's bands but as little voice as you can.",
    settings: { strength: 85, feather: 60 },
  },
  {
    id: "chair-squeak",
    label: "Chair squeak",
    blurb:
      "Squeaks sweep in pitch, so the box may need to be taller. Keep it short in time and use a soft feather so speech under it survives.",
    settings: { strength: 75, feather: 70 },
  },
];

export const DEFAULT_SPECTRAL_REPAIR: SpectralRepairSettings = { strength: 90, feather: 50 };
export const MAX_REPAIR_REGIONS = 20;
export const MIN_REGION_SEC = 0.02;
export const MIN_REGION_HZ = 20;
export const MAX_REGION_HZ = 20_000;

const HOP = FFT_SIZE / 4;
const BINS = FFT_SIZE / 2 + 1;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const smoothstep = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

export function sanitizeSpectralRepair(s: SpectralRepairSettings): SpectralRepairSettings {
  return {
    strength: Math.round(clamp(finiteOr(s.strength, DEFAULT_SPECTRAL_REPAIR.strength), 0, 100)),
    feather: Math.round(clamp(finiteOr(s.feather, DEFAULT_SPECTRAL_REPAIR.feather), 0, 100)),
  };
}

/** Clamp/normalize one region; null when it collapses to nothing. */
export function sanitizeRegion(r: RepairRegion, durationSec?: number): RepairRegion | null {
  let start = Math.max(0, finiteOr(r.startSec, 0));
  let end = Math.max(0, finiteOr(r.endSec, 0));
  if (end < start) [start, end] = [end, start];
  if (durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0) {
    start = Math.min(start, durationSec);
    end = Math.min(end, durationSec);
  }
  if (end - start < MIN_REGION_SEC) return null;
  let low = clamp(finiteOr(r.lowHz, MIN_REGION_HZ), MIN_REGION_HZ, MAX_REGION_HZ);
  let high = clamp(finiteOr(r.highHz, MAX_REGION_HZ), MIN_REGION_HZ, MAX_REGION_HZ);
  if (high < low) [low, high] = [high, low];
  if (high < low * 1.05) high = Math.min(MAX_REGION_HZ, low * 1.05);
  if (high <= low) return null;
  return { startSec: start, endSec: end, lowHz: low, highHz: high };
}

export function sanitizeRegions(regions: RepairRegion[], durationSec?: number): RepairRegion[] {
  const out: RepairRegion[] = [];
  for (const r of regions ?? []) {
    const clean = sanitizeRegion(r, durationSec);
    if (clean) out.push(clean);
    if (out.length >= MAX_REPAIR_REGIONS) break;
  }
  return out;
}

export const isSpectralRepairIdentity = (
  regions: RepairRegion[],
  s: SpectralRepairSettings,
): boolean => sanitizeRegions(regions).length === 0 || sanitizeSpectralRepair(s).strength <= 0;

export function spectralRepairLabel(regions: RepairRegion[]): string {
  const n = sanitizeRegions(regions).length;
  return `Spectral repair · ${n} region${n === 1 ? "" : "s"}`;
}

export function spectralRepairSummary(regions: RepairRegion[], s: SpectralRepairSettings): string {
  const clean = sanitizeSpectralRepair(s);
  const list = sanitizeRegions(regions)
    .map(
      (r) =>
        `${r.startSec.toFixed(2)}–${r.endSec.toFixed(2)}s, ${Math.round(r.lowHz)}–${Math.round(r.highHz)} Hz`,
    )
    .join("; ");
  return `${spectralRepairLabel(regions)}, strength ${clean.strength}, feather ${clean.feather}${list ? ` (${list})` : ""}.`;
}

export function spectralRepairFileName(
  sourceName: string,
  regions: RepairRegion[],
  ext: string,
): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  return `${base}-spectral-repair-${sanitizeRegions(regions).length}regions.${ext}`;
}

const HANN = (() => {
  const w = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE);
  return w;
})();

function mixDown(channels: Float32Array[]): Float32Array {
  const n = channels[0]?.length ?? 0;
  const mono = new Float32Array(n);
  if (!channels.length) return mono;
  for (const ch of channels) for (let i = 0; i < n; i++) mono[i]! += ch[i]! / channels.length;
  return mono;
}

/**
 * Feathered mask weight for one point: 1 well inside the region,
 * 0 a feather-width outside it, smooth through the edge (0.5 at
 * the edge itself). Feather scales to ±0.15 s in time and
 * ±0.6 octave in frequency at 100.
 */
export function regionWeight(
  region: RepairRegion,
  timeSec: number,
  freqHz: number,
  feather: number,
): number {
  const f = clamp(finiteOr(feather, 0), 0, 100) / 100;
  const featherSec = f * 0.15;
  const featherOct = f * 0.6;
  let wTime: number;
  if (featherSec <= 0) {
    wTime = timeSec >= region.startSec && timeSec <= region.endSec ? 1 : 0;
  } else {
    const inside = Math.min(timeSec - region.startSec, region.endSec - timeSec);
    wTime = smoothstep((inside + featherSec) / (2 * featherSec));
  }
  if (wTime <= 0 || !(freqHz > 0)) return 0;
  let wFreq: number;
  if (featherOct <= 0) {
    wFreq = freqHz >= region.lowHz && freqHz <= region.highHz ? 1 : 0;
  } else {
    const oct = Math.log2(freqHz);
    const inside = Math.min(oct - Math.log2(region.lowHz), Math.log2(region.highHz) - oct);
    wFreq = smoothstep((inside + featherOct) / (2 * featherOct));
  }
  return wTime * wFreq;
}

export type SpectralRepairResult = {
  channels: Float32Array[];
  /** What was removed (original − repaired, before the limiter). */
  residual: Float32Array[];
  regionsApplied: number;
  /** Fraction of time×frequency cells the mask touched (>0.05). */
  treatedFraction: number;
};

/**
 * Render the repaired audio plus the residual. No regions (or
 * strength 0) returns exact copies. Non-identity renders pass
 * the -1 dB limiter; phase is the original's throughout.
 */
export function renderSpectralRepair(
  channels: Float32Array[],
  sampleRate: number,
  regions: RepairRegion[],
  settings: SpectralRepairSettings,
): SpectralRepairResult {
  const clean = sanitizeSpectralRepair(settings);
  const n = channels[0]?.length ?? 0;
  const duration = sampleRate > 0 ? n / sampleRate : 0;
  const cleanRegions = sanitizeRegions(regions, duration || undefined);
  if (
    !cleanRegions.length ||
    clean.strength <= 0 ||
    n === 0 ||
    !channels.length ||
    sampleRate <= 0
  ) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      residual: channels.map(() => new Float32Array(n)),
      regionsApplied: 0,
      treatedFraction: 0,
    };
  }
  const strength = clean.strength / 100;
  const featherSec = (clean.feather / 100) * 0.15;
  const featherOct = (clean.feather / 100) * 0.6;

  // Frame grid matching dereverb/noise-reduction (start at -HOP so
  // the first samples get full window coverage).
  const starts: number[] = [];
  for (let s = -HOP; s < n; s += HOP) starts.push(s);
  if (!starts.length) starts.push(0);
  const frames = starts.length;
  const binHz = sampleRate / FFT_SIZE;

  // Mono magnitudes for every frame — the interpolation source.
  const mono = mixDown(channels);
  const mags = new Float32Array(frames * BINS);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  for (let f = 0; f < frames; f++) {
    const start = starts[f]!;
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < FFT_SIZE; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < n) re[i] = mono[idx]! * HANN[i]!;
    }
    fft(re, im);
    for (let b = 0; b < BINS; b++) mags[f * BINS + b] = Math.hypot(re[b]!, im[b]!);
  }
  const magAt = (f: number, b: number) =>
    mags[clamp(f, 0, frames - 1) * BINS + clamp(b, 0, BINS - 1)]!;

  // Per-region reference anchors, just outside the feather.
  const anchors = cleanRegions.map((r) => {
    const frameOf = (sec: number) => Math.round((sec * sampleRate) / HOP);
    const binOf = (hz: number) => Math.round(hz / binHz);
    return {
      region: r,
      frameBefore: frameOf(r.startSec - featherSec) - 2,
      frameAfter: frameOf(r.endSec + featherSec) + 2,
      binBelow: binOf(r.lowHz / Math.pow(2, featherOct)) - 2,
      binAbove: binOf(r.highHz * Math.pow(2, featherOct)) + 2,
    };
  });

  // Gain per frame×bin: 1 = untouched. Only ever attenuates.
  const gains = new Float32Array(frames * BINS).fill(1);
  let treated = 0;
  for (let f = 0; f < frames; f++) {
    const timeSec = (starts[f]! + FFT_SIZE / 2) / sampleRate;
    for (const a of anchors) {
      const r = a.region;
      if (timeSec < r.startSec - featherSec || timeSec > r.endSec + featherSec) continue;
      const lowBin = Math.max(0, Math.floor(r.lowHz / Math.pow(2, featherOct) / binHz));
      const highBin = Math.min(BINS - 1, Math.ceil((r.highHz * Math.pow(2, featherOct)) / binHz));
      for (let b = lowBin; b <= highBin; b++) {
        const w = regionWeight(r, timeSec, Math.max(binHz, b * binHz), clean.feather);
        if (w <= 0.001) continue;
        const mag = magAt(f, b);
        if (mag <= 1e-12) continue;
        // Time interpolation (log domain) between anchor frames.
        const tSpan = a.frameAfter - a.frameBefore;
        const tFrac = tSpan > 0 ? clamp((f - a.frameBefore) / tSpan, 0, 1) : 0.5;
        const logTime =
          Math.log(Math.max(magAt(a.frameBefore, b), 1e-12)) * (1 - tFrac) +
          Math.log(Math.max(magAt(a.frameAfter, b), 1e-12)) * tFrac;
        // Frequency interpolation between anchor bins.
        const bSpan = a.binAbove - a.binBelow;
        const bFrac = bSpan > 0 ? clamp((b - a.binBelow) / bSpan, 0, 1) : 0.5;
        const logFreq =
          Math.log(Math.max(magAt(f, a.binBelow), 1e-12)) * (1 - bFrac) +
          Math.log(Math.max(magAt(f, a.binAbove), 1e-12)) * bFrac;
        const reference = Math.exp(Math.min(logTime, logFreq));
        if (reference >= mag) continue; // never boost
        const targetGain = clamp(reference / mag, 0, 1);
        const gain = 1 - strength * w * (1 - targetGain);
        const idx = f * BINS + b;
        if (gain < gains[idx]!) gains[idx] = gain;
      }
    }
    for (let b = 0; b < BINS; b++) if (gains[f * BINS + b]! < 0.95) treated++;
  }

  // Apply gains per channel, original phase, overlap-add.
  const out = channels.map(() => new Float32Array(n));
  const envelope = new Float32Array(n);
  for (let f = 0; f < frames; f++) {
    const start = starts[f]!;
    for (let c = 0; c < channels.length; c++) {
      re.fill(0);
      im.fill(0);
      const ch = channels[c]!;
      for (let i = 0; i < FFT_SIZE; i++) {
        const idx = start + i;
        if (idx >= 0 && idx < n) re[i] = ch[idx]! * HANN[i]!;
      }
      fft(re, im);
      for (let b = 0; b < BINS; b++) {
        const g = gains[f * BINS + b]!;
        if (g === 1) continue;
        re[b]! *= g;
        im[b]! *= g;
        if (b > 0 && b < FFT_SIZE / 2) {
          re[FFT_SIZE - b]! *= g;
          im[FFT_SIZE - b]! *= g;
        }
      }
      fft(re, im, true);
      const outCh = out[c]!;
      for (let i = 0; i < FFT_SIZE; i++) {
        const idx = start + i;
        if (idx >= 0 && idx < n) outCh[idx]! += re[i]!;
      }
    }
    for (let i = 0; i < FFT_SIZE; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < n) envelope[idx]! += HANN[i]!;
    }
  }
  for (let c = 0; c < out.length; c++) {
    const outCh = out[c]!;
    for (let i = 0; i < n; i++) {
      const env = envelope[i]!;
      outCh[i] = env > 1e-6 ? outCh[i]! / env : 0;
    }
  }
  const residual = channels.map((ch, c) => {
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) r[i] = ch[i]! - out[c]![i]!;
    return r;
  });
  return {
    channels: applyLimiter(out, sampleRate),
    residual,
    regionsApplied: cleanRegions.length,
    treatedFraction: frames * BINS > 0 ? treated / (frames * BINS) : 0,
  };
}
