import { applyLimiter } from "@/lib/enhance";

/**
 * 5-band EQ (Studio Sound page) — pure RBJ-cookbook biquads cascaded
 * in the browser, free, no credits. Low shelf 100 Hz, peaking
 * 300 Hz / 1 kHz / 3.5 kHz, high shelf 10 kHz, ±12 dB per band.
 * Boosts can push peaks over full scale, so the render passes
 * Studio Sound's applyLimiter (-1 dB ceiling) — except Flat, which
 * is an exact identity copy. The response curve is the computed
 * magnitude of the same cascade, so what the graph shows is what
 * the render does.
 */

export const EQ_MIN_DB = -12;
export const EQ_MAX_DB = 12;

export type EqBandKind = "lowshelf" | "peaking" | "highshelf";

export type EqBand = {
  id: string;
  label: string;
  freq: number;
  kind: EqBandKind;
  /** Peaking bandwidth; shelves use slope S = 1. */
  q: number;
  hint: string;
};

export const EQ_BANDS: EqBand[] = [
  { id: "low", label: "Low", freq: 100, kind: "lowshelf", q: 0.9, hint: "Bass weight and rumble" },
  { id: "low-mid", label: "Low-mid", freq: 300, kind: "peaking", q: 0.9, hint: "Mud and boxiness" },
  { id: "mid", label: "Mid", freq: 1000, kind: "peaking", q: 0.9, hint: "Voice body and presence" },
  {
    id: "high-mid",
    label: "High-mid",
    freq: 3500,
    kind: "peaking",
    q: 0.9,
    hint: "Clarity and intelligibility",
  },
  {
    id: "high",
    label: "High",
    freq: 10000,
    kind: "highshelf",
    q: 0.9,
    hint: "Air and brightness",
  },
];

export type EqPreset = {
  id: string;
  name: string;
  blurb: string;
  /** Gain in dB per band, in EQ_BANDS order. */
  gains: number[];
};

export const EQ_PRESETS: EqPreset[] = [
  {
    id: "flat",
    name: "Flat",
    blurb: "No change — the original, untouched.",
    gains: [0, 0, 0, 0, 0],
  },
  {
    id: "voice-clarity",
    name: "Voice clarity",
    blurb: "Trims rumble and mud, lifts the intelligibility range.",
    gains: [-2, -1, 1.5, 3, 2],
  },
  {
    id: "warm-narrator",
    name: "Warm narrator",
    blurb: "Fuller low end, softer top — audiobook warmth.",
    gains: [3, 2, 0, -1, -2],
  },
  {
    id: "bright-airy",
    name: "Bright / airy",
    blurb: "Opens up the top end for a lighter, fresher sound.",
    gains: [-1, -1, 0, 2.5, 4],
  },
  {
    id: "bass-boost",
    name: "Bass boost",
    blurb: "Big low shelf for music and trailers — watch for clipping.",
    gains: [6, 3, 0, 0, 0],
  },
  {
    id: "de-mud",
    name: "De-mud",
    blurb: "Cuts the boxy low-mids that make room recordings sound thick.",
    gains: [-3, -4, 0, 1.5, 1],
  },
  {
    id: "podcast",
    name: "Podcast",
    blurb: "Tight lows, forward mids — close-mic spoken word.",
    gains: [-3, -1, 2, 3, 1],
  },
];

export function eqPreset(id: string): EqPreset {
  return EQ_PRESETS.find((p) => p.id === id) ?? EQ_PRESETS[0]!;
}

const clampDb = (v: number) =>
  Number.isFinite(v) ? Math.min(EQ_MAX_DB, Math.max(EQ_MIN_DB, Math.round(v * 2) / 2)) : 0;

/** Five gains, clamped to ±12 dB in half-dB steps; junk becomes 0. */
export function sanitizeEqGains(gains: readonly number[]): number[] {
  return EQ_BANDS.map((_, i) => clampDb(gains[i] ?? 0));
}

export const isFlatEq = (gains: readonly number[]) => sanitizeEqGains(gains).every((g) => g === 0);

/** Preset whose gains match exactly, or null for a custom curve. */
export function matchingEqPreset(gains: readonly number[]): EqPreset | null {
  const clean = sanitizeEqGains(gains);
  return EQ_PRESETS.find((p) => p.gains.every((g, i) => g === clean[i])) ?? null;
}

/* ---------------- RBJ biquads ---------------- */

export type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

const lin = (db: number) => Math.pow(10, db / 20);

/**
 * RBJ Audio EQ Cookbook coefficients for one band, normalized so
 * a0 = 1. Frequencies are clamped below Nyquist so a low sample
 * rate can never produce unstable coefficients.
 */
export function bandCoefficients(band: EqBand, gainDb: number, sampleRate: number): Biquad {
  const freq = Math.min(band.freq, sampleRate * 0.45);
  const a = lin(clampDb(gainDb) / 2);
  const w = (2 * Math.PI * freq) / sampleRate;
  const cos = Math.cos(w);
  const sin = Math.sin(w);
  if (band.kind === "peaking") {
    const alpha = sin / (2 * band.q);
    const a0 = 1 + alpha / a;
    return {
      b0: (1 + alpha * a) / a0,
      b1: (-2 * cos) / a0,
      b2: (1 - alpha * a) / a0,
      a1: (-2 * cos) / a0,
      a2: (1 - alpha / a) / a0,
    };
  }
  // Shelves with slope S = 1: alpha simplifies to sin(w)/2 * sqrt(2).
  const alpha = (sin / 2) * Math.SQRT2;
  const sq = 2 * Math.sqrt(a) * alpha;
  if (band.kind === "lowshelf") {
    const a0 = a + 1 + (a - 1) * cos + sq;
    return {
      b0: (a * (a + 1 - (a - 1) * cos + sq)) / a0,
      b1: (2 * a * (a - 1 - (a + 1) * cos)) / a0,
      b2: (a * (a + 1 - (a - 1) * cos - sq)) / a0,
      a1: (-2 * (a - 1 + (a + 1) * cos)) / a0,
      a2: (a + 1 + (a - 1) * cos - sq) / a0,
    };
  }
  const a0 = a + 1 - (a - 1) * cos + sq;
  return {
    b0: (a * (a + 1 + (a - 1) * cos + sq)) / a0,
    b1: (-2 * a * (a - 1 + (a + 1) * cos)) / a0,
    b2: (a * (a + 1 + (a - 1) * cos - sq)) / a0,
    a1: (2 * (a - 1 - (a + 1) * cos)) / a0,
    a2: (a + 1 - (a - 1) * cos - sq) / a0,
  };
}

/** Apply one biquad to every channel (shared with mid/side EQ). */
export function applyBiquad(channels: Float32Array[], f: Biquad): Float32Array[] {
  return channels.map((ch) => {
    const out = new Float32Array(ch.length);
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i]!;
      const y = f.b0 * x + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
      out[i] = y;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
    }
    return out;
  });
}

/**
 * Render the EQ cascade. Flat is an exact identity copy; anything
 * else runs the five biquads then Studio Sound's limiter so boosts
 * land under a -1 dB ceiling instead of clipping.
 */
export function renderEq(
  channels: Float32Array[],
  sampleRate: number,
  gains: readonly number[],
): Float32Array[] {
  const clean = sanitizeEqGains(gains);
  if (clean.every((g) => g === 0)) return channels.map((ch) => new Float32Array(ch));
  let out: Float32Array[] = channels.map((ch) => new Float32Array(ch));
  EQ_BANDS.forEach((band, i) => {
    if (clean[i] !== 0) out = applyBiquad(out, bandCoefficients(band, clean[i]!, sampleRate));
  });
  return applyLimiter(out, sampleRate);
}

/* ---------------- magnitude response (for the curve) ---------------- */

/** |H(e^jw)| in dB for one biquad at a frequency. */
export function biquadMagnitudeDb(f: Biquad, freq: number, sampleRate: number): number {
  const w = (2 * Math.PI * Math.min(freq, sampleRate * 0.499)) / sampleRate;
  const c1 = Math.cos(w),
    s1 = Math.sin(w);
  const c2 = Math.cos(2 * w),
    s2 = Math.sin(2 * w);
  const numRe = f.b0 + f.b1 * c1 + f.b2 * c2;
  const numIm = -(f.b1 * s1 + f.b2 * s2);
  const denRe = 1 + f.a1 * c1 + f.a2 * c2;
  const denIm = -(f.a1 * s1 + f.a2 * s2);
  const mag = Math.hypot(numRe, numIm) / Math.max(1e-12, Math.hypot(denRe, denIm));
  return 20 * Math.log10(Math.max(1e-9, mag));
}

/** Combined cascade response in dB at a frequency. */
export function eqResponseDb(gains: readonly number[], freq: number, sampleRate: number): number {
  const clean = sanitizeEqGains(gains);
  return EQ_BANDS.reduce(
    (sum, band, i) =>
      clean[i] === 0
        ? sum
        : sum + biquadMagnitudeDb(bandCoefficients(band, clean[i]!, sampleRate), freq, sampleRate),
    0,
  );
}

export type EqCurvePoint = { freq: number; db: number; x: number; y: number };

/**
 * Log-frequency curve points mapped into a width×height box
 * (20 Hz–20 kHz across, ±15 dB down), for the SVG response graph.
 */
export function eqCurvePoints(
  gains: readonly number[],
  sampleRate: number,
  width: number,
  height: number,
  count = 64,
): EqCurvePoint[] {
  const lo = Math.log10(20);
  const hi = Math.log10(20000);
  const points: EqCurvePoint[] = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1);
    const freq = Math.pow(10, lo + t * (hi - lo));
    const db = eqResponseDb(gains, freq, sampleRate);
    const clamped = Math.min(15, Math.max(-15, db));
    points.push({
      freq,
      db,
      x: t * width,
      y: height / 2 - (clamped / 15) * (height / 2),
    });
  }
  return points;
}

/** X position (0..1) of a frequency on the log curve axis. */
export const eqFreqX = (freq: number) =>
  (Math.log10(Math.min(20000, Math.max(20, freq))) - Math.log10(20)) /
  (Math.log10(20000) - Math.log10(20));

/* ---------------- labels ---------------- */

export const formatGainDb = (db: number) =>
  `${db > 0 ? "+" : ""}${Number.isInteger(db) ? db.toFixed(0) : db.toFixed(1)} dB`;

export const formatBandFreq = (freq: number) =>
  freq >= 1000 ? `${freq / 1000} kHz` : `${freq} Hz`;

export function eqLabel(gains: readonly number[]): string {
  const preset = matchingEqPreset(gains);
  return preset ? `EQ · ${preset.name}` : "EQ · custom";
}

export function eqFileName(sourceName: string, gains: readonly number[], ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  const slug = eqLabel(gains)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${base}-${slug}.${ext}`;
}

/** One-line summary of the curve for the saved clip text. */
export function eqSummary(gains: readonly number[]): string {
  const clean = sanitizeEqGains(gains);
  return EQ_BANDS.map((band, i) => `${formatBandFreq(band.freq)} ${formatGainDb(clean[i]!)}`).join(
    ", ",
  );
}
