import { applyLimiter } from "@/lib/enhance";
import type { Biquad } from "@/lib/eq";

/**
 * Hum remover (Studio Sound page) — pure RBJ notch biquads cascaded
 * at the mains fundamental and its harmonics, free, no credits.
 * Depth is a dry/wet blend against the true notch, so the cut at
 * each harmonic centre is exactly the chosen depth. Detection
 * measures energy at the 50/60 Hz harmonic series against the
 * midpoints between harmonics (Goertzel, median across segments so
 * speech bursts don't dominate) and suggests a mains frequency —
 * labelled an estimate, never a certainty. Notches also cut voice
 * content sitting on those frequencies; buzz with many harmonics
 * needs more notches, and narrow (high-Q) notches can ring.
 */

export type MainsHz = 50 | 60;

export type HumSettings = {
  enabled: boolean;
  mainsHz: MainsHz;
  /** Extra harmonics beyond the fundamental (0 = fundamental only). */
  harmonics: number;
  /** Notch width: higher Q = narrower. */
  q: number;
  /** Cut depth at each harmonic centre, dB. */
  depthDb: number;
};

export const MIN_HARMONICS = 0;
export const MAX_HARMONICS = 8;
export const MIN_Q = 3;
export const MAX_Q = 40;
export const MIN_DEPTH_DB = 0;
export const MAX_DEPTH_DB = 48;

export const DEFAULT_HUM: HumSettings = {
  enabled: true,
  mainsHz: 60,
  harmonics: 4,
  q: 12,
  depthDb: 24,
};

export type HumPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: Omit<HumSettings, "mainsHz">;
};

export const HUM_PRESETS: HumPreset[] = [
  {
    id: "gentle",
    name: "Gentle",
    blurb: "Fundamental plus two harmonics, narrow and shallow — least voice damage.",
    settings: { enabled: true, harmonics: 2, q: 20, depthDb: 12 },
  },
  {
    id: "standard",
    name: "Standard",
    blurb: "Fundamental plus four harmonics at a solid depth — most mains hum.",
    settings: { enabled: true, harmonics: 4, q: 12, depthDb: 24 },
  },
  {
    id: "strong",
    name: "Strong",
    blurb: "All eight harmonics, wide and deep — for harsh buzz; listen for voice thinning.",
    settings: { enabled: true, harmonics: 8, q: 6, depthDb: 40 },
  },
];

const clamp = (v: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

export function sanitizeHum(s: Partial<HumSettings> | null | undefined): HumSettings {
  const d = DEFAULT_HUM;
  if (!s || typeof s !== "object") return { ...d };
  return {
    enabled: s.enabled !== false,
    mainsHz: s.mainsHz === 50 ? 50 : 60,
    harmonics: Math.round(
      clamp(s.harmonics ?? d.harmonics, MIN_HARMONICS, MAX_HARMONICS, d.harmonics),
    ),
    q: Math.round(clamp(s.q ?? d.q, MIN_Q, MAX_Q, d.q)),
    depthDb: Math.round(clamp(s.depthDb ?? d.depthDb, MIN_DEPTH_DB, MAX_DEPTH_DB, d.depthDb)),
  };
}

export const isHumIdentity = (s: HumSettings) => {
  const c = sanitizeHum(s);
  return !c.enabled || c.depthDb === 0;
};

/** Preset matching the settings (mains frequency aside), or "custom". */
export function humPresetId(s: HumSettings): string {
  const c = sanitizeHum(s);
  const hit = HUM_PRESETS.find(
    (p) =>
      p.settings.enabled === c.enabled &&
      p.settings.harmonics === c.harmonics &&
      p.settings.q === c.q &&
      p.settings.depthDb === c.depthDb,
  );
  return hit?.id ?? "custom";
}

/** Notch centre frequencies: fundamental + harmonics, below Nyquist. */
export function humFrequencies(s: HumSettings, sampleRate: number): number[] {
  const c = sanitizeHum(s);
  const freqs: number[] = [];
  for (let k = 1; k <= c.harmonics + 1; k++) {
    const f = c.mainsHz * k;
    if (f < sampleRate * 0.45) freqs.push(f);
  }
  return freqs;
}

/* ---------------- RBJ notch ---------------- */

/**
 * RBJ Audio EQ Cookbook notch coefficients, a0 normalized to 1.
 * The notch has an exact zero at the centre frequency; depth is
 * set by blending with the dry signal in renderHum.
 */
export function notchCoefficients(freq: number, q: number, sampleRate: number): Biquad {
  const f = Math.min(Math.max(freq, 1), sampleRate * 0.45);
  const w = (2 * Math.PI * f) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.max(0.5, q));
  const a0 = 1 + alpha;
  return {
    b0: 1 / a0,
    b1: (-2 * cos) / a0,
    b2: 1 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyNotchBlend(channels: Float32Array[], f: Biquad, wet: number): Float32Array[] {
  return channels.map((ch) => {
    const out = new Float32Array(ch.length);
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i]!;
      const y = f.b0 * x + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
      out[i] = x + wet * (y - x);
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
    }
    return out;
  });
}

/**
 * Render the notch cascade. Off or depth 0 is an exact identity
 * copy; anything else passes Studio Sound's limiter (-1 dB ceiling).
 */
export function renderHum(
  channels: Float32Array[],
  sampleRate: number,
  settings: HumSettings,
): Float32Array[] {
  const c = sanitizeHum(settings);
  if (isHumIdentity(c) || channels.length === 0) {
    return channels.map((ch) => new Float32Array(ch));
  }
  // Blend that makes the centre cut exactly depthDb:
  // residual = 1 - wet, depth = -20*log10(residual).
  const wet = 1 - Math.pow(10, -c.depthDb / 20);
  let out: Float32Array[] = channels.map((ch) => new Float32Array(ch));
  for (const freq of humFrequencies(c, sampleRate)) {
    out = applyNotchBlend(out, notchCoefficients(freq, c.q, sampleRate), wet);
  }
  return applyLimiter(out, sampleRate);
}

/* ---------------- detection ---------------- */

export type HumHarmonicReading = {
  freq: number;
  /** Estimated sine amplitude at the harmonic, dBFS. */
  levelDb: number;
  /** Level at the midpoints either side, dBFS. */
  neighbourDb: number;
  /** How far the harmonic stands above its neighbours, dB. */
  excessDb: number;
};

export type HumAnalysis = {
  /** Suggested mains frequency, or null when no clear hum stands out. */
  suggestedMains: MainsHz | null;
  /** Harmonic-excess scores for each candidate (higher = more hum-like). */
  scores: Record<MainsHz, number>;
  /** Estimated total hum level for the selected mains, dBFS RMS. */
  humLevelDb: number;
  /** Per-harmonic readings for the selected mains frequency. */
  harmonics: HumHarmonicReading[];
  /** False for clips too short to separate 50 from 60 Hz reliably. */
  reliable: boolean;
};

const DETECT_HARMONICS = 6;
const SEGMENT = 16384;
const MAX_SEGMENTS = 40;
/** Total weighted excess below this reads as "no clear hum". */
const SUGGEST_THRESHOLD = 8;

const toDb = (amp: number) => 20 * Math.log10(Math.max(1e-9, amp));

/** Hann-windowed Goertzel amplitude estimate at one frequency. */
function goertzelAmplitude(
  mono: Float32Array,
  start: number,
  length: number,
  freq: number,
  sampleRate: number,
): number {
  const w = (2 * Math.PI * freq) / sampleRate;
  const coeff = 2 * Math.cos(w);
  let s1 = 0,
    s2 = 0,
    windowSum = 0;
  for (let i = 0; i < length; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, length - 1));
    windowSum += win;
    const s = mono[start + i]! * win + coeff * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return (2 * Math.sqrt(Math.max(0, power))) / Math.max(1, windowSum);
}

const median = (values: number[]) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
};

/**
 * Measure hum at both mains candidates. Amplitudes are medians
 * across evenly spaced segments, so a loud speech moment doesn't
 * fake (or hide) a steady hum.
 */
export function analyzeHum(
  channels: Float32Array[],
  sampleRate: number,
  selectedMains: MainsHz,
): HumAnalysis {
  const length = channels[0]?.length ?? 0;
  const empty: HumAnalysis = {
    suggestedMains: null,
    scores: { 50: 0, 60: 0 },
    humLevelDb: -180,
    harmonics: [],
    reliable: false,
  };
  if (length === 0 || sampleRate <= 0) return empty;

  const mono = new Float32Array(length);
  for (const ch of channels) {
    for (let i = 0; i < length; i++) mono[i]! += ch[i]! / channels.length;
  }

  const segLen = Math.min(SEGMENT, length);
  const starts: number[] = [];
  if (length <= segLen) {
    starts.push(0);
  } else {
    const count = Math.min(MAX_SEGMENTS, Math.floor(length / segLen));
    for (let i = 0; i < count; i++) {
      starts.push(Math.floor((i * (length - segLen)) / Math.max(1, count - 1 || 1)));
    }
  }
  const reliable = length / sampleRate >= 0.5;

  const amplitudeAt = (freq: number) =>
    median(starts.map((st) => goertzelAmplitude(mono, st, segLen, freq, sampleRate)));

  const readingsFor = (mains: MainsHz): HumHarmonicReading[] => {
    const rows: HumHarmonicReading[] = [];
    for (let k = 1; k <= DETECT_HARMONICS; k++) {
      const freq = mains * k;
      if (freq >= sampleRate * 0.45) break;
      const level = amplitudeAt(freq);
      const neighbour =
        (amplitudeAt(Math.max(5, freq - mains / 2)) + amplitudeAt(freq + mains / 2)) / 2;
      rows.push({
        freq,
        levelDb: toDb(level),
        neighbourDb: toDb(neighbour),
        excessDb: Math.max(0, toDb(level) - toDb(neighbour)),
      });
    }
    return rows;
  };

  const scoreOf = (rows: HumHarmonicReading[]) =>
    rows.reduce((sum, r, i) => sum + Math.min(40, r.excessDb) / Math.sqrt(i + 1), 0);

  const by50 = readingsFor(50);
  const by60 = readingsFor(60);
  const scores: Record<MainsHz, number> = { 50: scoreOf(by50), 60: scoreOf(by60) };
  const best: MainsHz = scores[60] >= scores[50] ? 60 : 50;
  const suggestedMains = reliable && scores[best] >= SUGGEST_THRESHOLD ? best : null;

  const selected = selectedMains === 50 ? by50 : by60;
  // Total hum RMS from the harmonic amplitudes (sine RMS = A/sqrt2).
  const humPower = selected.reduce((sum, r) => sum + Math.pow(10, r.levelDb / 20) ** 2 / 2, 0);

  return {
    suggestedMains,
    scores,
    humLevelDb: humPower > 0 ? 10 * Math.log10(humPower) : -180,
    harmonics: selected,
    reliable,
  };
}

/* ---------------- labels ---------------- */

export function humLabel(s: HumSettings): string {
  const c = sanitizeHum(s);
  return `Hum removed · ${c.mainsHz}Hz`;
}

export function humFileName(sourceName: string, s: HumSettings, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  const slug = humLabel(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${base}-${slug}.${ext}`;
}

/** One-line summary for the saved clip text. */
export function humSummary(s: HumSettings): string {
  const c = sanitizeHum(s);
  const notches = c.harmonics + 1;
  return `${c.mainsHz} Hz mains, ${notches} notch${notches === 1 ? "" : "es"} to ${c.mainsHz * notches} Hz, Q ${c.q}, depth ${c.depthDb} dB`;
}
