import { integratedLoudness } from "./cleanup";
import { applyLimiter } from "./enhance";

/**
 * Audio joiner / merger (Studio Sound panel): combine clips end to
 * end with a silence gap or an equal-power crossfade at each join.
 * Pure logic/DSP, free and browser-local. Mixed sample rates are
 * resampled (linear interpolation) to the highest rate present and
 * mono clips are duplicated when any clip is stereo, so the output
 * is one consistent stream — stated in the UI. Optional loudness
 * match measures each clip's integrated LUFS (BS.1770, cleanup.ts)
 * and gains it toward a common target before joining; the joined
 * render passes Studio Sound's -1 dB limiter unless it is a single
 * untouched clip (exact identity copy).
 */

export type JoinClip = {
  name: string;
  channels: Float32Array[];
  sampleRate: number;
};

export type JoinMode = "gap" | "crossfade";

export type JoinPoint = {
  mode: JoinMode;
  /** Gap silence, or crossfade overlap, in seconds. */
  seconds: number;
};

export type JoinSettings = {
  /** Global default applied to every join unless overridden per join. */
  defaultJoin: JoinPoint;
  loudnessMatch: boolean;
  targetLufs: number;
};

export const MIN_GAP_SECONDS = 0;
export const MAX_GAP_SECONDS = 10;
export const MIN_CROSSFADE_SECONDS = 0;
export const MAX_CROSSFADE_SECONDS = 5;
export const MIN_TARGET_LUFS = -30;
export const MAX_TARGET_LUFS = -8;
export const MAX_JOIN_CLIPS = 50;
/** Loudness-match gain is clamped so a near-silent clip isn't blasted. */
export const MAX_MATCH_GAIN_DB = 24;

export const DEFAULT_JOIN_SETTINGS: JoinSettings = {
  defaultJoin: { mode: "gap", seconds: 0.5 },
  loudnessMatch: false,
  targetLufs: -16,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

export function sanitizeJoinPoint(raw: Partial<JoinPoint> | null | undefined): JoinPoint {
  const mode: JoinMode = raw?.mode === "crossfade" ? "crossfade" : "gap";
  const max = mode === "crossfade" ? MAX_CROSSFADE_SECONDS : MAX_GAP_SECONDS;
  const seconds = clamp(finite(raw?.seconds, DEFAULT_JOIN_SETTINGS.defaultJoin.seconds), 0, max);
  return { mode, seconds: Math.round(seconds * 100) / 100 };
}

export function sanitizeJoinSettings(raw: Partial<JoinSettings> | null | undefined): JoinSettings {
  return {
    defaultJoin: sanitizeJoinPoint(raw?.defaultJoin),
    loudnessMatch: raw?.loudnessMatch === true,
    targetLufs: clamp(
      finite(raw?.targetLufs, DEFAULT_JOIN_SETTINGS.targetLufs),
      MIN_TARGET_LUFS,
      MAX_TARGET_LUFS,
    ),
  };
}

/** Effective join points for n clips: per-join overrides over the default. */
export function effectiveJoins(
  clipCount: number,
  settings: JoinSettings,
  overrides: (JoinPoint | null | undefined)[] = [],
): JoinPoint[] {
  const clean = sanitizeJoinSettings(settings);
  return Array.from({ length: Math.max(0, clipCount - 1) }, (_, i) =>
    overrides[i] ? sanitizeJoinPoint(overrides[i]) : clean.defaultJoin,
  );
}

export const clipSeconds = (clip: JoinClip): number =>
  clip.sampleRate > 0 ? (clip.channels[0]?.length ?? 0) / clip.sampleRate : 0;

/** Crossfade overlap actually used: never longer than either neighbour. */
export function crossfadeOverlap(
  join: JoinPoint,
  prevSeconds: number,
  nextSeconds: number,
): number {
  if (join.mode !== "crossfade") return 0;
  return clamp(join.seconds, 0, Math.min(prevSeconds, nextSeconds));
}

/** Exact joined duration: clips + gaps − crossfade overlaps. */
export function joinedSeconds(clips: JoinClip[], joins: JoinPoint[]): number {
  if (!clips.length) return 0;
  let total = clips.reduce((sum, c) => sum + clipSeconds(c), 0);
  joins.forEach((join, i) => {
    const prev = clips[i];
    const next = clips[i + 1];
    if (!prev || !next) return;
    total +=
      join.mode === "gap"
        ? join.seconds
        : -crossfadeOverlap(join, clipSeconds(prev), clipSeconds(next));
  });
  return Math.max(0, total);
}

/** Move one item in a list (reorder); out-of-range moves are no-ops. */
export function moveClip<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to)
    return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** Gain (dB) to bring a clip to the target loudness, clamped; silence = 0. */
export function loudnessGainDb(clipLufs: number, targetLufs: number): number {
  if (!Number.isFinite(clipLufs)) return 0;
  return clamp(targetLufs - clipLufs, -MAX_MATCH_GAIN_DB, MAX_MATCH_GAIN_DB);
}

export function joinedLabel(clipCount: number): string {
  return `Joined · ${clipCount} clip${clipCount === 1 ? "" : "s"}`;
}

export function joinedFileName(clipCount: number, ext: string): string {
  return `joined-${clipCount}-clips.${ext}`;
}

export function joinSummary(clips: JoinClip[], joins: JoinPoint[], settings: JoinSettings): string {
  const clean = sanitizeJoinSettings(settings);
  const joinsText = joins.length
    ? joins
        .map((j) => (j.mode === "gap" ? `${j.seconds}s gap` : `${j.seconds}s crossfade`))
        .join(", ")
    : "single clip";
  const match = clean.loudnessMatch ? `, loudness matched to ${clean.targetLufs} LUFS` : "";
  return `${clips.length} clips joined (${joinsText}${match})`;
}

/** Linear-interpolation resample of one channel. */
export function resampleChannel(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate || !input.length) return input.slice();
  const outLength = Math.max(1, Math.round((input.length * toRate) / fromRate));
  const out = new Float32Array(outLength);
  const step = fromRate / toRate;
  for (let i = 0; i < outLength; i++) {
    const pos = i * step;
    const lo = Math.floor(pos);
    const hi = Math.min(input.length - 1, lo + 1);
    const frac = pos - lo;
    out[i] = input[lo]! * (1 - frac) + input[hi]! * frac;
  }
  return out;
}

export type JoinResult = {
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
  /** Per-clip loudness-match gain applied, dB (0 when match is off). */
  gainsDb: number[];
  /** Per-clip measured integrated LUFS before matching. */
  clipLufs: number[];
};

export function renderJoined(
  clips: JoinClip[],
  joins: JoinPoint[],
  settings: JoinSettings,
): JoinResult {
  const clean = sanitizeJoinSettings(settings);
  const usable = clips.filter((c) => c.channels.length && (c.channels[0]?.length ?? 0) > 0);
  if (!usable.length)
    return {
      channels: [new Float32Array(0)],
      sampleRate: 44100,
      seconds: 0,
      gainsDb: [],
      clipLufs: [],
    };

  const sampleRate = Math.max(...usable.map((c) => c.sampleRate));
  const channelCount = Math.min(2, Math.max(...usable.map((c) => c.channels.length)));

  const clipLufs = usable.map((c) => integratedLoudness(c.channels, c.sampleRate));
  const gainsDb = usable.map((_, i) =>
    clean.loudnessMatch ? loudnessGainDb(clipLufs[i]!, clean.targetLufs) : 0,
  );

  // A single untouched clip is an exact identity copy.
  if (usable.length === 1 && !clean.loudnessMatch) {
    const only = usable[0]!;
    return {
      channels: only.channels.map((ch) => ch.slice()),
      sampleRate: only.sampleRate,
      seconds: clipSeconds(only),
      gainsDb,
      clipLufs,
    };
  }

  // Normalize every clip to the output rate/channel count, with gain.
  const prepared = usable.map((clip, i) => {
    const gain = Math.pow(10, gainsDb[i]! / 20);
    return Array.from({ length: channelCount }, (_, ch) => {
      const source = clip.channels[Math.min(ch, clip.channels.length - 1)]!;
      const resampled = resampleChannel(source, clip.sampleRate, sampleRate);
      if (gain !== 1) for (let s = 0; s < resampled.length; s++) resampled[s]! *= gain;
      return resampled;
    });
  });

  const totalSamples = Math.round(joinedSeconds(usable, joins) * sampleRate);
  const out = Array.from({ length: channelCount }, () => new Float32Array(totalSamples));

  let cursor = 0; // sample position where the next clip starts
  prepared.forEach((channels, i) => {
    const length = channels[0]!.length;
    const joinBefore = i > 0 ? joins[i - 1] : undefined;
    let overlap = 0;
    if (joinBefore?.mode === "crossfade") {
      overlap = Math.round(
        crossfadeOverlap(joinBefore, clipSeconds(usable[i - 1]!), clipSeconds(usable[i]!)) *
          sampleRate,
      );
      cursor -= overlap;
    }
    for (let ch = 0; ch < channelCount; ch++) {
      const src = channels[ch]!;
      const dst = out[ch]!;
      for (let s = 0; s < length; s++) {
        const at = cursor + s;
        if (at < 0 || at >= totalSamples) continue;
        if (overlap > 0 && s < overlap) {
          // Equal-power crossfade: outgoing tail is already in dst.
          const t = (s + 0.5) / overlap;
          dst[at] = dst[at]! * Math.cos((t * Math.PI) / 2) + src[s]! * Math.sin((t * Math.PI) / 2);
        } else {
          dst[at] = src[s]!;
        }
      }
    }
    cursor += length;
    const joinAfter = joins[i];
    if (joinAfter?.mode === "gap") cursor += Math.round(joinAfter.seconds * sampleRate);
  });

  const limited = applyLimiter(out, sampleRate);
  return {
    channels: limited,
    sampleRate,
    seconds: totalSamples / sampleRate,
    gainsDb,
    clipLufs,
  };
}
