import { analyzeAudio, applyLimiter, LIMITER_CEILING_DB } from "./enhance";

/**
 * Loudness match (Studio Sound): measure gated BS.1770 integrated
 * LUFS of two clips with the shared meter (`integratedLoudness` in
 * cleanup.ts — never a second LUFS implementation) and gain one
 * clip to the other's loudness through the -1 dB limiter.
 *
 * Honest limits: one static gain, so dynamics inside a clip don't
 * change; a peaky clip may land short of the target because the
 * limiter ceiling stops it — that shortfall is reported, not hidden
 * by crushing. Matching loudness is not matching perceived quality,
 * and very short clips measure less reliably.
 */

export type MatchDirection = "adjust-b" | "adjust-a";

export type ClipLoudness = {
  lufs: number;
  peakDb: number;
  seconds: number;
  measurable: boolean;
};

export type LoudnessMatchResult =
  | {
      ok: false;
      reason: "a-unmeasurable" | "b-unmeasurable" | "both-unmeasurable";
      a: ClipLoudness;
      b: ClipLoudness;
    }
  | {
      ok: true;
      direction: MatchDirection;
      /** Adjusted audio (the clip that was gained). */
      channels: Float32Array[];
      sampleRate: number;
      targetLufs: number;
      gainDb: number;
      gainCapped: boolean;
      reference: ClipLoudness;
      before: ClipLoudness;
      after: ClipLoudness;
      /** LU the result falls short of target (>0.5 = limiter/cap stopped it). */
      shortfallLu: number;
      matched: boolean;
    };

export const MAX_MATCH_GAIN_DB = 24;
export const MATCH_TOLERANCE_LU = 0.5;

export function measureClip(channels: Float32Array[], sampleRate: number): ClipLoudness {
  const stats = analyzeAudio(channels, sampleRate);
  const lufs = stats.loudnessLufs;
  return {
    lufs,
    peakDb: stats.peakDb,
    seconds: stats.seconds,
    measurable: Number.isFinite(lufs),
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function matchLoudness(
  aChannels: Float32Array[],
  aRate: number,
  bChannels: Float32Array[],
  bRate: number,
  direction: MatchDirection = "adjust-b",
): LoudnessMatchResult {
  const a = measureClip(aChannels, aRate);
  const b = measureClip(bChannels, bRate);
  if (!a.measurable || !b.measurable) {
    return {
      ok: false,
      reason: !a.measurable && !b.measurable ? "both-unmeasurable" : !a.measurable ? "a-unmeasurable" : "b-unmeasurable",
      a,
      b,
    };
  }

  const adjustB = direction === "adjust-b";
  const reference = adjustB ? a : b;
  const before = adjustB ? b : a;
  const input = adjustB ? bChannels : aChannels;
  const sampleRate = adjustB ? bRate : aRate;
  const targetLufs = reference.lufs;

  const wantedGainDb = targetLufs - before.lufs;
  const gainDb = clamp(wantedGainDb, -MAX_MATCH_GAIN_DB, MAX_MATCH_GAIN_DB);
  const gainCapped = Math.abs(gainDb - wantedGainDb) > 0.001;

  let channels: Float32Array[];
  if (Math.abs(gainDb) < 0.01 && before.peakDb <= LIMITER_CEILING_DB) {
    // Already matched and under the ceiling: exact copy, no limiter.
    channels = input.map((ch) => new Float32Array(ch));
  } else {
    const g = Math.pow(10, gainDb / 20);
    const scaled = input.map((ch) => {
      const out = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) out[i] = ch[i]! * g;
      return out;
    });
    channels = applyLimiter(scaled, sampleRate, LIMITER_CEILING_DB);
  }

  const after = measureClip(channels, sampleRate);
  const shortfallLu = targetLufs - after.lufs;
  return {
    ok: true,
    direction,
    channels,
    sampleRate,
    targetLufs,
    gainDb,
    gainCapped,
    reference,
    before,
    after,
    shortfallLu,
    matched: Math.abs(shortfallLu) <= MATCH_TOLERANCE_LU,
  };
}

export function formatLufs(lufs: number): string {
  return Number.isFinite(lufs) ? `${lufs.toFixed(1)} LUFS` : "too quiet to measure";
}

export function matchLabel(afterLufs: number): string {
  return `Loudness matched · ${formatLufs(afterLufs)}`;
}

export function matchFileName(name: string, ext: "wav" | "mp3"): string {
  const base = name.replace(/\.[^.]+$/, "") || "clip";
  return `${base}-loudness-matched.${ext}`;
}

export function matchSummary(result: LoudnessMatchResult): string {
  if (!result.ok) {
    const which =
      result.reason === "both-unmeasurable"
        ? "Both clips are"
        : result.reason === "a-unmeasurable"
          ? "Clip A is"
          : "Clip B is";
    return `${which} too quiet to measure — silent or below the loudness gate, so there is no honest level to match to.`;
  }
  const adjusted = result.direction === "adjust-b" ? "Clip B" : "Clip A";
  const reference = result.direction === "adjust-b" ? "clip A" : "clip B";
  const gain =
    Math.abs(result.gainDb) < 0.05
      ? "needed no gain"
      : `got ${result.gainDb >= 0 ? "+" : ""}${result.gainDb.toFixed(1)} dB`;
  const base = `${adjusted} ${gain}: ${formatLufs(result.before.lufs)} → ${formatLufs(result.after.lufs)}, matching ${reference} at ${formatLufs(result.targetLufs)}.`;
  if (result.matched) return base;
  if (result.gainCapped) {
    return `${base} It still falls ${Math.abs(result.shortfallLu).toFixed(1)} LU short — the clips differ by more than the ±${MAX_MATCH_GAIN_DB} dB gain limit, so one pass cannot close the gap.`;
  }
  return `${base} It falls ${result.shortfallLu.toFixed(1)} LU short — peaks hit the -1 dB limiter ceiling, and pushing further would squash the dynamics. Compress or de-clip the peaky clip first, then match again.`;
}
