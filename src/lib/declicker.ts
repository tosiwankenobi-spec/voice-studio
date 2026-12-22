/**
 * Click & pop remover (declicker, Studio Sound) — pure DSP, free and
 * browser-local. Detects short transient clicks/pops as outliers in a
 * high-pass (second-derivative) residual against a robust median/MAD
 * scale, then rebuilds each detected span with cubic Hermite
 * interpolation between the clean samples either side.
 *
 * Honest limits: detection is statistical, not listening. Drums,
 * percussion, plosives and other genuine sharp transients can be
 * flagged as clicks — preview A/B and the residual before saving.
 * Long or severe damage (dropouts, crackle beds, torn vinyl) is
 * beyond interpolation; only short isolated clicks repair cleanly.
 * Not AI.
 */
import { applyLimiter } from "./enhance";

export type DeclickSettings = {
  enabled: boolean;
  /** 0..100 — higher flags quieter transients as clicks. */
  sensitivity: number;
  /** Longest span (ms) treated as one click; longer events are kept. */
  maxClickMs: number;
};

export const MIN_SENSITIVITY = 0;
export const MAX_SENSITIVITY = 100;
export const MIN_MAX_CLICK_MS = 0.5;
export const MAX_MAX_CLICK_MS = 20;

export const DEFAULT_DECLICK: DeclickSettings = {
  enabled: true,
  sensitivity: 55,
  maxClickMs: 5,
};

export const DECLICK_PRESETS: {
  id: string;
  name: string;
  blurb: string;
  settings: Omit<DeclickSettings, "enabled">;
}[] = [
  {
    id: "gentle",
    name: "Gentle",
    blurb: "Only obvious loud clicks, up to 2 ms — safest for music and drums.",
    settings: { sensitivity: 35, maxClickMs: 2 },
  },
  {
    id: "standard",
    name: "Standard",
    blurb: "Default for voice recordings — clicks and pops up to 5 ms.",
    settings: { sensitivity: 55, maxClickMs: 5 },
  },
  {
    id: "strong",
    name: "Strong",
    blurb:
      "Aggressive, up to 10 ms — for vinyl transfers and badly crackly audio. Watch for dulled consonants.",
    settings: { sensitivity: 80, maxClickMs: 10 },
  },
];

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

export function sanitizeDeclick(s: Partial<DeclickSettings> | null | undefined): DeclickSettings {
  const d = DEFAULT_DECLICK;
  if (!s || typeof s !== "object") return { ...d };
  return {
    enabled: s.enabled !== false,
    sensitivity: Math.round(
      clamp(s.sensitivity ?? d.sensitivity, MIN_SENSITIVITY, MAX_SENSITIVITY),
    ),
    maxClickMs:
      Math.round(clamp(s.maxClickMs ?? d.maxClickMs, MIN_MAX_CLICK_MS, MAX_MAX_CLICK_MS) * 2) / 2,
  };
}

export function declickPresetId(s: DeclickSettings): string {
  const clean = sanitizeDeclick(s);
  for (const p of DECLICK_PRESETS) {
    if (clean.sensitivity === p.settings.sensitivity && clean.maxClickMs === p.settings.maxClickMs)
      return p.id;
  }
  return "custom";
}

/** Sensitivity 0..100 -> MAD-sigma multiplier 14 (strict) .. 4 (eager). */
export const sensitivitySigma = (sensitivity: number) =>
  14 - (clamp(sensitivity, MIN_SENSITIVITY, MAX_SENSITIVITY) / 100) * 10;

export type ClickSpan = { channel: number; start: number; end: number; peak: number };

function median(sorted: Float32Array): number {
  if (sorted.length === 0) return 0;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * High-pass residual r[i] = x[i] - (x[i-1] + x[i+1]) / 2. A one-sample
 * click spikes here while smooth audio (even loud) stays small.
 * Robust scale = 1.4826 * median(|r|) over a strided sample, so a
 * handful of clicks can't raise their own detection threshold.
 */
export function residualScale(ch: Float32Array): number {
  const n = ch.length;
  if (n < 3) return 0;
  const stride = Math.max(1, Math.floor(n / 65536));
  const vals: number[] = [];
  for (let i = 1; i < n - 1; i += stride)
    vals.push(Math.abs(ch[i]! - (ch[i - 1]! + ch[i + 1]!) / 2));
  vals.sort((a, b) => a - b);
  return 1.4826 * median(Float32Array.from(vals));
}

export function detectClicks(
  channels: Float32Array[],
  sampleRate: number,
  settings: DeclickSettings,
): ClickSpan[] {
  const clean = sanitizeDeclick(settings);
  const maxLen = Math.max(1, Math.round((clean.maxClickMs / 1000) * sampleRate));
  const sigma = sensitivitySigma(clean.sensitivity);
  const spans: ClickSpan[] = [];
  channels.forEach((ch, channel) => {
    const n = ch.length;
    if (n < 3) return;
    // Absolute floor so digital silence / dither never counts as clicks.
    const threshold = Math.max(0.015, sigma * residualScale(ch));
    let start = -1;
    let peak = 0;
    let gap = 0;
    const flush = (end: number) => {
      if (start >= 0 && end - start <= maxLen) spans.push({ channel, start, end, peak });
      start = -1;
      peak = 0;
      gap = 0;
    };
    for (let i = 1; i < n - 1; i++) {
      const r = Math.abs(ch[i]! - (ch[i - 1]! + ch[i + 1]!) / 2);
      if (r > threshold) {
        if (start < 0) start = i;
        peak = Math.max(peak, r);
        gap = 0;
      } else if (start >= 0) {
        // Bridge 1-sample dips inside one click's ringing.
        if (++gap > 1) flush(i - gap + 1);
      }
    }
    if (start >= 0) flush(n - 1);
  });
  return spans;
}

export type DeclickAnalysis = {
  clicks: ClickSpan[];
  clickCount: number;
  /** Seconds, merged across channels, capped for display. */
  timestamps: number[];
  totalMs: number;
  longestMs: number;
  spans: { start: number; end: number }[];
};

export function analyzeClicks(
  channels: Float32Array[],
  sampleRate: number,
  settings: DeclickSettings,
): DeclickAnalysis {
  const clicks = detectClicks(channels, sampleRate, settings);
  let total = 0;
  let longest = 0;
  for (const c of clicks) {
    total += c.end - c.start;
    longest = Math.max(longest, c.end - c.start);
  }
  const spans: { start: number; end: number }[] = [];
  if (sampleRate > 0) {
    const sorted = clicks
      .map((c) => ({ start: c.start / sampleRate, end: c.end / sampleRate }))
      .sort((a, b) => a.start - b.start);
    for (const s of sorted) {
      const last = spans[spans.length - 1];
      if (last && s.start <= last.end + 0.002) last.end = Math.max(last.end, s.end);
      else spans.push({ ...s });
    }
  }
  return {
    clicks,
    clickCount: clicks.length,
    timestamps: spans.slice(0, 50).map((s) => s.start),
    totalMs: sampleRate > 0 ? (total / sampleRate) * 1000 : 0,
    longestMs: sampleRate > 0 ? (longest / sampleRate) * 1000 : 0,
    spans: spans.slice(0, 2000),
  };
}

export const isDeclickIdentity = (s: DeclickSettings) => !sanitizeDeclick(s).enabled;

/** Cubic Hermite rebuild of one span from its clean shoulders. */
function repairSpan(ch: Float32Array, out: Float32Array, span: ClickSpan) {
  const n = ch.length;
  const a = span.start - 1;
  const b = span.end;
  const len = b - a;
  if (len < 2) return;
  const ya = a >= 0 ? ch[a]! : ch[span.start]!;
  const yb = b < n ? ch[b]! : ch[span.end - 1]!;
  const ctx = Math.max(2, Math.min(64, len * 2));
  const slopeAt = (idx: number, dir: 1 | -1) => {
    const i0 = Math.min(n - 1, Math.max(0, idx));
    const i1 = Math.min(n - 1, Math.max(0, idx + dir * ctx));
    return i1 === i0 ? 0 : (ch[i1]! - ch[i0]!) / (i1 - i0);
  };
  const ma = slopeAt(a, -1) * len;
  const mb = slopeAt(b, 1) * len;
  for (let i = span.start; i < span.end; i++) {
    const t = (i - a) / len;
    const t2 = t * t;
    const t3 = t2 * t;
    out[i] =
      (2 * t3 - 3 * t2 + 1) * ya +
      (t3 - 2 * t2 + t) * ma +
      (-2 * t3 + 3 * t2) * yb +
      (t3 - t2) * mb;
  }
}

export type DeclickResult = {
  channels: Float32Array[];
  residual: Float32Array[];
  analysis: DeclickAnalysis;
};

export function renderDeclick(
  channels: Float32Array[],
  sampleRate: number,
  settings: DeclickSettings,
): DeclickResult {
  const clean = sanitizeDeclick(settings);
  const analysis = analyzeClicks(channels, sampleRate, clean);
  const out = channels.map((c) => new Float32Array(c));
  const residualOf = (rendered: Float32Array[]) =>
    rendered.map((c, i) => {
      const r = new Float32Array(c.length);
      for (let j = 0; j < c.length; j++) r[j] = c[j]! - channels[i]![j]!;
      return r;
    });
  if (!clean.enabled || analysis.clickCount === 0 || channels.length === 0) {
    // Exact copy — clean audio is never touched or limited.
    return { channels: out, residual: residualOf(out), analysis };
  }
  for (const span of analysis.clicks) repairSpan(channels[span.channel]!, out[span.channel]!, span);
  const limited = applyLimiter(out, sampleRate);
  return { channels: limited, residual: residualOf(limited), analysis };
}

export const declickLabel = (s: DeclickSettings) => {
  const preset = declickPresetId(s);
  const name =
    preset === "custom"
      ? "custom"
      : DECLICK_PRESETS.find((p) => p.id === preset)!.name.toLowerCase();
  return `De-clicked · ${name}`;
};

export function declickSummary(s: DeclickSettings, a?: DeclickAnalysis): string {
  const c = sanitizeDeclick(s);
  const base = `sensitivity ${c.sensitivity}, max click ${c.maxClickMs} ms`;
  if (!a) return base;
  return `${a.clickCount} click${a.clickCount === 1 ? "" : "s"} repaired (${a.totalMs.toFixed(1)} ms total, longest ${a.longestMs.toFixed(1)} ms), ${base}`;
}

export function declickFileName(sourceName: string, ext: "wav" | "mp3"): string {
  const stem = (sourceName || "recording").replace(/\.[a-z0-9]+$/i, "").trim() || "recording";
  return `${stem} - declicked.${ext}`;
}
