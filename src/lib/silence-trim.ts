/**
 * Silence trimmer — tighten recordings by shortening long pauses.
 *
 * Pure, browser-local DSP on Float32Array channels: RMS windows are
 * classified silent below a threshold, gaps longer than a minimum are
 * shortened to a kept gap (half as padding on each side of the speech),
 * and the kept segments join with short crossfades so joins don't click.
 * Free, no credits, nothing leaves the device until Save.
 *
 * Honest limits: this is threshold-based, not speech-aware. Quiet speech,
 * breaths and soft word endings below the threshold can be cut, and music
 * beds (which are never truly silent, or dip between notes) are not a
 * good fit. Preview A/B before saving; the original is never overwritten.
 */

export type SilencePresetId = "gentle" | "standard" | "tight";

export type SilenceSettings = {
  preset: SilencePresetId | "custom";
  /** RMS window level (dBFS) below which audio counts as silence. */
  thresholdDb: number;
  /** Only gaps at least this long (seconds) are shortened. */
  minSilence: number;
  /** Interior gaps are shortened to this many seconds (half kept as
   * padding on each side of the neighbouring speech). Leading/trailing
   * silence keeps half of this. */
  keepGap: number;
};

export const SILENCE_PRESETS: Record<
  SilencePresetId,
  { label: string; blurb: string; settings: Omit<SilenceSettings, "preset"> }
> = {
  gentle: {
    label: "Gentle",
    blurb: "Only gaps over 1.2s, shortened to 0.4s. Safest for natural pacing.",
    settings: { thresholdDb: -50, minSilence: 1.2, keepGap: 0.4 },
  },
  standard: {
    label: "Standard",
    blurb: "Gaps over 0.7s shortened to 0.25s. Good default for narration.",
    settings: { thresholdDb: -45, minSilence: 0.7, keepGap: 0.25 },
  },
  tight: {
    label: "Tight",
    blurb: "Gaps over 0.4s shortened to 0.12s. Punchy — preview for cut breaths.",
    settings: { thresholdDb: -40, minSilence: 0.4, keepGap: 0.12 },
  },
};

export function silencePresetSettings(id: SilencePresetId): SilenceSettings {
  return { preset: id, ...SILENCE_PRESETS[id].settings };
}

/** Crossfade at each join, seconds — long enough to avoid clicks. */
export const JOIN_CROSSFADE_SECONDS = 0.005;
/** Analysis window, seconds. */
export const SILENCE_WINDOW_SECONDS = 0.01;

export type SilenceGap = {
  /** Silent run in the original, seconds. */
  start: number;
  end: number;
  seconds: number;
  /** Range actually removed from the original, seconds. */
  removeStart: number;
  removeEnd: number;
  /** Seconds this gap contributes to the time saved. */
  saved: number;
  edge: "leading" | "interior" | "trailing";
};

export type SilencePlan = {
  gaps: SilenceGap[];
  originalSeconds: number;
  /** Estimated duration after trimming, including join crossfades. */
  trimmedSeconds: number;
  totalSaved: number;
  /** Whole clip sits below the threshold — trimming would leave nothing
   * meaningful, so the plan is identity and the UI warns instead. */
  allSilent: boolean;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function sanitizeSilenceSettings(s: SilenceSettings): SilenceSettings {
  return {
    preset: s.preset,
    thresholdDb: clamp(Number.isFinite(s.thresholdDb) ? s.thresholdDb : -45, -70, -20),
    minSilence: clamp(Number.isFinite(s.minSilence) ? s.minSilence : 0.7, 0.1, 5),
    keepGap: clamp(Number.isFinite(s.keepGap) ? s.keepGap : 0.25, 0.02, 2),
  };
}

/** RMS level per analysis window across all channels, dBFS. */
export function windowLevelsDb(channels: Float32Array[], sampleRate: number): number[] {
  const length = channels[0]?.length ?? 0;
  if (!length || !sampleRate) return [];
  const win = Math.max(1, Math.round(SILENCE_WINDOW_SECONDS * sampleRate));
  const levels: number[] = [];
  for (let start = 0; start < length; start += win) {
    const end = Math.min(length, start + win);
    let sum = 0;
    let count = 0;
    for (const ch of channels) {
      for (let i = start; i < end; i++) {
        const v = ch[i] ?? 0;
        sum += v * v;
        count++;
      }
    }
    const rms = count ? Math.sqrt(sum / count) : 0;
    levels.push(rms > 0 ? 20 * Math.log10(rms) : -Infinity);
  }
  return levels;
}

export function planSilenceTrim(
  channels: Float32Array[],
  sampleRate: number,
  rawSettings: SilenceSettings,
): SilencePlan {
  const settings = sanitizeSilenceSettings(rawSettings);
  const length = channels[0]?.length ?? 0;
  const originalSeconds = sampleRate ? length / sampleRate : 0;
  const empty: SilencePlan = {
    gaps: [],
    originalSeconds,
    trimmedSeconds: originalSeconds,
    totalSaved: 0,
    allSilent: false,
  };
  if (!length || !sampleRate) return empty;

  const levels = windowLevelsDb(channels, sampleRate);
  const winSeconds = SILENCE_WINDOW_SECONDS;
  const silent = levels.map((db) => db < settings.thresholdDb);
  if (silent.every(Boolean)) return { ...empty, allSilent: true };

  const padding = settings.keepGap / 2;
  const gaps: SilenceGap[] = [];
  let runStart: number | null = null;
  for (let i = 0; i <= silent.length; i++) {
    const isSilent = i < silent.length && silent[i];
    if (isSilent && runStart === null) runStart = i;
    if (!isSilent && runStart !== null) {
      const start = runStart * winSeconds;
      const end = Math.min(originalSeconds, i * winSeconds);
      const seconds = end - start;
      if (seconds >= settings.minSilence) {
        const edge: SilenceGap["edge"] =
          runStart === 0 ? "leading" : i >= silent.length ? "trailing" : "interior";
        let removeStart: number;
        let removeEnd: number;
        if (edge === "leading") {
          removeStart = 0;
          removeEnd = Math.max(0, end - padding);
        } else if (edge === "trailing") {
          removeStart = Math.min(originalSeconds, start + padding);
          removeEnd = originalSeconds;
        } else {
          removeStart = start + padding;
          removeEnd = end - padding;
        }
        const saved = Math.max(0, removeEnd - removeStart);
        if (saved > 0.01) gaps.push({ start, end, seconds, removeStart, removeEnd, saved, edge });
      }
      runStart = null;
    }
  }

  const removed = gaps.reduce((a, g) => a + g.saved, 0);
  // Each interior join overlaps by the crossfade, shortening a touch more.
  const joins = gaps.filter((g) => g.edge === "interior").length;
  const totalSaved = removed + joins * JOIN_CROSSFADE_SECONDS;
  return {
    gaps,
    originalSeconds,
    trimmedSeconds: Math.max(0, originalSeconds - totalSaved),
    totalSaved,
    allSilent: false,
  };
}

/**
 * Render the trimmed audio. Kept segments join with an equal-power
 * crossfade of JOIN_CROSSFADE_SECONDS (overlap-add), so total length is
 * kept samples minus one fade per interior join. No gaps (or an
 * all-silent plan) returns an exact copy — identity, never a surprise.
 */
export function renderSilenceTrim(
  channels: Float32Array[],
  sampleRate: number,
  plan: SilencePlan,
): Float32Array[] {
  const length = channels[0]?.length ?? 0;
  if (!length || !sampleRate || plan.allSilent || !plan.gaps.length) {
    return channels.map((ch) => ch.slice());
  }
  // Kept ranges in samples, between the removed ranges.
  const kept: Array<[number, number]> = [];
  let cursor = 0;
  for (const gap of plan.gaps) {
    const rs = Math.round(gap.removeStart * sampleRate);
    const re = Math.round(gap.removeEnd * sampleRate);
    if (rs > cursor) kept.push([cursor, Math.min(rs, length)]);
    cursor = Math.max(cursor, re);
  }
  if (cursor < length) kept.push([cursor, length]);
  if (!kept.length) return channels.map((ch) => ch.slice());

  const fade = Math.round(JOIN_CROSSFADE_SECONDS * sampleRate);
  const keptSamples = kept.reduce((a, [s, e]) => a + (e - s), 0);
  const joins = kept.length - 1;
  const outLength = Math.max(1, keptSamples - joins * fade);
  return channels.map((ch) => {
    const out = new Float32Array(outLength);
    let pos = 0;
    kept.forEach(([s, e], idx) => {
      const segLen = e - s;
      if (idx === 0) {
        out.set(ch.subarray(s, e), 0);
        pos = segLen;
        return;
      }
      // Overlap the head of this segment with the tail already written.
      const overlap = Math.min(fade, segLen, pos);
      for (let i = 0; i < overlap; i++) {
        const t = overlap === 1 ? 1 : i / (overlap - 1);
        const fadeOut = Math.cos((t * Math.PI) / 2);
        const fadeIn = Math.sin((t * Math.PI) / 2);
        out[pos - overlap + i] =
          (out[pos - overlap + i] ?? 0) * fadeOut + (ch[s + i] ?? 0) * fadeIn;
      }
      const rest = segLen - overlap;
      if (rest > 0) out.set(ch.subarray(s + overlap, e), pos);
      pos += rest;
    });
    return out.subarray(0, Math.min(pos, outLength)).slice();
  });
}

export const silenceTrimmedLabel = (presetLabel: string) => `Silence-trimmed · ${presetLabel}`;

export function silenceTrimmedFileName(
  sourceName: string,
  presetLabel: string,
  ext: string,
): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  return `${base} - silence-trimmed ${presetLabel.toLowerCase()}.${ext}`;
}

export const formatTrimSeconds = (v: number) => (v < 10 ? `${v.toFixed(1)}s` : `${Math.round(v)}s`);
