import { integratedLoudness, kWeightingCoefficients } from "@/lib/cleanup";
import { applyLimiter } from "@/lib/enhance";
import { loudnessRange } from "@/lib/loudness-timeline";

/**
 * Voice leveller / level rider (Studio Sound page) — slow automatic
 * gain riding for speech, the job a broadcast engineer does with a
 * hand on the fader. Short-term K-weighted loudness (1 s window,
 * 100 ms hops, same BS.1770 weighting as the loudness meter) is
 * compared with a target; the difference, clamped to the gain
 * range, becomes a desired gain curve that is smoothed with
 * lookahead (centred averaging + forward/backward slew limits, so
 * the fader starts moving before a quiet or loud passage arrives)
 * and applied per sample, then Studio Sound's -1 dB limiter.
 *
 * Silence freeze: hops far below the target (pauses, room tone)
 * never ask for gain — the curve holds/interpolates between the
 * speech either side instead of riding the noise floor up. Leading
 * silence holds 0 dB; trailing silence eases back to 0 dB.
 *
 * Honest limits: this rides overall level over seconds — it is not
 * compression (it doesn't touch peaks or within-word dynamics) and
 * it cannot separate a quiet voice from its background noise, so
 * noise in quiet passages rises with the voice, bounded by the
 * freeze and the gain range. Free, browser-local.
 */

export type LevellerSettings = {
  /** Short-term loudness the speech is ridden toward, LUFS. */
  targetLufs: number;
  /** Maximum gain either way, dB. 0 = exact identity. */
  rangeDb: number;
  /** How fast the fader moves, 0 (very slow) – 100 (brisk). */
  speed: number;
};

export const MIN_TARGET_LUFS = -30;
export const MAX_TARGET_LUFS = -8;
export const MIN_RANGE_DB = 0;
export const MAX_RANGE_DB = 12;
export const MIN_SPEED = 0;
export const MAX_SPEED = 100;

/** Measurement hop and short-term window, seconds. */
export const LEVELLER_HOP_SECONDS = 0.1;
export const LEVELLER_WINDOW_SECONDS = 1;

export type LevellerPresetId = "podcast" | "interview" | "gentle" | "strong";

export const LEVELLER_PRESETS: {
  id: LevellerPresetId;
  label: string;
  blurb: string;
  settings: LevellerSettings;
}[] = [
  {
    id: "podcast",
    label: "Podcast",
    blurb: "One host drifting toward and away from the mic, ridden to -16 LUFS.",
    settings: { targetLufs: -16, rangeDb: 9, speed: 50 },
  },
  {
    id: "interview",
    label: "Interview",
    blurb: "Two voices at different levels — wider range, brisker fader.",
    settings: { targetLufs: -16, rangeDb: 12, speed: 65 },
  },
  {
    id: "gentle",
    label: "Gentle",
    blurb: "Slow, small corrections that keep the natural ebb and flow.",
    settings: { targetLufs: -16, rangeDb: 6, speed: 30 },
  },
  {
    id: "strong",
    label: "Strong",
    blurb: "Full range, fast riding, hotter target — listen for noise rising.",
    settings: { targetLufs: -14, rangeDb: 12, speed: 80 },
  },
];

export const DEFAULT_LEVELLER: LevellerSettings = { ...LEVELLER_PRESETS[0]!.settings };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const roundTo = (v: number, step: number) => Math.round(v / step) * step;

export function sanitizeLeveller(
  settings: Partial<LevellerSettings> | null | undefined,
): LevellerSettings {
  const s = settings ?? {};
  const d = DEFAULT_LEVELLER;
  return {
    targetLufs: clamp(
      roundTo(finiteOr(s.targetLufs ?? d.targetLufs, d.targetLufs), 0.5),
      MIN_TARGET_LUFS,
      MAX_TARGET_LUFS,
    ),
    rangeDb: clamp(
      roundTo(finiteOr(s.rangeDb ?? d.rangeDb, d.rangeDb), 0.5),
      MIN_RANGE_DB,
      MAX_RANGE_DB,
    ),
    speed: clamp(Math.round(finiteOr(s.speed ?? d.speed, d.speed)), MIN_SPEED, MAX_SPEED),
  };
}

export function levellerPresetId(settings: LevellerSettings): LevellerPresetId | "custom" {
  const s = sanitizeLeveller(settings);
  const match = LEVELLER_PRESETS.find((p) => JSON.stringify(p.settings) === JSON.stringify(s));
  return match?.id ?? "custom";
}

export type LevellerMeasurement = {
  /** Short-term (1 s) K-weighted loudness per 100 ms hop, LUFS. */
  shortTerm: number[];
  /** Momentary (400 ms) loudness per hop — drives the silence freeze. */
  momentary: number[];
  /** Short-term (3 s) loudness per hop — feeds the LRA estimate. */
  shortTerm3s: number[];
  hopSeconds: number;
  duration: number;
};

/**
 * Short-term loudness per hop. K-weighted energy is binned into
 * 100 ms hops (streaming, bounded memory — same approach as the
 * loudness timeline), then a centred 1 s window slides over the
 * bins so each hop's value describes the speech around it, which
 * is what gives the gain curve its lookahead.
 */
export function measureLeveller(channels: Float32Array[], sampleRate: number): LevellerMeasurement {
  const n = channels[0]?.length ?? 0;
  const duration = sampleRate > 0 ? n / sampleRate : 0;
  if (!channels.length || !n || !(sampleRate > 0)) {
    return {
      shortTerm: [],
      momentary: [],
      shortTerm3s: [],
      hopSeconds: LEVELLER_HOP_SECONDS,
      duration: 0,
    };
  }
  const hopSamples = Math.max(1, Math.round(sampleRate * LEVELLER_HOP_SECONDS));
  const bins = Math.max(1, Math.ceil(n / hopSamples));
  const energies = new Float64Array(bins);
  const c = kWeightingCoefficients(sampleRate);
  const [s0, s1, s2] = [c.shelf.b[0] ?? 0, c.shelf.b[1] ?? 0, c.shelf.b[2] ?? 0];
  const [sa1, sa2] = [c.shelf.a[0] ?? 0, c.shelf.a[1] ?? 0];
  const [h0, h1, h2] = [c.highpass.b[0] ?? 0, c.highpass.b[1] ?? 0, c.highpass.b[2] ?? 0];
  const [ha1, ha2] = [c.highpass.a[0] ?? 0, c.highpass.a[1] ?? 0];
  channels.forEach((ch, k) => {
    const w = k === 3 ? 0 : k > 3 ? 1.41 : 1;
    if (!w) return;
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0,
      u1 = 0,
      u2 = 0,
      z1 = 0,
      z2 = 0;
    for (let i = 0; i < n; i++) {
      const x = ch[i] ?? 0;
      const y = s0 * x + s1 * x1 + s2 * x2 - sa1 * y1 - sa2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      const z = h0 * y + h1 * u1 + h2 * u2 - ha1 * z1 - ha2 * z2;
      u2 = u1;
      u1 = y;
      z2 = z1;
      z1 = z;
      energies[Math.min(bins - 1, Math.floor(i / hopSamples))]! += w * z * z;
    }
  });

  const prefix = new Float64Array(bins + 1);
  for (let i = 0; i < bins; i++) prefix[i + 1] = prefix[i]! + energies[i]!;
  const windowed = (windowSeconds: number): number[] => {
    const windowHops = Math.max(1, Math.round(windowSeconds / LEVELLER_HOP_SECONDS));
    const half = Math.floor(windowHops / 2);
    const out: number[] = [];
    for (let i = 0; i < bins; i++) {
      const start = Math.max(0, i - half);
      const end = Math.min(bins, start + windowHops);
      const mean = (prefix[end]! - prefix[start]!) / ((end - start) * hopSamples);
      out.push(mean > 0 ? -0.691 + 10 * Math.log10(mean) : -Infinity);
    }
    return out;
  };
  return {
    shortTerm: windowed(LEVELLER_WINDOW_SECONDS),
    momentary: windowed(0.4),
    shortTerm3s: windowed(3),
    hopSeconds: LEVELLER_HOP_SECONDS,
    duration,
  };
}

/** Hops this far below target count as pause/noise and freeze. */
export const FREEZE_BELOW_TARGET_LU = 24;
/** …but never freeze speech above this absolute level. */
export const FREEZE_CEILING_LUFS = -45;

export type LevellerCurve = {
  /** Gain per hop, dB, same length as the measurement. */
  gainDb: number[];
  /** True where the hop was frozen (pause/noise, no gain asked). */
  frozen: boolean[];
  maxUpDb: number;
  maxDownDb: number;
  /** Share of hops frozen, 0-1. */
  frozenFraction: number;
};

/** Max fader speed for a speed setting, dB per second. */
export function levellerSlewDbPerSecond(speed: number): number {
  const s = clamp(finiteOr(speed, DEFAULT_LEVELLER.speed), MIN_SPEED, MAX_SPEED);
  return 0.5 + (s / 100) * 5.5;
}

/**
 * Desired gain → smoothed gain curve. Frozen hops ask for nothing:
 * interior pauses interpolate between the speech either side,
 * leading silence holds 0 dB, trailing silence eases back to 0.
 * Smoothing is a centred moving average (lookahead: the curve
 * starts moving before the level change) whose width shrinks as
 * speed rises, followed by forward + backward slew limiting so
 * the fader never jumps.
 */
export function levellerCurve(
  measurement: LevellerMeasurement,
  settings: LevellerSettings,
): LevellerCurve {
  const s = sanitizeLeveller(settings);
  const st = measurement.shortTerm;
  const bins = st.length;
  if (!bins) return { gainDb: [], frozen: [], maxUpDb: 0, maxDownDb: 0, frozenFraction: 0 };

  // Freeze threshold: 24 LU below target, bounded so a hot target
  // doesn't freeze quiet speech and a quiet target still freezes
  // room tone. Judged on momentary (400 ms) level — the 1 s
  // short-term window dilutes at pause edges and would ask for
  // maximum gain on mostly-silence hops.
  const freezeBelow = clamp(s.targetLufs - FREEZE_BELOW_TARGET_LU, -55, FREEZE_CEILING_LUFS);
  const momentary = measurement.momentary.length === bins ? measurement.momentary : st;
  const rawFrozen = momentary.map((v) => !Number.isFinite(v) || v < freezeBelow);
  // Freeze hangover: dilate the frozen mask ±0.4 s. Hops at a
  // pause edge have window-diluted short-term loudness and would
  // otherwise ask for a gain swell right where speech stops —
  // the classic leveller noise-pumping fault.
  const hangover = Math.round(0.4 / measurement.hopSeconds);
  const frozen = rawFrozen.map((_, i) => {
    for (let k = Math.max(0, i - hangover); k <= Math.min(bins - 1, i + hangover); k++) {
      if (rawFrozen[k]) return true;
    }
    return false;
  });
  const desired = new Array<number>(bins).fill(0);
  for (let i = 0; i < bins; i++) {
    if (!frozen[i]) desired[i] = clamp(s.targetLufs - st[i]!, -s.rangeDb, s.rangeDb);
  }
  // Fill frozen runs: interior interpolates, edges ease to/from 0.
  let i = 0;
  while (i < bins) {
    if (!frozen[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < bins && frozen[j]) j++;
    if (i === 0 || j === bins) {
      // Leading/trailing silence asks for nothing: hold 0 dB and
      // let smoothing/slew ease the fader in and out.
      for (let k = i; k < j; k++) desired[k] = 0;
    } else {
      const before = desired[i - 1]!;
      const after = desired[j]!;
      for (let k = i; k < j; k++) {
        const t = (k - i + 1) / (j - i + 1);
        desired[k] = before + (after - before) * t;
      }
    }
    i = j;
  }

  // Centred moving-average smoothing (lookahead). Slower speed =
  // wider window: ~4 s at speed 0 down to ~0.6 s at speed 100.
  const windowSeconds = 4 - (s.speed / 100) * 3.4;
  const halfWin = Math.max(0, Math.round(windowSeconds / 2 / measurement.hopSeconds));
  let curve = desired;
  if (halfWin > 0) {
    const prefix = new Float64Array(bins + 1);
    for (let k = 0; k < bins; k++) prefix[k + 1] = prefix[k]! + desired[k]!;
    curve = desired.map((_, k) => {
      const start = Math.max(0, k - halfWin);
      const end = Math.min(bins, k + halfWin + 1);
      return (prefix[end]! - prefix[start]!) / (end - start);
    });
  }

  // Slew limiting, forward then backward (the backward pass lets
  // the fader pre-move into a change instead of chasing it).
  const maxStep = levellerSlewDbPerSecond(s.speed) * measurement.hopSeconds;
  for (let k = 1; k < bins; k++) {
    curve[k] = clamp(curve[k]!, curve[k - 1]! - maxStep, curve[k - 1]! + maxStep);
  }
  for (let k = bins - 2; k >= 0; k--) {
    curve[k] = clamp(curve[k]!, curve[k + 1]! - maxStep, curve[k + 1]! + maxStep);
  }
  // The range clamp survives smoothing, but pin it exactly anyway.
  curve = curve.map((g) => clamp(g, -s.rangeDb, s.rangeDb));

  let maxUp = 0;
  let maxDown = 0;
  let frozenCount = 0;
  curve.forEach((g, k) => {
    if (g > maxUp) maxUp = g;
    if (-g > maxDown) maxDown = -g;
    if (frozen[k]) frozenCount++;
  });
  return {
    gainDb: curve,
    frozen,
    maxUpDb: maxUp,
    maxDownDb: maxDown,
    frozenFraction: frozenCount / bins,
  };
}

/** Downsampled curve points for the graph (time s, gain dB). */
export function levellerCurvePoints(
  measurement: LevellerMeasurement,
  curve: LevellerCurve,
  maxPoints = 600,
): { time: number; gainDb: number }[] {
  const bins = curve.gainDb.length;
  if (!bins) return [];
  const stride = Math.max(1, Math.ceil(bins / maxPoints));
  const points: { time: number; gainDb: number }[] = [];
  for (let i = 0; i < bins; i += stride) {
    points.push({ time: i * measurement.hopSeconds, gainDb: curve.gainDb[i]! });
  }
  const last = bins - 1;
  if (last % stride !== 0) {
    points.push({ time: last * measurement.hopSeconds, gainDb: curve.gainDb[last]! });
  }
  return points;
}

export type LevellerResult = {
  channels: Float32Array[];
  curve: LevellerCurve;
  measurement: LevellerMeasurement;
  lufsBefore: number;
  lufsAfter: number;
  /** Loudness range estimate before/after, LU (null = too quiet). */
  lraBefore: number | null;
  lraAfter: number | null;
  identity: boolean;
};

/**
 * Render: measure, build the gain curve, apply it per sample
 * (linear interpolation between hop centres), -1 dB limiter.
 * Range 0 (or empty/silent input) is an exact identity copy.
 */
export function renderLeveller(
  channels: Float32Array[],
  sampleRate: number,
  settings: LevellerSettings,
): LevellerResult {
  const s = sanitizeLeveller(settings);
  const n = channels[0]?.length ?? 0;
  const measurement = measureLeveller(channels, sampleRate);
  const curve = levellerCurve(measurement, s);
  const lufsBefore = n && sampleRate > 0 ? integratedLoudness(channels, sampleRate) : -Infinity;
  const lraBefore = loudnessRange(measurement.shortTerm3s, lufsBefore);
  const identity = s.rangeDb === 0 || !n || !(sampleRate > 0) || !Number.isFinite(lufsBefore);
  if (identity) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      curve,
      measurement,
      lufsBefore,
      lufsAfter: lufsBefore,
      lraBefore,
      lraAfter: lraBefore,
      identity: true,
    };
  }

  const hopSamples = Math.max(1, Math.round(sampleRate * measurement.hopSeconds));
  const gains = curve.gainDb;
  const gainAt = (sample: number): number => {
    const pos = sample / hopSamples - 0.5;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = gains[clamp(i0, 0, gains.length - 1)] ?? 0;
    const b = gains[clamp(i0 + 1, 0, gains.length - 1)] ?? 0;
    return Math.pow(10, (a + (b - a) * frac) / 20);
  };
  const ridden = channels.map((ch) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = ch[i]! * gainAt(i);
    return out;
  });
  const limited = applyLimiter(ridden, sampleRate);
  const lufsAfter = integratedLoudness(limited, sampleRate);
  const afterMeasurement = measureLeveller(limited, sampleRate);
  return {
    channels: limited,
    curve,
    measurement,
    lufsBefore,
    lufsAfter,
    lraBefore,
    lraAfter: loudnessRange(afterMeasurement.shortTerm3s, lufsAfter),
    identity: false,
  };
}

export function levellerLabel(settings: LevellerSettings): string {
  const s = sanitizeLeveller(settings);
  if (s.rangeDb === 0) return "Levelled · unchanged";
  const id = levellerPresetId(s);
  if (id !== "custom") {
    return `Levelled · ${LEVELLER_PRESETS.find((p) => p.id === id)!.label}`;
  }
  return "Levelled · custom";
}

export function levellerSummary(settings: LevellerSettings, result?: LevellerResult): string {
  const s = sanitizeLeveller(settings);
  const fmt = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} LUFS` : "—");
  const stats = result
    ? ` Loudness ${fmt(result.lufsBefore)} → ${fmt(result.lufsAfter)}, gain rode +${result.curve.maxUpDb.toFixed(1)}/-${result.curve.maxDownDb.toFixed(1)} dB, ${Math.round(result.curve.frozenFraction * 100)}% of the clip frozen as pause/noise.`
    : "";
  return `Voice leveller: speech ridden toward ${s.targetLufs} LUFS short-term, gain range ±${s.rangeDb} dB, speed ${s.speed}, silence freeze on, -1 dB ceiling.${stats} Level riding, not compression — peaks and within-word dynamics are untouched, and background noise in quiet passages rises with the voice.`;
}

export function levellerFileName(
  sourceName: string,
  settings: LevellerSettings,
  ext: string,
): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clip";
  const id = levellerPresetId(settings);
  const tag = id === "custom" ? "levelled-custom" : `levelled-${id}`;
  return `${base}-${tag}.${ext}`;
}
