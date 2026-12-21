import { applyLimiter } from "@/lib/enhance";

/**
 * Compressor (Studio Sound page) — feed-forward, stereo-linked
 * peak detector with soft knee and attack/release smoothing of the
 * gain-reduction envelope, pure TypeScript, free and browser-local.
 * Makeup gain (manual or auto) is followed by Studio Sound's -1 dB
 * limiter. Honest limits: peak detection (not RMS/programme), no
 * lookahead, no sidechain/EQ in the detector — fast attacks can
 * dull transients and heavy settings pump; the panel says so and
 * shows measured gain reduction + LUFS so A/B isn't fooled by
 * "louder sounds better".
 */

export type CompressorSettings = {
  thresholdDb: number;
  ratio: number;
  attackMs: number;
  releaseMs: number;
  kneeDb: number;
  makeupDb: number;
  autoMakeup: boolean;
};

export const MIN_THRESHOLD_DB = -48;
export const MAX_THRESHOLD_DB = 0;
export const MIN_RATIO = 1;
export const MAX_RATIO = 20;
export const MIN_ATTACK_MS = 0.1;
export const MAX_ATTACK_MS = 200;
export const MIN_RELEASE_MS = 10;
export const MAX_RELEASE_MS = 1000;
export const MIN_KNEE_DB = 0;
export const MAX_KNEE_DB = 24;
export const MIN_MAKEUP_DB = 0;
export const MAX_MAKEUP_DB = 24;

export type CompressorPresetId = "gentle" | "podcast" | "punchy" | "limiter" | "glue";

export const COMPRESSOR_PRESETS: {
  id: CompressorPresetId;
  label: string;
  blurb: string;
  settings: CompressorSettings;
}[] = [
  {
    id: "gentle",
    label: "Gentle levelling",
    blurb: "Evens out a voice that drifts near and far, barely audible as an effect.",
    settings: {
      thresholdDb: -20,
      ratio: 2,
      attackMs: 30,
      releaseMs: 300,
      kneeDb: 12,
      makeupDb: 0,
      autoMakeup: true,
    },
  },
  {
    id: "podcast",
    label: "Podcast voice",
    blurb: "The spoken-word workhorse — loud laughs pulled in, quiet lines lifted by makeup.",
    settings: {
      thresholdDb: -18,
      ratio: 3.5,
      attackMs: 10,
      releaseMs: 180,
      kneeDb: 6,
      makeupDb: 0,
      autoMakeup: true,
    },
  },
  {
    id: "punchy",
    label: "Punchy",
    blurb: "Slower attack lets consonants and drum hits through, then clamps the body.",
    settings: {
      thresholdDb: -16,
      ratio: 6,
      attackMs: 25,
      releaseMs: 120,
      kneeDb: 3,
      makeupDb: 0,
      autoMakeup: true,
    },
  },
  {
    id: "limiter",
    label: "Limiter-ish",
    blurb: "Near-brickwall peak catching at 20:1. The -1 dB ceiling still has the final say.",
    settings: {
      thresholdDb: -6,
      ratio: 20,
      attackMs: 0.5,
      releaseMs: 80,
      kneeDb: 0,
      makeupDb: 3,
      autoMakeup: false,
    },
  },
  {
    id: "glue",
    label: "Glue",
    blurb: "Low threshold, low ratio, wide knee — the whole mix breathes together a little.",
    settings: {
      thresholdDb: -24,
      ratio: 1.8,
      attackMs: 30,
      releaseMs: 400,
      kneeDb: 18,
      makeupDb: 0,
      autoMakeup: true,
    },
  },
];

export const DEFAULT_COMPRESSOR: CompressorSettings = {
  ...COMPRESSOR_PRESETS.find((p) => p.id === "podcast")!.settings,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const roundTo = (v: number, step: number) => Math.round(v / step) * step;

export function sanitizeCompressor(
  settings: Partial<CompressorSettings> | null | undefined,
): CompressorSettings {
  const s = settings ?? {};
  const d = DEFAULT_COMPRESSOR;
  return {
    thresholdDb: clamp(
      roundTo(finiteOr(s.thresholdDb ?? d.thresholdDb, d.thresholdDb), 0.5),
      MIN_THRESHOLD_DB,
      MAX_THRESHOLD_DB,
    ),
    ratio: clamp(roundTo(finiteOr(s.ratio ?? d.ratio, d.ratio), 0.1), MIN_RATIO, MAX_RATIO),
    attackMs: clamp(
      roundTo(finiteOr(s.attackMs ?? d.attackMs, d.attackMs), 0.1),
      MIN_ATTACK_MS,
      MAX_ATTACK_MS,
    ),
    releaseMs: clamp(
      Math.round(finiteOr(s.releaseMs ?? d.releaseMs, d.releaseMs)),
      MIN_RELEASE_MS,
      MAX_RELEASE_MS,
    ),
    kneeDb: clamp(roundTo(finiteOr(s.kneeDb ?? d.kneeDb, d.kneeDb), 0.5), MIN_KNEE_DB, MAX_KNEE_DB),
    makeupDb: clamp(
      roundTo(finiteOr(s.makeupDb ?? d.makeupDb, d.makeupDb), 0.5),
      MIN_MAKEUP_DB,
      MAX_MAKEUP_DB,
    ),
    autoMakeup: s.autoMakeup === undefined ? d.autoMakeup : s.autoMakeup === true,
  };
}

export function compressorPresetId(settings: CompressorSettings): CompressorPresetId | "custom" {
  const s = sanitizeCompressor(settings);
  const match = COMPRESSOR_PRESETS.find((p) =>
    (Object.keys(p.settings) as (keyof CompressorSettings)[]).every((k) => p.settings[k] === s[k]),
  );
  return match?.id ?? "custom";
}

/**
 * Static curve: output level (dB) for an input level, soft knee.
 * Below threshold - knee/2 unity; above threshold + knee/2 the
 * excess is divided by ratio; inside the knee a quadratic blend.
 */
export function compressorOutputDb(levelDb: number, settings: CompressorSettings): number {
  const s = sanitizeCompressor(settings);
  if (!Number.isFinite(levelDb)) return levelDb;
  const over = levelDb - s.thresholdDb;
  if (s.ratio <= 1) return levelDb;
  if (s.kneeDb <= 0) return over <= 0 ? levelDb : s.thresholdDb + over / s.ratio;
  if (2 * over < -s.kneeDb) return levelDb;
  if (2 * Math.abs(over) <= s.kneeDb) {
    const t = over + s.kneeDb / 2;
    return levelDb + ((1 / s.ratio - 1) * (t * t)) / (2 * s.kneeDb);
  }
  return s.thresholdDb + over / s.ratio;
}

/** Static gain reduction (dB, >= 0) for an input level. */
export function staticGainReductionDb(levelDb: number, settings: CompressorSettings): number {
  if (!Number.isFinite(levelDb)) return 0;
  return Math.max(0, levelDb - compressorOutputDb(levelDb, settings));
}

/**
 * Auto makeup: half the reduction a full-scale (0 dBFS) peak would
 * receive, capped at +12 dB — restores perceived level without
 * slamming everything into the limiter. Stated in the UI.
 */
export function autoMakeupDb(settings: CompressorSettings): number {
  const s = sanitizeCompressor(settings);
  return clamp(Math.round(staticGainReductionDb(0, s) * 0.5 * 2) / 2, 0, 12);
}

export function appliedMakeupDb(settings: CompressorSettings): number {
  const s = sanitizeCompressor(settings);
  return s.autoMakeup ? autoMakeupDb(s) : s.makeupDb;
}

export function isCompressorIdentity(settings: CompressorSettings): boolean {
  const s = sanitizeCompressor(settings);
  return s.ratio <= 1 && appliedMakeupDb(s) === 0;
}

const coeff = (ms: number, sampleRate: number) =>
  Math.exp(-1 / Math.max(1, (ms / 1000) * sampleRate));

/**
 * Gain-reduction envelope (dB, >= 0) per sample. Detector is the
 * stereo-linked peak (max |sample| across channels), so both
 * channels always get the same gain and the image never wobbles.
 * Attack smoothing applies while reduction deepens, release while
 * it recovers.
 */
export function gainReductionEnvelope(
  channels: Float32Array[],
  sampleRate: number,
  settings: CompressorSettings,
): Float32Array {
  const s = sanitizeCompressor(settings);
  const n = channels[0]?.length ?? 0;
  const gr = new Float32Array(n);
  if (!n || !(sampleRate > 0)) return gr;
  const attack = coeff(s.attackMs, sampleRate);
  const release = coeff(s.releaseMs, sampleRate);
  let current = 0;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (const ch of channels) {
      const v = Math.abs(ch[i] ?? 0);
      if (v > peak) peak = v;
    }
    const levelDb = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
    const target = staticGainReductionDb(levelDb, s);
    const c = target > current ? attack : release;
    current = c * current + (1 - c) * target;
    gr[i] = current;
  }
  return gr;
}

export type CompressorAnalysis = {
  maxGrDb: number;
  /** Mean reduction across the whole clip. */
  avgGrDb: number;
  /** Mean reduction over samples reducing by more than 0.1 dB. */
  activeAvgGrDb: number;
  /** Share of the clip reducing by more than 0.1 dB, 0-1. */
  activeFraction: number;
  makeupDb: number;
  /** Max GR per bucket for the mini graph (<= 240 buckets). */
  grBuckets: number[];
};

export function analyzeCompressor(
  channels: Float32Array[],
  sampleRate: number,
  settings: CompressorSettings,
): CompressorAnalysis {
  const s = sanitizeCompressor(settings);
  const gr = gainReductionEnvelope(channels, sampleRate, s);
  let max = 0;
  let sum = 0;
  let activeSum = 0;
  let active = 0;
  for (let i = 0; i < gr.length; i++) {
    const v = gr[i]!;
    if (v > max) max = v;
    sum += v;
    if (v > 0.1) {
      activeSum += v;
      active++;
    }
  }
  const buckets: number[] = [];
  const bucketCount = Math.min(240, gr.length);
  if (bucketCount > 0) {
    const per = gr.length / bucketCount;
    for (let b = 0; b < bucketCount; b++) {
      let m = 0;
      const start = Math.floor(b * per);
      const end = Math.max(start + 1, Math.floor((b + 1) * per));
      for (let i = start; i < end && i < gr.length; i++) if (gr[i]! > m) m = gr[i]!;
      buckets.push(m);
    }
  }
  return {
    maxGrDb: max,
    avgGrDb: gr.length ? sum / gr.length : 0,
    activeAvgGrDb: active ? activeSum / active : 0,
    activeFraction: gr.length ? active / gr.length : 0,
    makeupDb: appliedMakeupDb(s),
    grBuckets: buckets,
  };
}

/**
 * Render: linked gain from the GR envelope, makeup, then the -1 dB
 * limiter. Ratio 1:1 with no makeup is an exact identity copy.
 */
export function renderCompressor(
  channels: Float32Array[],
  sampleRate: number,
  settings: CompressorSettings,
): Float32Array[] {
  const s = sanitizeCompressor(settings);
  const n = channels[0]?.length ?? 0;
  if (isCompressorIdentity(s)) return channels.map((ch) => new Float32Array(ch));
  const gr = gainReductionEnvelope(channels, sampleRate, s);
  const makeupLin = Math.pow(10, appliedMakeupDb(s) / 20);
  const out = channels.map((ch) => {
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      o[i] = (ch[i] ?? 0) * Math.pow(10, -gr[i]! / 20) * makeupLin;
    }
    return o;
  });
  return applyLimiter(out, sampleRate);
}

export function compressorLabel(settings: CompressorSettings): string {
  const s = sanitizeCompressor(settings);
  if (isCompressorIdentity(s)) return "Compressed · unchanged";
  const id = compressorPresetId(s);
  if (id !== "custom") {
    return `Compressed · ${COMPRESSOR_PRESETS.find((p) => p.id === id)!.label}`;
  }
  return "Compressed · custom";
}

export function compressorSummary(settings: CompressorSettings): string {
  const s = sanitizeCompressor(settings);
  const makeup = appliedMakeupDb(s);
  return `Compressor: threshold ${s.thresholdDb} dB, ratio ${s.ratio}:1, attack ${s.attackMs} ms, release ${s.releaseMs} ms, knee ${s.kneeDb} dB, makeup ${s.autoMakeup ? `auto (+${makeup} dB)` : `+${makeup} dB`}, -1 dB ceiling. Peak detector, stereo-linked; judge A/B at matched loudness, not just louder.`;
}

export function compressorFileName(
  sourceName: string,
  settings: CompressorSettings,
  ext: string,
): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clip";
  const id = compressorPresetId(settings);
  const tag = id === "custom" ? "compressed-custom" : `compressed-${id}`;
  return `${base}-${tag}.${ext}`;
}
