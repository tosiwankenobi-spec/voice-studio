/**
 * Batch loudness normalizer — many files to one loudness target.
 *
 * Pure logic over Studio Sound's shared measurement (`analyzeAudio`,
 * true BS.1770 integrated LUFS) and limiter (`applyLimiter`), so there
 * is exactly one loudness implementation. Each file gets ONE static
 * gain toward the target (re-measured after the limiter and topped up
 * within the ±24 dB cap, same approach as `normalizeToLufs`) — the
 * dynamics inside a file are unchanged, which the UI states plainly.
 * A file whose peaks hit the ceiling (or whose needed gain exceeds the
 * cap) may land short of target; that is measured and flagged, never
 * hidden. ACX mode targets RMS instead of LUFS with ACX's -3 dB peak
 * ceiling. Free and browser-local; nothing leaves the device.
 */

import { analyzeAudio, applyLimiter, type AudioStats } from "./enhance";
import { MAX_LOUDNESS_GAIN_DB } from "./loudness";

export const MAX_BATCH_NORMALIZE_FILES = 20;
/** Landing within this of the target counts as reached. */
export const REACHED_TOLERANCE_DB = 0.5;
export const CUSTOM_LUFS_MIN = -30;
export const CUSTOM_LUFS_MAX = -8;

export type BatchNormalizePresetId = "podcast" | "youtube" | "broadcast" | "acx" | "custom";
export type BatchNormalizeMode = "lufs" | "rms";

export type BatchNormalizePreset = {
  id: BatchNormalizePresetId;
  label: string;
  mode: BatchNormalizeMode;
  /** Target LUFS (mode "lufs") or RMS dB (mode "rms"); custom uses settings. */
  target: number;
  ceilingDb: number;
  blurb: string;
};

export const BATCH_NORMALIZE_PRESETS: BatchNormalizePreset[] = [
  {
    id: "podcast",
    label: "Podcast — -16 LUFS",
    mode: "lufs",
    target: -16,
    ceilingDb: -1,
    blurb: "The usual spoken-word podcast target.",
  },
  {
    id: "youtube",
    label: "YouTube / streaming — -14 LUFS",
    mode: "lufs",
    target: -14,
    ceilingDb: -1,
    blurb: "Streaming platforms turn loud uploads down to about -14.",
  },
  {
    id: "broadcast",
    label: "Broadcast — -23 LUFS",
    mode: "lufs",
    target: -23,
    ceilingDb: -1,
    blurb: "Quieter broadcast-style level (same BS.1770 meter, not a certified EBU check).",
  },
  {
    id: "acx",
    label: "ACX audiobook — -20.5 dB RMS",
    mode: "rms",
    target: -20.5,
    ceilingDb: -3,
    blurb: "Mid-range of ACX's -23 to -18 dB RMS window, peaks held to -3 dB.",
  },
  {
    id: "custom",
    label: "Custom LUFS",
    mode: "lufs",
    target: -16,
    ceilingDb: -1,
    blurb: "Pick your own integrated LUFS target.",
  },
];

export type BatchNormalizeSettings = {
  preset: BatchNormalizePresetId;
  customLufs: number;
};

export const DEFAULT_BATCH_NORMALIZE_SETTINGS: BatchNormalizeSettings = {
  preset: "podcast",
  customLufs: -16,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function sanitizeBatchNormalizeSettings(
  input: Partial<BatchNormalizeSettings> | null | undefined,
): BatchNormalizeSettings {
  const preset = BATCH_NORMALIZE_PRESETS.some((p) => p.id === input?.preset)
    ? (input!.preset as BatchNormalizePresetId)
    : DEFAULT_BATCH_NORMALIZE_SETTINGS.preset;
  const custom = Number(input?.customLufs);
  return {
    preset,
    customLufs: Number.isFinite(custom)
      ? clamp(Math.round(custom * 2) / 2, CUSTOM_LUFS_MIN, CUSTOM_LUFS_MAX)
      : DEFAULT_BATCH_NORMALIZE_SETTINGS.customLufs,
  };
}

export type ResolvedBatchTarget = {
  preset: BatchNormalizePreset;
  mode: BatchNormalizeMode;
  target: number;
  ceilingDb: number;
  /** e.g. "Podcast -16 LUFS", "ACX -20.5 dB RMS", "Custom -18 LUFS". */
  label: string;
};

export function resolveBatchTarget(settings: BatchNormalizeSettings): ResolvedBatchTarget {
  const clean = sanitizeBatchNormalizeSettings(settings);
  const preset =
    BATCH_NORMALIZE_PRESETS.find((p) => p.id === clean.preset) ?? BATCH_NORMALIZE_PRESETS[0]!;
  const target = preset.id === "custom" ? clean.customLufs : preset.target;
  const label =
    preset.id === "custom"
      ? `Custom ${target} LUFS`
      : preset.id === "acx"
        ? `ACX ${target} dB RMS`
        : `${preset.label.split(" — ")[0]} ${target} LUFS`;
  return { preset, mode: preset.mode, target, ceilingDb: preset.ceilingDb, label };
}

/** The measured value the target applies to (LUFS or RMS dB). */
export const metricOf = (stats: AudioStats, mode: BatchNormalizeMode): number =>
  mode === "rms" ? stats.rmsDb : stats.loudnessLufs;

export const formatMetric = (v: number, mode: BatchNormalizeMode): string =>
  Number.isFinite(v) ? `${v.toFixed(1)} ${mode === "rms" ? "dB RMS" : "LUFS"}` : "—";

export const formatGainDb = (v: number): string => `${v >= 0 ? "+" : ""}${v.toFixed(1)} dB`;

/** Measured before-stats for one queued file (LUFS + peak + RMS). */
export const measureBatchFile = (channels: Float32Array[], sampleRate: number): AudioStats =>
  analyzeAudio(channels, sampleRate);

export type BatchNormalizeResult = {
  channels: Float32Array[];
  before: AudioStats;
  after: AudioStats;
  appliedGainDb: number;
  mode: BatchNormalizeMode;
  target: number;
  ceilingDb: number;
  /** After-metric within REACHED_TOLERANCE_DB of target. */
  reachedTarget: boolean;
  /** Why it landed short, when it did. */
  limitedBy: "ceiling" | "gain-cap" | "silence" | null;
  /** True when the limiter had to hold peaks down at the final gain. */
  limiterEngaged: boolean;
  /** One honest line for the row readout. */
  note: string;
};

/**
 * Normalize one file toward the resolved target: static gain (clamped
 * ±24 dB) through the peak-ceiling limiter, re-measured and topped up
 * up to 3 passes so limiting doesn't leave it short. True silence is
 * copied untouched and flagged — no gain is invented for it.
 */
export function normalizeBatchFile(
  input: Float32Array[],
  sampleRate: number,
  settings: BatchNormalizeSettings,
): BatchNormalizeResult {
  const { mode, target, ceilingDb } = resolveBatchTarget(settings);
  const before = analyzeAudio(input, sampleRate);
  const beforeMetric = metricOf(before, mode);
  const base = { before, mode, target, ceilingDb };

  if (!Number.isFinite(beforeMetric) && !Number.isFinite(before.peakDb)) {
    const channels = input.map((ch) => new Float32Array(ch));
    return {
      ...base,
      channels,
      after: analyzeAudio(channels, sampleRate),
      appliedGainDb: 0,
      reachedTarget: false,
      limitedBy: "silence",
      limiterEngaged: false,
      note: "Silent file — copied unchanged, no gain invented.",
    };
  }

  // Signal below the LUFS meter's -70 gate still gets the capped boost
  // (same rule as normalizeToLufs) rather than being called silence.
  let appliedGainDb = Number.isFinite(beforeMetric)
    ? clamp(target - beforeMetric, -MAX_LOUDNESS_GAIN_DB, MAX_LOUDNESS_GAIN_DB)
    : MAX_LOUDNESS_GAIN_DB;
  const render = (gainDb: number) => {
    const g = Math.pow(10, gainDb / 20);
    const scaled = input.map((ch) => {
      const out = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) out[i] = ch[i]! * g;
      return out;
    });
    return applyLimiter(scaled, sampleRate, ceilingDb);
  };

  let channels = render(appliedGainDb);
  let after = analyzeAudio(channels, sampleRate);
  for (let pass = 0; pass < 3; pass++) {
    const miss = target - metricOf(after, mode);
    if (!Number.isFinite(miss) || Math.abs(miss) < 0.1) break;
    const next = clamp(appliedGainDb + miss, -MAX_LOUDNESS_GAIN_DB, MAX_LOUDNESS_GAIN_DB);
    if (Math.abs(next - appliedGainDb) < 0.01) break;
    appliedGainDb = next;
    channels = render(appliedGainDb);
    after = analyzeAudio(channels, sampleRate);
  }

  const afterMetric = metricOf(after, mode);
  const reachedTarget =
    Number.isFinite(afterMetric) && Math.abs(afterMetric - target) <= REACHED_TOLERANCE_DB;
  const limiterEngaged = before.peakDb + appliedGainDb > ceilingDb + 0.05;
  let limitedBy: BatchNormalizeResult["limitedBy"] = null;
  if (!reachedTarget) {
    // Ceiling first: a peak-bound file often also exhausts the gain cap
    // during top-up passes, but the ceiling is what stopped it.
    if (limiterEngaged && after.peakDb >= ceilingDb - 0.05) limitedBy = "ceiling";
    else if (appliedGainDb >= MAX_LOUDNESS_GAIN_DB - 0.01 && afterMetric < target)
      limitedBy = "gain-cap";
  }

  const note = reachedTarget
    ? limiterEngaged
      ? `On target; the ${ceilingDb} dB peak ceiling held the loudest peaks down.`
      : "On target."
    : limitedBy === "ceiling"
      ? `Landed at ${formatMetric(afterMetric, mode)} — peaks at the ${ceilingDb} dB ceiling stopped it reaching ${formatMetric(target, mode)} without squashing dynamics.`
      : limitedBy === "gain-cap"
        ? `Landed at ${formatMetric(afterMetric, mode)} — needed more than the +${MAX_LOUDNESS_GAIN_DB} dB gain cap to reach ${formatMetric(target, mode)}.`
        : `Landed at ${formatMetric(afterMetric, mode)}, short of ${formatMetric(target, mode)}.`;

  return {
    ...base,
    channels,
    after,
    appliedGainDb,
    reachedTarget,
    limitedBy,
    limiterEngaged,
    note,
  };
}

/** Spread (max − min) across finite values; null with fewer than 2. */
export function loudnessSpread(values: readonly number[]): number | null {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length < 2) return null;
  return Math.max(...finite) - Math.min(...finite);
}

/** "Spread 9.4 LU → 0.3 LU across 5 files" consistency readout. */
export function consistencySummary(
  beforeValues: readonly number[],
  afterValues: readonly number[] | null,
  mode: BatchNormalizeMode,
): string {
  const unit = mode === "rms" ? "dB" : "LU";
  const before = loudnessSpread(beforeValues);
  const count = beforeValues.filter((v) => Number.isFinite(v)).length;
  if (before === null)
    return count === 1
      ? "One file measured — add more to see the level spread."
      : "Add files to see the level spread.";
  const after = afterValues ? loudnessSpread(afterValues) : null;
  return after === null
    ? `Level spread ${before.toFixed(1)} ${unit} across ${count} files.`
    : `Level spread ${before.toFixed(1)} ${unit} → ${after.toFixed(1)} ${unit} across ${count} files.`;
}

export const batchNormalizeLabel = (settings: BatchNormalizeSettings): string =>
  `Normalized · ${resolveBatchTarget(settings).label}`;

export function batchNormalizeFileName(
  sourceName: string,
  settings: BatchNormalizeSettings,
  ext: string,
): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[^\w\- ]+/g, "")
      .trim()
      .slice(0, 60) || "recording";
  const tag = resolveBatchTarget(settings)
    .label.toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${base} - normalized ${tag}.${ext}`;
}

/** De-duplicate download/zip names: "a.wav", "a (2).wav", … */
export function dedupeFileNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    return count ? name.replace(/(\.[a-z0-9]+)$/i, ` (${count + 1})$1`) : name;
  });
}

/** One-line before → after summary for a normalized file. */
export function batchNormalizeSummary(result: BatchNormalizeResult): string {
  return `${formatMetric(metricOf(result.before, result.mode), result.mode)} → ${formatMetric(metricOf(result.after, result.mode), result.mode)} (${formatGainDb(result.appliedGainDb)})`;
}
