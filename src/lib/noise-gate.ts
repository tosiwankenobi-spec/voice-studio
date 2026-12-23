import { analyzeAudio, applyLimiter, frameLevelsDb } from "@/lib/enhance";

/**
 * Noise gate / downward expander (Studio Sound page) — a dedicated
 * gate with full control, unlike the fixed gate inside the Studio
 * Sound enhance chain. A stereo-linked peak detector watches the
 * level; above threshold the audio passes untouched, below it the
 * gain drops by up to the range. Gate mode is all-or-nothing (open
 * or reduced by the full range); expander mode reduces gradually —
 * ratio 2:1 means every 1 dB the level falls under threshold, the
 * output falls 2 dB, until the range caps it.
 *
 * Hysteresis (the gate closes a few dB lower than it opens) plus a
 * hold time stop chatter on levels hovering at threshold; lookahead
 * shifts the gain envelope earlier so the gate is already open when
 * a word starts instead of clipping its first consonant.
 *
 * Honest limits: a gate only quiets the gaps — noise underneath
 * speech passes with the speech (spectral Noise reduction is the
 * tool for that). Threshold too high chops quiet word tails and
 * breaths; the residual preview ("what's removed") makes that
 * audible before you save. Pure TypeScript, free, browser-local.
 */

export type NoiseGateMode = "gate" | "expander";

export type NoiseGateSettings = {
  mode: NoiseGateMode;
  /** Level (dBFS) the gate opens at. */
  thresholdDb: number;
  /** Maximum gain reduction below threshold, dB. 0 = identity. */
  rangeDb: number;
  /** Expander ratio (gate mode ignores it). 1 = identity. */
  ratio: number;
  /** Opening speed, ms. */
  attackMs: number;
  /** How long the gate stays open after the level drops, ms. */
  holdMs: number;
  /** Closing speed, ms. */
  releaseMs: number;
  /** Close threshold sits this many dB under the open threshold. */
  hysteresisDb: number;
  /** Gain envelope shifted this early, ms. 0 = off. */
  lookaheadMs: number;
};

export const MIN_GATE_THRESHOLD_DB = -80;
export const MAX_GATE_THRESHOLD_DB = -6;
export const MAX_GATE_RANGE_DB = 60;
export const MAX_GATE_RATIO = 10;
export const MAX_GATE_LOOKAHEAD_MS = 20;

export type NoiseGatePresetId =
  "podcast-gate" | "gentle-expander" | "strong-silence" | "room-cleanup";

export const NOISE_GATE_PRESETS: {
  id: NoiseGatePresetId;
  label: string;
  blurb: string;
  settings: NoiseGateSettings;
}[] = [
  {
    id: "podcast-gate",
    label: "Podcast gate",
    blurb: "Firm gate for spoken word: gaps drop 18 dB, hold keeps word tails intact.",
    settings: {
      mode: "gate",
      thresholdDb: -42,
      rangeDb: 18,
      ratio: 2,
      attackMs: 2,
      holdMs: 120,
      releaseMs: 180,
      hysteresisDb: 4,
      lookaheadMs: 5,
    },
  },
  {
    id: "gentle-expander",
    label: "Gentle expander",
    blurb: "Gradual 2:1 expansion — gaps sink quietly instead of switching off.",
    settings: {
      mode: "expander",
      thresholdDb: -40,
      rangeDb: 12,
      ratio: 2,
      attackMs: 5,
      holdMs: 80,
      releaseMs: 250,
      hysteresisDb: 3,
      lookaheadMs: 5,
    },
  },
  {
    id: "strong-silence",
    label: "Strong silence",
    blurb: "Hard gate to near-silence between phrases. Watch quiet tails and breaths.",
    settings: {
      mode: "gate",
      thresholdDb: -38,
      rangeDb: 60,
      ratio: 2,
      attackMs: 1,
      holdMs: 60,
      releaseMs: 120,
      hysteresisDb: 6,
      lookaheadMs: 10,
    },
  },
  {
    id: "room-cleanup",
    label: "Room cleanup",
    blurb: "Deeper 3:1 expansion for a noisy room; speech still passes untouched.",
    settings: {
      mode: "expander",
      thresholdDb: -45,
      rangeDb: 24,
      ratio: 3,
      attackMs: 3,
      holdMs: 150,
      releaseMs: 300,
      hysteresisDb: 5,
      lookaheadMs: 5,
    },
  },
];

export const DEFAULT_NOISE_GATE: NoiseGateSettings = { ...NOISE_GATE_PRESETS[0]!.settings };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const roundTo = (v: number, step: number) => Math.round(v / step) * step;

export function sanitizeNoiseGate(
  settings: Partial<NoiseGateSettings> | null | undefined,
): NoiseGateSettings {
  const s = settings ?? {};
  const d = DEFAULT_NOISE_GATE;
  const num = (v: number | undefined, fallback: number, lo: number, hi: number, step: number) =>
    clamp(roundTo(finiteOr(v ?? fallback, fallback), step), lo, hi);
  return {
    mode: s.mode === "expander" ? "expander" : s.mode === "gate" ? "gate" : d.mode,
    thresholdDb: num(
      s.thresholdDb,
      d.thresholdDb,
      MIN_GATE_THRESHOLD_DB,
      MAX_GATE_THRESHOLD_DB,
      0.5,
    ),
    rangeDb: num(s.rangeDb, d.rangeDb, 0, MAX_GATE_RANGE_DB, 0.5),
    ratio: num(s.ratio, d.ratio, 1, MAX_GATE_RATIO, 0.1),
    attackMs: num(s.attackMs, d.attackMs, 0.1, 100, 0.1),
    holdMs: num(s.holdMs, d.holdMs, 0, 1000, 5),
    releaseMs: num(s.releaseMs, d.releaseMs, 10, 2000, 5),
    hysteresisDb: num(s.hysteresisDb, d.hysteresisDb, 0, 12, 0.5),
    lookaheadMs: num(s.lookaheadMs, d.lookaheadMs, 0, MAX_GATE_LOOKAHEAD_MS, 0.5),
  };
}

export function noiseGatePresetId(settings: NoiseGateSettings): NoiseGatePresetId | "custom" {
  const s = sanitizeNoiseGate(settings);
  const match = NOISE_GATE_PRESETS.find((p) => JSON.stringify(p.settings) === JSON.stringify(s));
  return match?.id ?? "custom";
}

/** True when nothing can be reduced: render is an exact copy. */
export function isNoiseGateIdentity(settings: NoiseGateSettings): boolean {
  const s = sanitizeNoiseGate(settings);
  return s.rangeDb === 0 || (s.mode === "expander" && s.ratio <= 1);
}

/**
 * Suggested threshold from the measured noise floor: a few dB above
 * the floor, but never so high it eats into speech — capped at 40%
 * of the way from floor to the loud-frame level. Null when the clip
 * is silent (no floor to measure).
 */
export function suggestGateThresholdDb(
  channels: Float32Array[],
  sampleRate: number,
): number | null {
  if (!channels[0]?.length || !(sampleRate > 0)) return null;
  const levels = frameLevelsDb(channels, sampleRate)
    .filter((l) => Number.isFinite(l))
    .sort((a, b) => a - b);
  if (!levels.length) return null;
  const floor = levels[Math.min(levels.length - 1, Math.floor(levels.length * 0.1))]!;
  const speech = levels[Math.min(levels.length - 1, Math.floor(levels.length * 0.9))]!;
  const gap = Math.max(0, speech - floor);
  const suggested = floor + clamp(Math.min(8, gap * 0.4), 3, 8);
  return clamp(roundTo(suggested, 0.5), MIN_GATE_THRESHOLD_DB, MAX_GATE_THRESHOLD_DB);
}

/**
 * Gain envelope in dB (0 = open, negative = reduced), one value per
 * sample. Stereo-linked peak detector (fast attack, ~10 ms release)
 * feeds an open/closed state machine: opens at threshold, closes
 * hysteresisDb lower after the hold time. Gain itself is smoothed
 * with the attack (opening) / release (closing) times, then the
 * whole envelope shifts earlier by the lookahead.
 */
export function noiseGateGainDb(
  channels: Float32Array[],
  sampleRate: number,
  settings: NoiseGateSettings,
): Float32Array {
  const s = sanitizeNoiseGate(settings);
  const n = channels[0]?.length ?? 0;
  const gain = new Float32Array(n);
  if (!n || !(sampleRate > 0) || isNoiseGateIdentity(s)) return gain;

  const detAttack = Math.exp(-1 / (0.0005 * sampleRate));
  const detRelease = Math.exp(-1 / (0.01 * sampleRate));
  const attack = Math.exp(-1 / ((s.attackMs / 1000) * sampleRate));
  const release = Math.exp(-1 / ((s.releaseMs / 1000) * sampleRate));
  const holdSamples = Math.round((s.holdMs / 1000) * sampleRate);
  const closeDb = s.thresholdDb - s.hysteresisDb;

  // Start the detector at the first few ms' level so a clip that
  // begins quiet doesn't slam from a false -inf reading.
  let env = 0;
  const prime = Math.min(n, Math.round(0.005 * sampleRate));
  for (const ch of channels) for (let i = 0; i < prime; i++) env = Math.max(env, Math.abs(ch[i]!));
  let open = false;
  let holdLeft = 0;
  let g = 0;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (const ch of channels) peak = Math.max(peak, Math.abs(ch[i]!));
    env =
      peak > env
        ? detAttack * env + (1 - detAttack) * peak
        : detRelease * env + (1 - detRelease) * peak;
    const levelDb = 20 * Math.log10(Math.max(1e-9, env));

    if (levelDb >= s.thresholdDb) {
      open = true;
      holdLeft = holdSamples;
    } else if (levelDb < closeDb) {
      if (holdLeft > 0) holdLeft--;
      else open = false;
    } else if (open) {
      // Inside the hysteresis band: stay as we are, refresh hold so a
      // brief dip to the band edge doesn't start the close timer.
      holdLeft = Math.max(holdLeft, Math.floor(holdSamples / 2));
    }

    let target: number;
    if (s.mode === "gate") {
      target = open ? 0 : -s.rangeDb;
    } else {
      const effectiveDb = open ? closeDb : s.thresholdDb;
      const under = Math.max(0, effectiveDb - levelDb);
      target = -Math.min(s.rangeDb, (s.ratio - 1) * under);
      // While held open, don't let expansion bite into the tail.
      if (open && holdLeft > 0 && levelDb < closeDb) target = Math.max(target, g);
    }

    if (i === 0) g = target;
    else {
      const coeff = target > g ? attack : release;
      g = coeff * g + (1 - coeff) * target;
      if (Math.abs(g - target) < 0.01) g = target;
    }
    gain[i] = g;
  }

  const lookahead = Math.round((s.lookaheadMs / 1000) * sampleRate);
  if (lookahead > 0 && lookahead < n) {
    const shifted = new Float32Array(n);
    for (let i = 0; i < n; i++) shifted[i] = gain[Math.min(n - 1, i + lookahead)]!;
    return shifted;
  }
  return gain;
}

export type NoiseGateAnalysis = {
  /** Share of the clip reduced by more than 1 dB, 0-1. */
  gatedFraction: number;
  maxReductionDb: number;
  /** Mean reduction over the gated samples, dB. */
  avgReductionDb: number;
  /** Measured noise floor (10th-percentile frame), dBFS. */
  noiseFloorDb: number;
  suggestedThresholdDb: number | null;
  /** Downsampled gain curve for the graph (min gain per bucket). */
  curve: { time: number; gainDb: number }[];
};

function curveFromGain(gain: Float32Array, sampleRate: number, points = 240) {
  const n = gain.length;
  if (!n || !(sampleRate > 0)) return [];
  const buckets = Math.min(points, n);
  const out: { time: number; gainDb: number }[] = [];
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor((b * n) / buckets);
    const end = Math.max(start + 1, Math.floor(((b + 1) * n) / buckets));
    let min = 0;
    for (let i = start; i < end; i++) min = Math.min(min, gain[i]!);
    out.push({ time: start / sampleRate, gainDb: min });
  }
  return out;
}

function gainStats(gain: Float32Array) {
  let gated = 0;
  let sum = 0;
  let max = 0;
  for (let i = 0; i < gain.length; i++) {
    const reduction = -gain[i]!;
    if (reduction > max) max = reduction;
    if (reduction > 1) {
      gated++;
      sum += reduction;
    }
  }
  return {
    gatedFraction: gain.length ? gated / gain.length : 0,
    maxReductionDb: max,
    avgReductionDb: gated ? sum / gated : 0,
  };
}

/** Gate behaviour for the meters/graph, without rendering audio. */
export function analyzeNoiseGate(
  channels: Float32Array[],
  sampleRate: number,
  settings: NoiseGateSettings,
): NoiseGateAnalysis {
  const gain = noiseGateGainDb(channels, sampleRate, settings);
  return {
    ...gainStats(gain),
    noiseFloorDb: analyzeAudio(channels, sampleRate).noiseFloorDb,
    suggestedThresholdDb: suggestGateThresholdDb(channels, sampleRate),
    curve: curveFromGain(gain, sampleRate),
  };
}

export type NoiseGateResult = {
  channels: Float32Array[];
  /** Input minus gated (pre-limiter): what the gate removed. */
  residual: Float32Array[];
  gatedFraction: number;
  maxReductionDb: number;
  avgReductionDb: number;
  noiseFloorBeforeDb: number;
  noiseFloorAfterDb: number;
  identity: boolean;
};

/**
 * Render the gated audio plus the residual. Range 0 (or expander
 * ratio 1) is an exact identity copy. Non-identity renders pass the
 * -1 dB limiter ceiling like the rest of Studio Sound.
 */
export function renderNoiseGate(
  channels: Float32Array[],
  sampleRate: number,
  settings: NoiseGateSettings,
): NoiseGateResult {
  const s = sanitizeNoiseGate(settings);
  const n = channels[0]?.length ?? 0;
  const floorBefore = analyzeAudio(channels, sampleRate).noiseFloorDb;
  if (isNoiseGateIdentity(s) || !n || !(sampleRate > 0)) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      residual: channels.map(() => new Float32Array(n)),
      gatedFraction: 0,
      maxReductionDb: 0,
      avgReductionDb: 0,
      noiseFloorBeforeDb: floorBefore,
      noiseFloorAfterDb: floorBefore,
      identity: true,
    };
  }

  const gain = noiseGateGainDb(channels, sampleRate, s);
  const gated = channels.map((ch) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = ch[i]! * Math.pow(10, gain[i]! / 20);
    return out;
  });
  const residual = channels.map((ch, c) => {
    const out = new Float32Array(n);
    const g = gated[c]!;
    for (let i = 0; i < n; i++) out[i] = ch[i]! - g[i]!;
    return out;
  });
  const limited = applyLimiter(gated, sampleRate);
  return {
    channels: limited,
    residual,
    ...gainStats(gain),
    noiseFloorBeforeDb: floorBefore,
    noiseFloorAfterDb: analyzeAudio(limited, sampleRate).noiseFloorDb,
    identity: false,
  };
}

export function noiseGateLabel(settings: NoiseGateSettings): string {
  const s = sanitizeNoiseGate(settings);
  if (isNoiseGateIdentity(s)) return "Gated · unchanged";
  const id = noiseGatePresetId(s);
  if (id !== "custom") {
    return `Gated · ${NOISE_GATE_PRESETS.find((p) => p.id === id)!.label}`;
  }
  return "Gated · custom";
}

export function noiseGateSummary(settings: NoiseGateSettings, result?: NoiseGateResult): string {
  const s = sanitizeNoiseGate(settings);
  const modeText =
    s.mode === "gate"
      ? `hard gate, range ${s.rangeDb} dB`
      : `downward expander ${s.ratio.toFixed(1)}:1, range ${s.rangeDb} dB`;
  const stats = result
    ? ` ${Math.round(result.gatedFraction * 100)}% of the clip gated, max reduction ${result.maxReductionDb.toFixed(1)} dB.`
    : "";
  return `Noise gate: ${modeText}, threshold ${s.thresholdDb} dB, attack ${s.attackMs} ms, hold ${s.holdMs} ms, release ${s.releaseMs} ms, hysteresis ${s.hysteresisDb} dB, lookahead ${s.lookaheadMs} ms.${stats} Gaps quieted only — noise under speech passes with the speech; -1 dB ceiling.`;
}

export function noiseGateFileName(
  sourceName: string,
  settings: NoiseGateSettings,
  ext: string,
): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clip";
  const id = noiseGatePresetId(settings);
  const tag = id === "custom" ? "gated-custom" : `gated-${id}`;
  return `${base}-${tag}.${ext}`;
}
