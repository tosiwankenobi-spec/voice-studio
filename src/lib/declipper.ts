/**
 * De-clipper / clip repair (Studio Sound) — pure DSP, free and
 * browser-local. Detects flat-topped runs at/near full scale and
 * rebuilds those spans with cubic Hermite interpolation between the
 * unclipped shoulders, so peaks round off again instead of buzzing.
 *
 * Honest limits: this is an estimate, not recovery. The original
 * waveform above the clip point is gone; interpolation guesses a
 * plausible curve from the shoulders. Light clipping repairs well,
 * severe/long flat tops stay distorted — re-recording quieter is
 * the real fix. Not AI.
 */
import { applyLimiter } from "./enhance";

export type DeclipSettings = {
  enabled: boolean;
  /** 0..100 — how fully the interpolated curve replaces flat tops. */
  strength: number;
  /** Detection threshold in dBFS, -6..0. Samples at/above count. */
  thresholdDb: number;
  /** Turn the whole render down so rebuilt peaks have room. */
  headroom: boolean;
  headroomDb: number;
};

export const MIN_STRENGTH = 0;
export const MAX_STRENGTH = 100;
export const MIN_THRESHOLD_DB = -6;
export const MAX_THRESHOLD_DB = 0;
export const MIN_HEADROOM_DB = 0;
export const MAX_HEADROOM_DB = 12;

export const DEFAULT_DECLIP: DeclipSettings = {
  enabled: true,
  strength: 70,
  thresholdDb: -0.5,
  headroom: true,
  headroomDb: 3,
};

export const DECLIP_PRESETS: {
  id: string;
  name: string;
  blurb: string;
  settings: Omit<DeclipSettings, "enabled">;
}[] = [
  {
    id: "gentle",
    name: "Gentle",
    blurb: "Light touch for occasional hot peaks — half-strength rebuild, 2 dB headroom.",
    settings: { strength: 50, thresholdDb: -0.3, headroom: true, headroomDb: 2 },
  },
  {
    id: "standard",
    name: "Standard",
    blurb: "Default repair for audible clipping — strong rebuild with 3 dB of headroom.",
    settings: { strength: 70, thresholdDb: -0.5, headroom: true, headroomDb: 3 },
  },
  {
    id: "strong",
    name: "Strong",
    blurb: "Full rebuild and a lower detection threshold for badly squashed audio, 6 dB headroom.",
    settings: { strength: 100, thresholdDb: -1.5, headroom: true, headroomDb: 6 },
  },
];

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

export function sanitizeDeclip(s: Partial<DeclipSettings> | null | undefined): DeclipSettings {
  const d = DEFAULT_DECLIP;
  if (!s || typeof s !== "object") return { ...d };
  return {
    enabled: s.enabled !== false,
    strength: Math.round(clamp(s.strength ?? d.strength, MIN_STRENGTH, MAX_STRENGTH)),
    thresholdDb:
      Math.round(clamp(s.thresholdDb ?? d.thresholdDb, MIN_THRESHOLD_DB, MAX_THRESHOLD_DB) * 10) /
      10,
    headroom: s.headroom !== false,
    headroomDb:
      Math.round(clamp(s.headroomDb ?? d.headroomDb, MIN_HEADROOM_DB, MAX_HEADROOM_DB) * 2) / 2,
  };
}

export function declipPresetId(s: DeclipSettings): string {
  const clean = sanitizeDeclip(s);
  for (const p of DECLIP_PRESETS) {
    const t = p.settings;
    if (
      clean.strength === t.strength &&
      clean.thresholdDb === t.thresholdDb &&
      clean.headroom === t.headroom &&
      clean.headroomDb === t.headroomDb
    )
      return p.id;
  }
  return "custom";
}

export const thresholdLinear = (thresholdDb: number) => Math.pow(10, thresholdDb / 20);

export type ClipRun = { channel: number; start: number; end: number; sign: 1 | -1 };

/**
 * Flat-top runs: consecutive same-sign samples at/above threshold,
 * at least 2 long (a lone full-scale sample is a peak, not proof of
 * clipping). Runs separated by 1 sample merge — codecs wobble.
 */
export function detectClipRuns(channels: Float32Array[], thresholdDb: number): ClipRun[] {
  const thr = thresholdLinear(clamp(thresholdDb, MIN_THRESHOLD_DB, MAX_THRESHOLD_DB));
  const runs: ClipRun[] = [];
  channels.forEach((ch, channel) => {
    let start = -1;
    let sign: 1 | -1 = 1;
    const flush = (end: number) => {
      if (start >= 0 && end - start >= 2) runs.push({ channel, start, end, sign });
      start = -1;
    };
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i]!;
      const hot = Math.abs(v) >= thr;
      const s: 1 | -1 = v < 0 ? -1 : 1;
      if (hot && start >= 0 && s === sign) continue;
      if (hot && start < 0) {
        start = i;
        sign = s;
        continue;
      }
      if (start >= 0) {
        // One-sample dip inside a flat top (codec wobble) — keep going
        // if the next sample is hot with the same sign.
        const next = ch[i + 1];
        if (!hot && next !== undefined && Math.abs(next) >= thr && (next < 0 ? -1 : 1) === sign)
          continue;
        flush(i);
        if (hot) {
          start = i;
          sign = s;
        }
      }
    }
    flush(ch.length);
  });
  return runs;
}

export type DeclipAnalysis = {
  runs: ClipRun[];
  runCount: number;
  clippedSamples: number;
  clippedPercent: number;
  longestRunMs: number;
  peakDb: number;
  severity: "none" | "light" | "moderate" | "severe";
  /** Merged [startSec,endSec] spans across channels, for markers. */
  spans: { start: number; end: number }[];
};

export function analyzeClipping(
  channels: Float32Array[],
  sampleRate: number,
  thresholdDb: number,
): DeclipAnalysis {
  const runs = detectClipRuns(channels, thresholdDb);
  const total = channels.reduce((n, c) => n + c.length, 0);
  let clipped = 0;
  let longest = 0;
  for (const r of runs) {
    clipped += r.end - r.start;
    longest = Math.max(longest, r.end - r.start);
  }
  let peak = 0;
  for (const ch of channels)
    for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]!));
  const percent = total ? (clipped / total) * 100 : 0;
  const longestMs = sampleRate > 0 ? (longest / sampleRate) * 1000 : 0;
  const severity: DeclipAnalysis["severity"] =
    runs.length === 0
      ? "none"
      : percent < 0.1 && longestMs < 1
        ? "light"
        : percent < 1 && longestMs < 5
          ? "moderate"
          : "severe";
  const spans: { start: number; end: number }[] = [];
  if (sampleRate > 0) {
    const sorted = runs
      .map((r) => ({ start: r.start / sampleRate, end: r.end / sampleRate }))
      .sort((a, b) => a.start - b.start);
    for (const s of sorted) {
      const last = spans[spans.length - 1];
      if (last && s.start <= last.end + 0.001) last.end = Math.max(last.end, s.end);
      else spans.push({ ...s });
    }
  }
  return {
    runs,
    runCount: runs.length,
    clippedSamples: clipped,
    clippedPercent: percent,
    longestRunMs: longestMs,
    peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
    severity,
    spans: spans.slice(0, 2000),
  };
}

export const isDeclipIdentity = (s: DeclipSettings) => {
  const c = sanitizeDeclip(s);
  return !c.enabled || (c.strength === 0 && (!c.headroom || c.headroomDb === 0));
};

/**
 * Cubic Hermite span between shoulder anchors a (just before the run)
 * and b (just after). Slopes come from samples a context-window out,
 * scaled to the span, which is what lets the curve overshoot the
 * flat top into a rounded peak. Overshoot is capped so a pathological
 * span can't explode.
 */
function repairRun(ch: Float32Array, out: Float32Array, run: ClipRun, strength: number) {
  const n = ch.length;
  const a = run.start - 1;
  const b = run.end;
  const span = b - a;
  if (span < 2) return;
  const ya = a >= 0 ? ch[a]! : ch[run.start]!;
  const yb = b < n ? ch[b]! : ch[run.end - 1]!;
  const ctx = Math.max(2, Math.min(64, span));
  const slopeAt = (idx: number, dir: 1 | -1) => {
    const i0 = Math.min(n - 1, Math.max(0, idx));
    const i1 = Math.min(n - 1, Math.max(0, idx + dir * ctx));
    if (i1 === i0) return 0;
    return (ch[i1]! - ch[i0]!) / (i1 - i0);
  };
  // Entering slope measured backwards from a, leaving slope forwards
  // from b; Hermite tangents are per-unit-t, so scale by span.
  const ma = slopeAt(a, -1) * span;
  const mb = slopeAt(b, 1) * span;
  const cap = Math.max(Math.abs(ya), Math.abs(yb)) * 1.8 + 0.05;
  for (let i = run.start; i < run.end; i++) {
    const t = (i - a) / span;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    let y = h00 * ya + h10 * ma + h01 * yb + h11 * mb;
    y = Math.min(cap, Math.max(-cap, y));
    // Never pull a clipped sample back inside the flat top's sign:
    // the rebuild should meet or exceed the clipped level.
    if (run.sign > 0) y = Math.max(y, ch[i]!);
    else y = Math.min(y, ch[i]!);
    out[i] = ch[i]! + strength * (y - ch[i]!);
  }
}

export type DeclipResult = {
  channels: Float32Array[];
  /** rendered − original (what changed; peaks only, quiet). */
  residual: Float32Array[];
  analysis: DeclipAnalysis;
  peakAfterDb: number;
};

export function renderDeclip(
  channels: Float32Array[],
  sampleRate: number,
  settings: DeclipSettings,
): DeclipResult {
  const clean = sanitizeDeclip(settings);
  const analysis = analyzeClipping(channels, sampleRate, clean.thresholdDb);
  const copies = channels.map((c) => new Float32Array(c));
  const residualOf = (out: Float32Array[]) =>
    out.map((c, i) => {
      const r = new Float32Array(c.length);
      for (let j = 0; j < c.length; j++) r[j] = c[j]! - channels[i]![j]!;
      return r;
    });
  if (isDeclipIdentity(clean) || channels.length === 0) {
    return {
      channels: copies,
      residual: residualOf(copies),
      analysis,
      peakAfterDb: analysis.peakDb,
    };
  }
  const out = copies;
  const strength = clean.strength / 100;
  if (strength > 0) {
    for (const run of analysis.runs)
      repairRun(channels[run.channel]!, out[run.channel]!, run, strength);
  }
  if (clean.headroom && clean.headroomDb > 0) {
    const gain = Math.pow(10, -clean.headroomDb / 20);
    for (const c of out) for (let i = 0; i < c.length; i++) c[i] = c[i]! * gain;
  }
  const limited = applyLimiter(out, sampleRate);
  let peak = 0;
  for (const c of limited)
    for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]!));
  return {
    channels: limited,
    residual: residualOf(limited),
    analysis,
    peakAfterDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
  };
}

export const declipLabel = (s: DeclipSettings) => {
  const c = sanitizeDeclip(s);
  const preset = declipPresetId(c);
  const name =
    preset === "custom"
      ? "custom"
      : DECLIP_PRESETS.find((p) => p.id === preset)!.name.toLowerCase();
  return `De-clipped · ${name}`;
};

export function declipSummary(s: DeclipSettings, a?: DeclipAnalysis): string {
  const c = sanitizeDeclip(s);
  const base = `strength ${c.strength}%, threshold ${c.thresholdDb.toFixed(1)} dBFS${
    c.headroom && c.headroomDb > 0 ? `, ${c.headroomDb} dB headroom` : ", no headroom"
  }`;
  if (!a) return base;
  return `${a.runCount} clipped run${a.runCount === 1 ? "" : "s"} (${a.clippedPercent.toFixed(2)}% of samples, longest ${a.longestRunMs.toFixed(1)} ms), ${base}`;
}

export function declipFileName(sourceName: string, ext: "wav" | "mp3"): string {
  const stem = (sourceName || "recording").replace(/\.[a-z0-9]+$/i, "").trim() || "recording";
  return `${stem} - declipped.${ext}`;
}
