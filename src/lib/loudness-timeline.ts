/**
 * Loudness timeline & true-peak meter — pure analysis for the Studio
 * Sound panel. Reuses the one BS.1770 implementation in cleanup.ts
 * (K-weighting coefficients + gated integrated loudness); this module
 * adds momentary (400 ms) and short-term (3 s) loudness over time,
 * a loudness-range (LRA) estimate from the short-term distribution,
 * and a true-peak ESTIMATE from 4x cubic-interpolation oversampling.
 * The true-peak figure is an estimate, not a certified meter — a
 * proper BS.1770 true-peak meter uses a specified oversampling
 * filter; cubic interpolation catches most intersample overshoot but
 * can read a little low on pathological signals. Free/browser-local.
 */

import { integratedLoudness, kWeightingCoefficients } from "./cleanup";

export const HOP_SECONDS = 0.1;
export const MOMENTARY_SECONDS = 0.4;
export const SHORT_TERM_SECONDS = 3;
/** Graph/CSV floor — values below this plot at the bottom. */
export const TIMELINE_FLOOR_LUFS = -60;
export const TIMELINE_CEILING_LUFS = 0;

export type LoudnessPoint = {
  /** Centre of the measurement window, seconds. */
  time: number;
  momentary: number; // LUFS, may be -Infinity
  shortTerm: number; // LUFS, may be -Infinity
};

export type LoudnessTimeline = {
  points: LoudnessPoint[];
  duration: number;
  integrated: number; // gated LUFS, may be -Infinity
  /** Loudness range estimate (LU), null when too quiet/short. */
  lra: number | null;
  momentaryMax: number;
  shortTermMax: number;
  samplePeakDb: number;
  /** Estimated true peak (dBTP, 4x cubic oversampling). */
  truePeakDb: number;
  /** Sample peak minus overall RMS, dB; null for silence. */
  crestDb: number | null;
};

const energyToLufs = (meanEnergy: number): number =>
  meanEnergy > 0 ? -0.691 + 10 * Math.log10(meanEnergy) : -Infinity;

/**
 * K-weighted energy summed into 100 ms hop bins (streaming, bounded
 * memory — one Float64 per hop, ~9,000 for 15 minutes). Channel
 * weights match integratedLoudness: LFE excluded, surrounds 1.41.
 */
function hopEnergies(channels: Float32Array[], sr: number): Float64Array {
  const n = channels[0]?.length ?? 0;
  const hop = Math.max(1, Math.round(sr * HOP_SECONDS));
  const bins = Math.max(1, Math.ceil(n / hop));
  const out = new Float64Array(bins);
  const c = kWeightingCoefficients(sr);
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
      out[Math.min(bins - 1, Math.floor(i / hop))]! += w * z * z;
    }
  });
  return out;
}

/** Sliding-window LUFS from hop energies; window in hops. */
function windowLufs(hops: Float64Array, hopSamples: number, windowHops: number): number[] {
  const bins = hops.length;
  const prefix = new Float64Array(bins + 1);
  for (let i = 0; i < bins; i++) prefix[i + 1] = prefix[i]! + hops[i]!;
  const out: number[] = [];
  if (bins <= windowHops) {
    // Whole clip shorter than the window: one value over everything.
    out.push(energyToLufs(prefix[bins]! / Math.max(1, bins * hopSamples)));
    return out;
  }
  for (let start = 0; start + windowHops <= bins; start++) {
    const e = (prefix[start + windowHops]! - prefix[start]!) / (windowHops * hopSamples);
    out.push(energyToLufs(e));
  }
  return out;
}

/**
 * LRA estimate (EBU Tech 3342 shape): short-term values above the
 * -70 LUFS absolute gate and above integrated - 20 LU relative gate,
 * 95th minus 10th percentile. Null when nothing passes the gates.
 */
export function loudnessRange(shortTerm: number[], integrated: number): number | null {
  const gated = shortTerm.filter(
    (v) => Number.isFinite(v) && v >= -70 && (!Number.isFinite(integrated) || v >= integrated - 20),
  );
  if (gated.length < 2) return null;
  const sorted = [...gated].sort((a, b) => a - b);
  const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
  return Math.max(0, pct(0.95) - pct(0.1));
}

/**
 * Estimated true peak (linear) via 4x Catmull-Rom cubic interpolation
 * between samples. Only intervals whose endpoints exceed 70% of the
 * sample peak are interpolated (cubic overshoot beyond that bound
 * cannot beat the sample peak by a meaningful margin), which keeps
 * long clips fast. Always >= sample peak.
 */
export function estimateTruePeak(channels: Float32Array[]): number {
  let samplePeak = 0;
  for (const ch of channels)
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i] ?? 0);
      if (a > samplePeak) samplePeak = a;
    }
  if (samplePeak === 0) return 0;
  let best = samplePeak;
  const threshold = samplePeak * 0.7;
  for (const ch of channels) {
    const n = ch.length;
    for (let i = 0; i + 1 < n; i++) {
      const p1 = ch[i] ?? 0;
      const p2 = ch[i + 1] ?? 0;
      if (Math.max(Math.abs(p1), Math.abs(p2)) < threshold) continue;
      const p0 = i > 0 ? (ch[i - 1] ?? 0) : p1;
      const p3 = i + 2 < n ? (ch[i + 2] ?? 0) : p2;
      for (const t of [0.25, 0.5, 0.75]) {
        const t2 = t * t;
        const t3 = t2 * t;
        const v =
          0.5 *
          (2 * p1 +
            (-p0 + p2) * t +
            (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
            (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
        const a = Math.abs(v);
        if (a > best) best = a;
      }
    }
  }
  return best;
}

export function analyzeLoudnessTimeline(
  channels: Float32Array[],
  sampleRate: number,
): LoudnessTimeline | null {
  const n = channels[0]?.length ?? 0;
  if (!channels.length || n === 0 || !(sampleRate > 0)) return null;
  const duration = n / sampleRate;
  const hopSamples = Math.max(1, Math.round(sampleRate * HOP_SECONDS));
  const hops = hopEnergies(channels, sampleRate);
  const momentaryHops = Math.max(1, Math.round(MOMENTARY_SECONDS / HOP_SECONDS));
  const shortTermHops = Math.max(1, Math.round(SHORT_TERM_SECONDS / HOP_SECONDS));
  const momentary = windowLufs(hops, hopSamples, momentaryHops);
  const shortTerm = windowLufs(hops, hopSamples, shortTermHops);
  // Align both series on the short-term grid (the longer window ends
  // later); momentary index for a short-term window ending at hop e
  // is the momentary window ending at the same hop.
  const points: LoudnessPoint[] = shortTerm.map((st, i) => {
    const endHop = Math.min(hops.length, i + shortTermHops);
    const mIdx = Math.min(momentary.length - 1, Math.max(0, endHop - momentaryHops));
    return {
      time: Math.min(duration, (endHop - shortTermHops / 2) * HOP_SECONDS),
      momentary: momentary[mIdx] ?? -Infinity,
      shortTerm: st,
    };
  });
  const integrated = integratedLoudness(channels, sampleRate);
  let samplePeak = 0;
  let sumSquares = 0;
  let count = 0;
  for (const ch of channels)
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i] ?? 0;
      const a = Math.abs(v);
      if (a > samplePeak) samplePeak = a;
      sumSquares += v * v;
      count++;
    }
  const rms = count ? Math.sqrt(sumSquares / count) : 0;
  const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
  const finiteMax = (xs: number[]) => {
    const f = xs.filter(Number.isFinite);
    return f.length ? Math.max(...f) : -Infinity;
  };
  return {
    points,
    duration,
    integrated,
    lra: loudnessRange(shortTerm, integrated),
    momentaryMax: finiteMax(momentary),
    shortTermMax: finiteMax(shortTerm),
    samplePeakDb: toDb(samplePeak),
    truePeakDb: toDb(estimateTruePeak(channels)),
    crestDb: samplePeak > 0 && rms > 0 ? toDb(samplePeak) - toDb(rms) : null,
  };
}

export type LoudnessTarget = { id: string; label: string; lufs: number };

export const LOUDNESS_TARGETS: LoudnessTarget[] = [
  { id: "streaming", label: "YouTube / TikTok / Reels", lufs: -14 },
  { id: "podcast", label: "Podcast", lufs: -16 },
  { id: "broadcast", label: "Broadcast-ish", lufs: -23 },
];

/** True-peak ceiling platforms expect alongside the loudness target. */
export const TRUE_PEAK_CEILING_DB = -1;

export type TargetVerdict = {
  status: "pass" | "quiet" | "loud" | "peak" | "silent";
  message: string;
};

/**
 * Pass = integrated within ±1 LU of target and estimated true peak
 * at or under -1 dBTP. Louder than target is not a failure on
 * streaming (platforms turn it down) but is reported plainly.
 */
export function targetVerdict(t: LoudnessTimeline, target: LoudnessTarget): TargetVerdict {
  if (!Number.isFinite(t.integrated))
    return { status: "silent", message: "No measurable loudness — the recording is silent." };
  const diff = t.integrated - target.lufs;
  if (t.truePeakDb > TRUE_PEAK_CEILING_DB)
    return {
      status: "peak",
      message: `Estimated true peak ${t.truePeakDb.toFixed(1)} dBTP is over the ${TRUE_PEAK_CEILING_DB} dBTP ceiling — intersample peaks can clip on playback or encoding. Lower the level or limit before export.`,
    };
  if (Math.abs(diff) <= 1)
    return {
      status: "pass",
      message: `On target for ${target.label}: ${t.integrated.toFixed(1)} LUFS vs ${target.lufs} LUFS, true peak under ${TRUE_PEAK_CEILING_DB} dBTP.`,
    };
  if (diff < 0)
    return {
      status: "quiet",
      message: `${Math.abs(diff).toFixed(1)} LU quieter than the ${target.label} target (${target.lufs} LUFS) — it will sound quiet next to other uploads. Normalize on export or in Studio Sound.`,
    };
  return {
    status: "loud",
    message: `${diff.toFixed(1)} LU louder than the ${target.label} target (${target.lufs} LUFS) — platforms will turn it down, so the extra loudness buys nothing and can sound squashed.`,
  };
}

/** CSV: time_s,momentary_lufs,short_term_lufs (blank = below floor). */
export function loudnessCsv(t: LoudnessTimeline): string {
  const fmt = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : "");
  const lines = ["time_s,momentary_lufs,short_term_lufs"];
  for (const p of t.points)
    lines.push(`${p.time.toFixed(2)},${fmt(p.momentary)},${fmt(p.shortTerm)}`);
  return lines.join("\n") + "\n";
}

export function loudnessFileName(sourceName: string, ext: "csv" | "png"): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  return `${base}-loudness.${ext}`;
}

export function loudnessSummary(t: LoudnessTimeline): string {
  const fmt = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} LUFS` : "—");
  return `Integrated ${fmt(t.integrated)}, short-term max ${fmt(t.shortTermMax)}, LRA ${t.lra === null ? "—" : `${t.lra.toFixed(1)} LU`}, estimated true peak ${Number.isFinite(t.truePeakDb) ? `${t.truePeakDb.toFixed(1)} dBTP` : "—"}.`;
}
