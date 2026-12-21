/**
 * Export loudness presets — platform-ready levels for finished files.
 *
 * Reuses Studio Sound's measurement and normalizer (`enhance.ts`) so there
 * is exactly one loudness implementation: integrated LUFS per ITU-R BS.1770
 * (K-weighted, gated), with the same hard -1 dB limiter ceiling and
 * re-measure after limiting. Normalization is a gain change toward the
 * target plus the limiter — it does not
 * clean audio (that's Studio Sound) and a large boost raises the noise
 * floor along with the voice, which the UI warns about.
 */

import { analyzeAudio, LIMITER_CEILING_DB, normalizeToLufs, type AudioStats } from "./enhance";

export type LoudnessPresetId = "off" | "streaming" | "podcast" | "broadcast";

export type LoudnessPreset = {
  id: LoudnessPresetId;
  label: string;
  /** Target integrated loudness (LUFS); null = leave the mix untouched. */
  target: number | null;
  blurb: string;
};

export const LOUDNESS_PRESETS: LoudnessPreset[] = [
  {
    id: "off",
    label: "Off — original level",
    target: null,
    blurb: "Export the mix exactly as it sounds in the studio.",
  },
  {
    id: "streaming",
    label: "YouTube / TikTok / Reels — -14 LUFS",
    target: -14,
    blurb: "Streaming platforms turn loud uploads down to about -14; matching it avoids surprises.",
  },
  {
    id: "podcast",
    label: "Podcast — -16 LUFS",
    target: -16,
    blurb: "The usual spoken-word podcast target.",
  },
  {
    id: "broadcast",
    label: "Broadcast-ish — -23 LUFS",
    target: -23,
    blurb:
      "Quieter broadcast-style level (measured with the same BS.1770 meter, but not a certified EBU R128 check).",
  },
];

export const loudnessPreset = (id: LoudnessPresetId): LoudnessPreset =>
  LOUDNESS_PRESETS.find((p) => p.id === id) ?? LOUDNESS_PRESETS[0]!;

export const isLoudnessPresetId = (v: unknown): v is LoudnessPresetId =>
  LOUDNESS_PRESETS.some((p) => p.id === v);

/** Same boost cap as Studio Sound normalize: never amplify absurdly. */
export const MAX_LOUDNESS_GAIN_DB = 24;
/** Above this boost, warn that the noise floor comes up with the voice. */
export const LARGE_GAIN_WARNING_DB = 12;

export const largeGainWarning = (gainDb: number): boolean => gainDb > LARGE_GAIN_WARNING_DB;

export type LoudnessReport = {
  preset: LoudnessPresetId;
  target: number | null;
  before: AudioStats;
  after: AudioStats;
  appliedGainDb: number;
  /** True when a large boost likely raised the noise floor audibly. */
  warning: boolean;
};

export type NormalizeResult = LoudnessReport & { channels: Float32Array[] };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Normalize channels toward the preset target. "off" is the identity
 * (values unchanged, no limiter). True digital silence passes through
 * unboosted. The limiter runs last so no normalized sample exceeds the
 * -1 dB ceiling, and the shared normalizer re-measures after it so the
 * result lands on target unless the ±24 dB cap is reached.
 */
export function normalizeChannels(
  input: Float32Array[],
  sampleRate: number,
  presetId: LoudnessPresetId,
): NormalizeResult {
  const preset = loudnessPreset(presetId);
  const before = analyzeAudio(input, sampleRate);
  const normalized =
    preset.target === null ? null : normalizeToLufs(input, sampleRate, preset.target, true);
  if (preset.target === null || !normalized) {
    const channels = input.map((ch) => new Float32Array(ch));
    return {
      preset: preset.id,
      target: preset.target,
      before,
      after: analyzeAudio(channels, sampleRate),
      appliedGainDb: 0,
      warning: false,
      channels,
    };
  }
  const appliedGainDb = clamp(
    normalized.appliedGainDb,
    -MAX_LOUDNESS_GAIN_DB,
    MAX_LOUDNESS_GAIN_DB,
  );
  return {
    preset: preset.id,
    target: preset.target,
    before,
    after: analyzeAudio(normalized.channels, sampleRate, normalized.lufs),
    appliedGainDb,
    warning: largeGainWarning(appliedGainDb),
    channels: normalized.channels,
  };
}

/** "-16.0 LUFS" / "—" for silence. */
export const formatLoudness = (v: number): string =>
  Number.isFinite(v) ? `${v.toFixed(1)} LUFS` : "—";

/** One honest line for export panels/toasts after a normalized export. */
export function loudnessSummary(report: LoudnessReport): string {
  if (report.target === null) return "Loudness: original level (no normalization).";
  const base = `Loudness ${formatLoudness(report.before.loudnessLufs)} → ${formatLoudness(report.after.loudnessLufs)} (target ${report.target}, peak ceiling ${LIMITER_CEILING_DB} dB).`;
  return report.warning
    ? `${base} Large boost (+${report.appliedGainDb.toFixed(1)} dB) — background noise comes up with the voice; Studio Sound can clean it first.`
    : base;
}
