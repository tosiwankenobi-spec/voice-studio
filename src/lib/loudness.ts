/**
 * Export loudness presets — platform-ready levels for finished files.
 *
 * Reuses Studio Sound's measurement and limiter (`enhance.ts`) so there is
 * exactly one loudness implementation: RMS-based LUFS approximation (no
 * K-weighting, no gating), labelled approximate everywhere, with the same
 * hard -1 dB limiter ceiling on normalized exports. Normalization is a
 * plain gain change toward the target plus the limiter — it does not
 * clean audio (that's Studio Sound) and a large boost raises the noise
 * floor along with the voice, which the UI warns about.
 */

import { analyzeAudio, applyLimiter, LIMITER_CEILING_DB, type AudioStats } from "./enhance";

export type LoudnessPresetId = "off" | "streaming" | "podcast" | "broadcast";

export type LoudnessPreset = {
  id: LoudnessPresetId;
  label: string;
  /** Target approximate loudness; null = leave the mix untouched. */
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
    label: "YouTube / TikTok / Reels — -14 LUFS approx",
    target: -14,
    blurb: "Streaming platforms turn loud uploads down to about -14; matching it avoids surprises.",
  },
  {
    id: "podcast",
    label: "Podcast — -16 LUFS approx",
    target: -16,
    blurb: "The usual spoken-word podcast target.",
  },
  {
    id: "broadcast",
    label: "Broadcast-ish — -23 LUFS approx",
    target: -23,
    blurb: "Quieter broadcast-style level (approximation, not a certified EBU R128 measurement).",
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
 * (values unchanged, no limiter). Silence (no finite loudness) passes
 * through unboosted rather than amplifying nothing. The limiter runs
 * last so no normalized sample exceeds the -1 dB ceiling — which can
 * leave very peaky material a little under target, stated in the UI.
 */
export function normalizeChannels(
  input: Float32Array[],
  sampleRate: number,
  presetId: LoudnessPresetId,
): NormalizeResult {
  const preset = loudnessPreset(presetId);
  const before = analyzeAudio(input, sampleRate);
  if (preset.target === null || !Number.isFinite(before.loudnessApprox)) {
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
    preset.target - before.loudnessApprox,
    -MAX_LOUDNESS_GAIN_DB,
    MAX_LOUDNESS_GAIN_DB,
  );
  const gain = Math.pow(10, appliedGainDb / 20);
  const boosted = input.map((ch) => {
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) out[i] = ch[i]! * gain;
    return out;
  });
  const channels = applyLimiter(boosted, sampleRate, LIMITER_CEILING_DB);
  return {
    preset: preset.id,
    target: preset.target,
    before,
    after: analyzeAudio(channels, sampleRate),
    appliedGainDb,
    warning: largeGainWarning(appliedGainDb),
    channels,
  };
}

/** "-16.0 LUFS approx" / "—" for silence. */
export const formatLoudness = (v: number): string =>
  Number.isFinite(v) ? `${v.toFixed(1)} LUFS approx` : "—";

/** One honest line for export panels/toasts after a normalized export. */
export function loudnessSummary(report: LoudnessReport): string {
  if (report.target === null) return "Loudness: original level (no normalization).";
  const base = `Loudness ${formatLoudness(report.before.loudnessApprox)} → ${formatLoudness(report.after.loudnessApprox)} (target ${report.target}, peak ceiling ${LIMITER_CEILING_DB} dB).`;
  return report.warning
    ? `${base} Large boost (+${report.appliedGainDb.toFixed(1)} dB) — background noise comes up with the voice; Studio Sound can clean it first.`
    : base;
}
