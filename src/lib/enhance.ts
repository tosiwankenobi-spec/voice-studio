/**
 * Studio Sound — browser-local audio enhancement, free, no credits.
 *
 * Pure DSP on Float32Array channels so every stage is deterministic and
 * unit-testable on synthetic buffers. The chain is honest, classic DSP —
 * no AI model, nothing leaves the device:
 *
 *   high-pass (rumble cut) → downward-expander noise gate (threshold set
 *   from the measured noise floor) → presence EQ → de-ess lite (dynamic
 *   gain reduction when high-frequency energy dominates) → feedforward
 *   compressor → loudness normalize → lookahead limiter (-1 dB ceiling).
 *
 * Loudness is integrated LUFS per ITU-R BS.1770 (K-weighting, 400 ms
 * blocks, absolute and relative gating), the same measure Apple Podcasts
 * and Spotify use, via `integratedLoudness` in cleanup.ts. Normalization
 * re-measures after the limiter so the result lands on the target instead
 * of drifting when pauses or limiting skew a plain average. Peaks are
 * sample peaks (not true peak), and the limiter ceiling is a hard
 * guarantee: no output sample exceeds it.
 */

import { integratedLoudness } from "./cleanup";

export type EnhancePresetId = "podcast" | "voiceover" | "cleanup" | "gentle";

export type EnhanceSettings = {
  preset: EnhancePresetId | "custom";
  /** 0..1 — expander strength (threshold offset + max attenuation). */
  noiseReduction: number;
  /** 0..1 — presence EQ amount. */
  clarity: number;
  /** Target integrated loudness, LUFS (BS.1770). */
  loudnessTarget: number;
  /** Compressor ratio (1 = off). */
  compression: number;
  bypass: {
    highPass: boolean;
    gate: boolean;
    eq: boolean;
    deEss: boolean;
    compressor: boolean;
    normalize: boolean;
    limiter: boolean;
  };
};

export const LIMITER_CEILING_DB = -1;

export const ENHANCE_PRESETS: Record<
  EnhancePresetId,
  { label: string; blurb: string; settings: Omit<EnhanceSettings, "preset" | "bypass"> }
> = {
  podcast: {
    label: "Podcast",
    blurb: "Balanced cleanup and level for spoken-word shows (-16 LUFS).",
    settings: { noiseReduction: 0.6, clarity: 0.5, loudnessTarget: -16, compression: 3 },
  },
  voiceover: {
    label: "Voiceover",
    blurb: "Brighter presence and streaming loudness (-14 LUFS) for ads and narration.",
    settings: { noiseReduction: 0.4, clarity: 0.75, loudnessTarget: -14, compression: 3.5 },
  },
  cleanup: {
    label: "Cleanup (strong)",
    blurb: "Aggressive noise gating for rough rooms and laptop mics (-16 LUFS).",
    settings: { noiseReduction: 1, clarity: 0.4, loudnessTarget: -16, compression: 4 },
  },
  gentle: {
    label: "Gentle",
    blurb: "Light touch — a little polish, dynamics mostly untouched (-16 LUFS).",
    settings: { noiseReduction: 0.25, clarity: 0.25, loudnessTarget: -16, compression: 2 },
  },
};

export function presetSettings(id: EnhancePresetId): EnhanceSettings {
  return {
    preset: id,
    ...ENHANCE_PRESETS[id].settings,
    bypass: {
      highPass: false,
      gate: false,
      eq: false,
      deEss: false,
      compressor: false,
      normalize: false,
      limiter: false,
    },
  };
}

export const MAX_ENHANCE_SECONDS = 15 * 60;
export const MAX_ENHANCE_BYTES = 50 * 1024 * 1024;

/** Plain-language block reason, or null when the source can be enhanced. */
export function enhanceBlock(opts: {
  seconds: number;
  bytes: number;
  type: string;
}): string | null {
  if (opts.type && !/^(audio|video)\//.test(opts.type))
    return "That file isn't audio or video — choose a recording to enhance.";
  if (opts.bytes > MAX_ENHANCE_BYTES)
    return "That file is over 50 MB — trim it down before enhancing.";
  if (opts.seconds > MAX_ENHANCE_SECONDS)
    return "That recording is over 15 minutes — enhance it in sections.";
  if (!(opts.seconds > 0)) return "Couldn't read that recording's length — try another file.";
  return null;
}

export type AudioStats = {
  seconds: number;
  peakDb: number;
  rmsDb: number;
  /** Integrated loudness, LUFS (ITU-R BS.1770: K-weighted, gated). */
  loudnessLufs: number;
  /** 10th-percentile frame level — an estimate of the background noise. */
  noiseFloorDb: number;
};

const db = (linear: number) => (linear > 0 ? 20 * Math.log10(linear) : -Infinity);
const lin = (dbValue: number) => Math.pow(10, dbValue / 20);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function mixDown(channels: Float32Array[]): Float32Array {
  const n = channels[0]?.length ?? 0;
  const out = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) out[i]! += ch[i]! / channels.length;
  return out;
}

/** Frame RMS levels (dB) of the mono mix, 50 ms frames. */
export function frameLevelsDb(channels: Float32Array[], sampleRate: number): number[] {
  const mono = mixDown(channels);
  const frame = Math.max(1, Math.round(sampleRate * 0.05));
  const levels: number[] = [];
  for (let start = 0; start < mono.length; start += frame) {
    const end = Math.min(mono.length, start + frame);
    let sum = 0;
    for (let i = start; i < end; i++) sum += mono[i]! * mono[i]!;
    levels.push(db(Math.sqrt(sum / Math.max(1, end - start))));
  }
  return levels.length ? levels : [-Infinity];
}

export function analyzeAudio(
  channels: Float32Array[],
  sampleRate: number,
  /** Integrated loudness already measured for exactly these channels, to skip a re-measure. */
  knownLufs?: number,
): AudioStats {
  const n = channels[0]?.length ?? 0;
  let peak = 0;
  let sumSq = 0;
  let count = 0;
  for (const ch of channels)
    for (let i = 0; i < n; i++) {
      const v = Math.abs(ch[i]!);
      if (v > peak) peak = v;
      sumSq += ch[i]! * ch[i]!;
      count++;
    }
  const rms = count ? Math.sqrt(sumSq / count) : 0;
  const levels = frameLevelsDb(channels, sampleRate)
    .filter((l) => Number.isFinite(l))
    .sort((a, b) => a - b);
  const noiseFloorDb = levels.length
    ? levels[Math.min(levels.length - 1, Math.floor(levels.length * 0.1))]!
    : -Infinity;
  return {
    seconds: sampleRate > 0 ? n / sampleRate : 0,
    peakDb: db(peak),
    rmsDb: db(rms),
    loudnessLufs: rms > 0 ? (knownLufs ?? integratedLoudness(channels, sampleRate)) : -Infinity,
    noiseFloorDb,
  };
}

/* ---------------- biquads (RBJ cookbook) ---------------- */

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

function highPass(freq: number, sampleRate: number, q = Math.SQRT1_2): Biquad {
  const w = (2 * Math.PI * freq) / sampleRate;
  const alpha = Math.sin(w) / (2 * q);
  const cos = Math.cos(w);
  const a0 = 1 + alpha;
  return {
    b0: ((1 + cos) / 2 / a0) * 1,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function peaking(freq: number, sampleRate: number, gainDb: number, q = 0.9): Biquad {
  const a = lin(gainDb / 2);
  const w = (2 * Math.PI * freq) / sampleRate;
  const alpha = Math.sin(w) / (2 * q);
  const cos = Math.cos(w);
  const a0 = 1 + alpha / a;
  return {
    b0: (1 + alpha * a) / a0,
    b1: (-2 * cos) / a0,
    b2: (1 - alpha * a) / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha / a) / a0,
  };
}

function highShelf(freq: number, sampleRate: number, gainDb: number): Biquad {
  const a = lin(gainDb / 2);
  const w = (2 * Math.PI * freq) / sampleRate;
  const cos = Math.cos(w);
  const alpha = (Math.sin(w) / 2) * Math.sqrt(2);
  const sq = 2 * Math.sqrt(a) * alpha;
  const a0 = a + 1 - (a - 1) * cos + sq;
  return {
    b0: (a * (a + 1 + (a - 1) * cos + sq)) / a0,
    b1: (-2 * a * (a - 1 + (a + 1) * cos)) / a0,
    b2: (a * (a + 1 + (a - 1) * cos - sq)) / a0,
    a1: (2 * (a - 1 - (a + 1) * cos)) / a0,
    a2: (a + 1 - (a - 1) * cos - sq) / a0,
  };
}

function applyBiquad(channels: Float32Array[], f: Biquad): Float32Array[] {
  return channels.map((ch) => {
    const out = new Float32Array(ch.length);
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i]!;
      const y = f.b0 * x + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
      out[i] = y;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
    }
    return out;
  });
}

/* ---------------- dynamics (linked gain across channels) ---------------- */

function applyGainEnvelope(channels: Float32Array[], gain: Float32Array): Float32Array[] {
  return channels.map((ch) => {
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) out[i] = ch[i]! * gain[i]!;
    return out;
  });
}

/** One-pole smoothed envelope follower over |mono|. */
function envelope(mono: Float32Array, sampleRate: number, attackMs: number, releaseMs: number) {
  const out = new Float32Array(mono.length);
  const aA = Math.exp(-1 / ((attackMs / 1000) * sampleRate));
  const aR = Math.exp(-1 / ((releaseMs / 1000) * sampleRate));
  let env = 0;
  for (let i = 0; i < mono.length; i++) {
    const v = Math.abs(mono[i]!);
    const coeff = v > env ? aA : aR;
    env = coeff * env + (1 - coeff) * v;
    out[i] = env;
  }
  return out;
}

/**
 * Downward expander: frames below (noise floor + offset) are attenuated
 * progressively, up to maxAttenuationDb at/below the floor. Speech well
 * above the threshold passes untouched.
 */
export function gateGain(
  channels: Float32Array[],
  sampleRate: number,
  strength: number,
  noiseFloorDb: number,
): Float32Array {
  const mono = mixDown(channels);
  const env = envelope(mono, sampleRate, 2, 120);
  const floor = Number.isFinite(noiseFloorDb) ? noiseFloorDb : -60;
  // Speech level from the loud frames; when the recording has little
  // dynamic range (continuous tone/music), the gate backs right off
  // instead of attenuating the content itself.
  const levels = frameLevelsDb(channels, sampleRate)
    .filter((l) => Number.isFinite(l))
    .sort((a, b) => a - b);
  const speechDb = levels.length
    ? levels[Math.min(levels.length - 1, Math.floor(levels.length * 0.9))]!
    : floor;
  const range = Math.max(0, speechDb - floor);
  const thresholdDb = floor + Math.min(6 + strength * 14, range * 0.5);
  const maxAttDb = (6 + strength * 30) * clamp(range / 20, 0.1, 1);
  const gain = new Float32Array(mono.length);
  // Smooth the gain itself to avoid zipper noise / pumping clicks.
  const smooth = Math.exp(-1 / (0.01 * sampleRate));
  let g = 1;
  for (let i = 0; i < mono.length; i++) {
    const levelDb = db(env[i]!);
    let target = 1;
    if (levelDb < thresholdDb) {
      const below = clamp((thresholdDb - levelDb) / Math.max(6, thresholdDb - floor), 0, 1);
      target = lin(-maxAttDb * below * below);
    }
    g = smooth * g + (1 - smooth) * target;
    gain[i] = g;
  }
  return gain;
}

/** De-ess lite: pull gain down briefly when HF energy dominates the signal. */
export function deEssGain(channels: Float32Array[], sampleRate: number): Float32Array {
  const mono = mixDown(channels);
  const hf = applyBiquad([mono], highPass(6000, sampleRate))[0]!;
  const hfEnv = envelope(hf, sampleRate, 1, 40);
  const bbEnv = envelope(mono, sampleRate, 1, 40);
  const gain = new Float32Array(mono.length);
  const smooth = Math.exp(-1 / (0.005 * sampleRate));
  let g = 1;
  for (let i = 0; i < mono.length; i++) {
    const ratio = hfEnv[i]! / Math.max(1e-6, bbEnv[i]!);
    // Sibilance: most energy above 6 kHz and loud enough to matter.
    let target = 1;
    if (ratio > 0.55 && db(bbEnv[i]!) > -35) target = lin(-clamp((ratio - 0.55) * 14, 0, 6));
    g = smooth * g + (1 - smooth) * target;
    gain[i] = g;
  }
  return gain;
}

/** Feedforward compressor gain (no makeup — normalize handles level). */
export function compressorGain(
  channels: Float32Array[],
  sampleRate: number,
  ratio: number,
  thresholdDb = -18,
): Float32Array {
  const mono = mixDown(channels);
  const env = envelope(mono, sampleRate, 5, 150);
  const gain = new Float32Array(mono.length);
  const smooth = Math.exp(-1 / (0.01 * sampleRate));
  let g = 1;
  const r = Math.max(1, ratio);
  for (let i = 0; i < mono.length; i++) {
    const over = db(env[i]!) - thresholdDb;
    const target = over > 0 ? lin(-over * (1 - 1 / r)) : 1;
    g = smooth * g + (1 - smooth) * target;
    gain[i] = g;
  }
  return gain;
}

/**
 * Lookahead limiter: gain envelope from upcoming peaks so no sample can
 * exceed the ceiling; a final clamp makes the ceiling a hard guarantee.
 */
export function applyLimiter(
  channels: Float32Array[],
  sampleRate: number,
  ceilingDb = LIMITER_CEILING_DB,
): Float32Array[] {
  const ceiling = lin(ceilingDb);
  const n = channels[0]?.length ?? 0;
  const peak = new Float32Array(n);
  for (const ch of channels)
    for (let i = 0; i < n; i++) peak[i] = Math.max(peak[i]!, Math.abs(ch[i]!));
  const lookahead = Math.max(1, Math.round(sampleRate * 0.005));
  // Required gain per sample, then a sliding-window minimum over the
  // lookahead so reduction starts before the peak arrives (deque, O(n)).
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) need[i] = peak[i]! > ceiling ? ceiling / peak[i]! : 1;
  const windowMin = new Float32Array(n).fill(1);
  const deque: number[] = [];
  for (let i = n - 1; i >= 0; i--) {
    while (deque.length && need[deque[deque.length - 1]!]! >= need[i]!) deque.pop();
    deque.push(i);
    while (deque.length && deque[0]! > i + lookahead) deque.shift();
    windowMin[i] = need[deque[0]!]!;
  }
  // Attack smoothing backward (gain ramps down across the lookahead),
  // then release smoothing forward. Both keep gain at/below the required
  // value at every peak, so the ceiling still holds.
  const gain = new Float32Array(windowMin);
  const attackStep = 1 / lookahead;
  for (let i = n - 2; i >= 0; i--) gain[i] = Math.min(gain[i]!, gain[i + 1]! + attackStep);
  const releaseStep = 1 - Math.exp(-1 / (0.05 * sampleRate));
  let g = gain[0] ?? 1;
  for (let i = 0; i < n; i++) {
    g = Math.min(gain[i]!, g + (1 - g) * releaseStep);
    gain[i] = g;
  }
  return channels.map((ch) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = clamp(ch[i]! * gain[i]!, -ceiling, ceiling);
    return out;
  });
}

/* ---------------- the chain ---------------- */

export type EnhanceResult = {
  channels: Float32Array[];
  before: AudioStats;
  after: AudioStats;
  appliedGainDb: number;
};

export function enhanceChannels(
  input: Float32Array[],
  sampleRate: number,
  settings: EnhanceSettings,
): EnhanceResult {
  const before = analyzeAudio(input, sampleRate);
  let channels: Float32Array[] = input.map((ch) => new Float32Array(ch));
  const b = settings.bypass;

  if (!b.highPass) channels = applyBiquad(channels, highPass(80, sampleRate));
  if (!b.gate && settings.noiseReduction > 0)
    channels = applyGainEnvelope(
      channels,
      gateGain(channels, sampleRate, clamp(settings.noiseReduction, 0, 1), before.noiseFloorDb),
    );
  if (!b.eq && settings.clarity > 0) {
    const c = clamp(settings.clarity, 0, 1);
    channels = applyBiquad(channels, peaking(4000, sampleRate, c * 4));
    channels = applyBiquad(channels, highShelf(8000, sampleRate, c * 2.5));
  }
  if (!b.deEss) channels = applyGainEnvelope(channels, deEssGain(channels, sampleRate));
  if (!b.compressor && settings.compression > 1)
    channels = applyGainEnvelope(
      channels,
      compressorGain(channels, sampleRate, settings.compression),
    );

  let appliedGainDb = 0;
  if (!b.normalize) {
    const normalized = normalizeToLufs(channels, sampleRate, settings.loudnessTarget, !b.limiter);
    if (normalized) {
      return {
        channels: normalized.channels,
        before,
        after: analyzeAudio(normalized.channels, sampleRate, normalized.lufs),
        appliedGainDb: normalized.appliedGainDb,
      };
    }
  }
  if (!b.limiter) channels = applyLimiter(channels, sampleRate);

  return { channels, before, after: analyzeAudio(channels, sampleRate), appliedGainDb };
}

/**
 * Gain toward a target integrated loudness (BS.1770 LUFS), optionally
 * followed by the -1 dB limiter. Limiting lowers loudness after the gain,
 * so the result is re-measured and topped up (within ±24 dB) until it is
 * within 0.1 LU. A recording below the meter's -70 LUFS gate that still
 * has signal gets the capped boost; true digital silence returns null.
 * Shared by Studio Sound and the export loudness presets (loudness.ts).
 */
export function normalizeToLufs(
  input: Float32Array[],
  sampleRate: number,
  target: number,
  limit: boolean,
): { channels: Float32Array[]; appliedGainDb: number; lufs: number | undefined } | null {
  const measured = integratedLoudness(input, sampleRate);
  const audible = Number.isFinite(measured) || input.some((ch) => ch.some((v) => v !== 0));
  if (!audible) return null;
  let appliedGainDb = Number.isFinite(measured) ? clamp(target - measured, -24, 24) : 24;
  const render = (gainDb: number) => {
    const g = lin(gainDb);
    const scaled = input.map((ch) => {
      const out = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) out[i] = ch[i]! * g;
      return out;
    });
    return limit ? applyLimiter(scaled, sampleRate) : scaled;
  };
  let channels = render(appliedGainDb);
  let lufs: number | undefined = limit ? integratedLoudness(channels, sampleRate) : undefined;
  for (let pass = 0; pass < 3 && lufs !== undefined; pass++) {
    const miss = target - lufs;
    if (!Number.isFinite(lufs) || Math.abs(miss) < 0.1) break;
    const next = clamp(appliedGainDb + miss, -24, 24);
    if (Math.abs(next - appliedGainDb) < 0.01) break;
    appliedGainDb = next;
    channels = render(appliedGainDb);
    lufs = integratedLoudness(channels, sampleRate);
  }
  return { channels, appliedGainDb, lufs };
}

/** Min/max peak pairs for waveform drawing. */
export function waveformPeaks(channels: Float32Array[], buckets: number): number[] {
  const mono = mixDown(channels);
  const out: number[] = [];
  const per = Math.max(1, Math.floor(mono.length / Math.max(1, buckets)));
  for (let bIdx = 0; bIdx < buckets; bIdx++) {
    let peak = 0;
    const start = bIdx * per;
    for (let i = start; i < Math.min(mono.length, start + per); i++)
      peak = Math.max(peak, Math.abs(mono[i]!));
    out.push(peak);
  }
  return out;
}

export const enhancedLabel = (presetLabel: string) => `Enhanced · ${presetLabel}`;

export function enhancedFileName(sourceName: string, presetLabel: string, ext: string): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[^\w\- ]+/g, "")
      .trim()
      .slice(0, 60) || "recording";
  return `${base} - enhanced ${presetLabel.toLowerCase()}.${ext}`;
}

export const formatDb = (v: number) =>
  Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(1)} dB` : "—";
