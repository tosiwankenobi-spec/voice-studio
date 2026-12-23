import { highBand, lowBand } from "@/lib/deesser";
import { analyzeAudio, applyLimiter } from "@/lib/enhance";

/**
 * Dynamic EQ (Studio Sound page) — three target bands (boom around
 * 100 Hz, mud around 300 Hz, harshness around 3.5 kHz) whose gain
 * moves ONLY when that frequency region gets loud. Each band is
 * extracted with the de-esser's Linkwitz-Riley style crossover pairs
 * (the same helpers the multiband compressor splits with), a
 * stereo-linked peak detector watches the extracted band, and the
 * render adds back (gain − 1) × band to the untouched input — so
 * below threshold the output is the original, and a cut subtracts
 * only as much of that region as the moment calls for.
 *
 * Honest distinctions: static EQ (5-band panel) cuts all the time,
 * quiet passages included; the de-esser targets sibilance above its
 * split; the multiband compressor compresses whole low/mid/high
 * ranges with ratios. Dynamic EQ is the narrow tool: one problem
 * frequency, ducked only while it misbehaves. The extracted bands
 * are phase-shifted against the input, so very deep moves can
 * colour the region — the panel shows per-band movement and keeps
 * A/B level-matched. Attack/release are fixed per band (lows
 * slower). Pure TypeScript, free and browser-local.
 */

export type DynamicEqBandId = "boom" | "mud" | "harsh";

export type DynamicEqBand = {
  enabled: boolean;
  thresholdDb: number;
  /** Signed maximum move: negative cuts, positive boosts. */
  amountDb: number;
};

export type DynamicEqSettings = {
  bands: [DynamicEqBand, DynamicEqBand, DynamicEqBand];
  autoLevel: boolean;
};

export const DYNAMIC_EQ_META: {
  id: DynamicEqBandId;
  name: string;
  range: string;
  hint: string;
  attackMs: number;
  releaseMs: number;
}[] = [
  {
    id: "boom",
    name: "Boom",
    range: "around 100 Hz",
    hint: "Proximity boom and room rumble",
    attackMs: 30,
    releaseMs: 300,
  },
  {
    id: "mud",
    name: "Mud",
    range: "around 300 Hz",
    hint: "Boxy, thick low-mids",
    attackMs: 15,
    releaseMs: 200,
  },
  {
    id: "harsh",
    name: "Harshness",
    range: "around 3.5 kHz",
    hint: "Brittle presence that bites when loud",
    attackMs: 3,
    releaseMs: 120,
  },
];

export const MIN_DYN_THRESHOLD_DB = -48;
export const MAX_DYN_THRESHOLD_DB = 0;
export const MIN_DYN_AMOUNT_DB = -12;
export const MAX_DYN_AMOUNT_DB = 12;
/** dB over threshold needed to reach the full amount (soft knee). */
export const DYN_KNEE_DB = 12;

const band = (enabled: boolean, thresholdDb: number, amountDb: number): DynamicEqBand => ({
  enabled,
  thresholdDb,
  amountDb,
});

export type DynamicEqPresetId = "de-harsh" | "podcast" | "bass" | "gentle";

export const DYNAMIC_EQ_PRESETS: {
  id: DynamicEqPresetId;
  label: string;
  blurb: string;
  settings: DynamicEqSettings;
}[] = [
  {
    id: "de-harsh",
    label: "De-harsh",
    blurb: "Ducks the brittle 3.5 kHz region only while it bites; gentle boom/mud control.",
    settings: {
      bands: [band(true, -16, -3), band(true, -18, -3), band(true, -20, -6)],
      autoLevel: true,
    },
  },
  {
    id: "podcast",
    label: "Podcast polish",
    blurb: "All three problem regions ducked moderately — close-mic spoken word.",
    settings: {
      bands: [band(true, -18, -4), band(true, -20, -4), band(true, -22, -5)],
      autoLevel: true,
    },
  },
  {
    id: "bass",
    label: "Bass tame",
    blurb: "Strong boom control, some mud, harshness left alone.",
    settings: {
      bands: [band(true, -14, -8), band(true, -18, -4), band(false, -20, -6)],
      autoLevel: true,
    },
  },
  {
    id: "gentle",
    label: "Gentle",
    blurb: "Small moves everywhere; polish you feel more than hear.",
    settings: {
      bands: [band(true, -16, -2.5), band(true, -18, -2.5), band(true, -20, -2.5)],
      autoLevel: true,
    },
  },
];

export const DEFAULT_DYNAMIC_EQ: DynamicEqSettings = structuredClone(
  DYNAMIC_EQ_PRESETS[0]!.settings,
);

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const roundTo = (v: number, step: number) => Math.round(v / step) * step;

function sanitizeBand(
  b: Partial<DynamicEqBand> | null | undefined,
  fallback: DynamicEqBand,
): DynamicEqBand {
  const s = b ?? {};
  return {
    enabled: s.enabled === undefined ? fallback.enabled : s.enabled === true,
    thresholdDb: clamp(
      roundTo(finiteOr(s.thresholdDb ?? fallback.thresholdDb, fallback.thresholdDb), 0.5),
      MIN_DYN_THRESHOLD_DB,
      MAX_DYN_THRESHOLD_DB,
    ),
    amountDb: clamp(
      roundTo(finiteOr(s.amountDb ?? fallback.amountDb, fallback.amountDb), 0.5),
      MIN_DYN_AMOUNT_DB,
      MAX_DYN_AMOUNT_DB,
    ),
  };
}

export function sanitizeDynamicEq(
  settings: Partial<DynamicEqSettings> | null | undefined,
): DynamicEqSettings {
  const s = settings ?? {};
  const d = DEFAULT_DYNAMIC_EQ;
  return {
    bands: [0, 1, 2].map((i) =>
      sanitizeBand(s.bands?.[i], d.bands[i]!),
    ) as DynamicEqSettings["bands"],
    autoLevel: s.autoLevel === undefined ? d.autoLevel : s.autoLevel === true,
  };
}

export function dynamicEqPresetId(settings: DynamicEqSettings): DynamicEqPresetId | "custom" {
  const s = sanitizeDynamicEq(settings);
  const match = DYNAMIC_EQ_PRESETS.find((p) => JSON.stringify(p.settings) === JSON.stringify(s));
  return match?.id ?? "custom";
}

/** True when no band can move: render is an exact copy. */
export function isDynamicEqIdentity(settings: DynamicEqSettings): boolean {
  const s = sanitizeDynamicEq(settings);
  return s.bands.every((b) => !b.enabled || b.amountDb === 0);
}

/**
 * Extract one target band with the crossover helpers:
 * boom = LP180, mud = LP600(HP180), harsh = LP6k(HP2k).
 */
export function extractDynamicBand(
  channels: Float32Array[],
  sampleRate: number,
  index: number,
): Float32Array[] {
  if (index === 0) return lowBand(channels, sampleRate, 180);
  if (index === 1) return lowBand(highBand(channels, sampleRate, 180), sampleRate, 600);
  return lowBand(highBand(channels, sampleRate, 2000), sampleRate, 6000);
}

/**
 * Signed gain-move envelope in dB for one extracted band. Peak
 * detector (stereo-linked) with per-band attack/release; the move
 * grows smoothly from 0 at threshold to the full amount
 * DYN_KNEE_DB over it, then the move itself is smoothed so it
 * never clicks. Below threshold the move is exactly 0.
 */
export function dynamicMoveDb(
  bandChannels: Float32Array[],
  sampleRate: number,
  bandSettings: DynamicEqBand,
  index: number,
): Float32Array {
  const n = bandChannels[0]?.length ?? 0;
  const move = new Float32Array(n);
  if (!n || !(sampleRate > 0) || !bandSettings.enabled || bandSettings.amountDb === 0) {
    return move;
  }
  const meta = DYNAMIC_EQ_META[index]!;
  const attack = Math.exp(-1 / ((meta.attackMs / 1000) * sampleRate));
  const release = Math.exp(-1 / ((meta.releaseMs / 1000) * sampleRate));
  const smoothAttack = Math.exp(-1 / (0.005 * sampleRate));
  const smoothRelease = Math.exp(-1 / ((meta.releaseMs / 2000) * sampleRate));
  let env = 0;
  let g = 0;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (const ch of bandChannels) peak = Math.max(peak, Math.abs(ch[i]!));
    env = peak > env ? attack * env + (1 - attack) * peak : release * env + (1 - release) * peak;
    const levelDb = 20 * Math.log10(Math.max(1e-9, env));
    const over = levelDb - bandSettings.thresholdDb;
    const t = clamp(over / DYN_KNEE_DB, 0, 1);
    const fraction = t * t * (3 - 2 * t); // smoothstep soft knee
    const target = bandSettings.amountDb * fraction;
    const coeff = Math.abs(target) > Math.abs(g) ? smoothAttack : smoothRelease;
    g = coeff * g + (1 - coeff) * target;
    if (Math.abs(g) < 0.001 && target === 0) g = 0;
    move[i] = g;
  }
  return move;
}

export type DynamicBandStats = {
  /** Largest move magnitude reached, dB. */
  maxMoveDb: number;
  /** Mean move magnitude over samples moving by more than 0.1 dB. */
  activeAvgMoveDb: number;
  /** Share of the clip moving by more than 0.1 dB, 0-1. */
  activeFraction: number;
};

function moveStats(move: Float32Array): DynamicBandStats {
  let max = 0;
  let activeSum = 0;
  let active = 0;
  for (let i = 0; i < move.length; i++) {
    const v = Math.abs(move[i]!);
    if (v > max) max = v;
    if (v > 0.1) {
      activeSum += v;
      active++;
    }
  }
  return {
    maxMoveDb: max,
    activeAvgMoveDb: active ? activeSum / active : 0,
    activeFraction: move.length ? active / move.length : 0,
  };
}

/** Per-band movement stats for the meters, without rendering. */
export function analyzeDynamicEq(
  channels: Float32Array[],
  sampleRate: number,
  settings: DynamicEqSettings,
): DynamicBandStats[] {
  const s = sanitizeDynamicEq(settings);
  if (!channels[0]?.length || !(sampleRate > 0)) {
    return DYNAMIC_EQ_META.map(() => ({ maxMoveDb: 0, activeAvgMoveDb: 0, activeFraction: 0 }));
  }
  return DYNAMIC_EQ_META.map((_, i) =>
    !s.bands[i]!.enabled || s.bands[i]!.amountDb === 0
      ? { maxMoveDb: 0, activeAvgMoveDb: 0, activeFraction: 0 }
      : moveStats(
          dynamicMoveDb(extractDynamicBand(channels, sampleRate, i), sampleRate, s.bands[i]!, i),
        ),
  );
}

export type DynamicEqResult = {
  channels: Float32Array[];
  bands: DynamicBandStats[];
  lufsBefore: number;
  lufsAfter: number;
  matchGainDb: number;
  identity: boolean;
};

/**
 * Render: output = input + Σ (gain − 1) × extracted band, then
 * optional auto level-match to the input LUFS and the -1 dB
 * limiter. All bands off / zero amount is an exact identity copy —
 * the crossovers never run just to phase-shift a copy.
 */
export function renderDynamicEq(
  channels: Float32Array[],
  sampleRate: number,
  settings: DynamicEqSettings,
): DynamicEqResult {
  const s = sanitizeDynamicEq(settings);
  const n = channels[0]?.length ?? 0;
  const lufsBefore = analyzeAudio(channels, sampleRate).loudnessLufs;
  if (isDynamicEqIdentity(s) || !n || !(sampleRate > 0)) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      bands: DYNAMIC_EQ_META.map(() => ({ maxMoveDb: 0, activeAvgMoveDb: 0, activeFraction: 0 })),
      lufsBefore,
      lufsAfter: lufsBefore,
      matchGainDb: 0,
      identity: true,
    };
  }

  const out = channels.map((ch) => new Float32Array(ch));
  const stats: DynamicBandStats[] = [];
  DYNAMIC_EQ_META.forEach((_, i) => {
    const b = s.bands[i]!;
    if (!b.enabled || b.amountDb === 0) {
      stats.push({ maxMoveDb: 0, activeAvgMoveDb: 0, activeFraction: 0 });
      return;
    }
    const extracted = extractDynamicBand(channels, sampleRate, i);
    const move = dynamicMoveDb(extracted, sampleRate, b, i);
    stats.push(moveStats(move));
    extracted.forEach((ch, c) => {
      const o = out[c]!;
      for (let j = 0; j < n; j++) {
        o[j]! += (Math.pow(10, move[j]! / 20) - 1) * ch[j]!;
      }
    });
  });

  let mixed = out;
  let matchGainDb = 0;
  if (s.autoLevel) {
    const lufsNow = analyzeAudio(mixed, sampleRate).loudnessLufs;
    if (Number.isFinite(lufsBefore) && Number.isFinite(lufsNow)) {
      matchGainDb = clamp(lufsBefore - lufsNow, -12, 12);
      const lin = Math.pow(10, matchGainDb / 20);
      mixed = mixed.map((ch) => {
        const o = new Float32Array(n);
        for (let j = 0; j < n; j++) o[j] = ch[j]! * lin;
        return o;
      });
    }
  }

  const limited = applyLimiter(mixed, sampleRate);
  return {
    channels: limited,
    bands: stats,
    lufsBefore,
    lufsAfter: analyzeAudio(limited, sampleRate).loudnessLufs,
    matchGainDb,
    identity: false,
  };
}

export function dynamicEqLabel(settings: DynamicEqSettings): string {
  const s = sanitizeDynamicEq(settings);
  if (isDynamicEqIdentity(s)) return "Dynamic EQ · unchanged";
  const id = dynamicEqPresetId(s);
  if (id !== "custom") {
    return `Dynamic EQ · ${DYNAMIC_EQ_PRESETS.find((p) => p.id === id)!.label}`;
  }
  return "Dynamic EQ · custom";
}

export function dynamicEqSummary(settings: DynamicEqSettings, result?: DynamicEqResult): string {
  const s = sanitizeDynamicEq(settings);
  const parts = DYNAMIC_EQ_META.map((meta, i) => {
    const b = s.bands[i]!;
    const st = result?.bands[i];
    const moveText = st ? `, max move ${st.maxMoveDb.toFixed(1)} dB` : "";
    return `${meta.name} (${meta.range}): ${
      !b.enabled
        ? "off"
        : `threshold ${b.thresholdDb} dB, max ${b.amountDb > 0 ? "+" : ""}${b.amountDb} dB${moveText}`
    }`;
  });
  return `Dynamic EQ: ${parts.join("; ")}. Bands move only when that region gets loud (quiet passages untouched), -1 dB ceiling${
    s.autoLevel ? ", auto level-matched to input LUFS" : ""
  }. Judge A/B at matched loudness.`;
}

export function dynamicEqFileName(
  sourceName: string,
  settings: DynamicEqSettings,
  ext: string,
): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clip";
  const id = dynamicEqPresetId(settings);
  const tag = id === "custom" ? "dynamic-eq-custom" : `dynamic-eq-${id}`;
  return `${base}-${tag}.${ext}`;
}
