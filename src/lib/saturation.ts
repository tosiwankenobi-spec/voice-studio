import { integratedLoudness } from "@/lib/cleanup";
import { bandCoefficients, type Biquad, type EqBand } from "@/lib/eq";
import { applyLimiter } from "@/lib/enhance";

/**
 * Saturation & warmth (exciter) — pure DSP for the Studio Sound panel.
 * Adds harmonic distortion ON PURPOSE: tape-style tanh soft clipping,
 * asymmetric tube glow (even harmonics), a high-band exciter, and
 * console cubic drive. Optional 2x/4x oversampling (linear-interp up,
 * block-average down) reduces aliasing from the waveshaper. Auto
 * level-match gains the render back to the input's integrated LUFS so
 * A/B compares tone, not loudness. Free/browser-local, no credits.
 */

export type SaturationMode = "tape" | "tube" | "exciter" | "console";

export type SaturationSettings = {
  mode: SaturationMode;
  /** 0-100. 0 = exact identity (with mix/output at neutral). */
  drive: number;
  /** Wet blend 0-100. 0 = exact identity (with output at neutral). */
  mix: number;
  /** Tilt -50 (dark) .. +50 (bright). */
  tone: number;
  /** Output trim dB, applied after level-match. */
  outputDb: number;
  autoLevel: boolean;
  oversample: 1 | 2 | 4;
};

export const DEFAULT_SATURATION: SaturationSettings = {
  mode: "tape",
  drive: 35,
  mix: 70,
  tone: 0,
  outputDb: 0,
  autoLevel: true,
  oversample: 2,
};

export const SATURATION_MODES: { id: SaturationMode; name: string; blurb: string }[] = [
  {
    id: "tape",
    name: "Tape warmth",
    blurb: "Symmetric tanh soft clipping with a low-end lift — glue and rounded peaks.",
  },
  {
    id: "tube",
    name: "Tube glow",
    blurb: "Asymmetric waveshaping that favours even harmonics — the classic tube thickness.",
  },
  {
    id: "exciter",
    name: "Exciter",
    blurb: "Saturates only the high band and blends it back — air and presence without mud.",
  },
  {
    id: "console",
    name: "Console drive",
    blurb: "Cubic soft-knee drive with a presence lift — pushed mixing-desk character.",
  },
];

export const saturationModeName = (mode: SaturationMode) =>
  SATURATION_MODES.find((m) => m.id === mode)?.name ?? "Tape warmth";

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

export function sanitizeSaturation(s: SaturationSettings): SaturationSettings {
  const modes: SaturationMode[] = ["tape", "tube", "exciter", "console"];
  return {
    mode: modes.includes(s.mode) ? s.mode : "tape",
    drive: clamp(s.drive, 0, 100),
    mix: clamp(s.mix, 0, 100),
    tone: clamp(s.tone, -50, 50),
    outputDb: clamp(s.outputDb, -12, 12),
    autoLevel: s.autoLevel !== false,
    oversample: s.oversample === 4 ? 4 : s.oversample === 1 ? 1 : 2,
  };
}

/** Drive 0-100 → waveshaper input gain 1x..10x (gentle at the bottom). */
export const driveGain = (drive: number) => 1 + Math.pow(clamp(drive, 0, 100) / 100, 1.5) * 9;

const shelf = (kind: "lowshelf" | "highshelf", freq: number): EqBand => ({
  id: `${kind}-${freq}`,
  kind,
  freq,
  q: 0.9,
  label: kind,
  hint: "",
});

function biquad(ch: Float32Array, f: Biquad): Float32Array {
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
}

/** Two cascaded one-pole lowpasses. */
function lowpass(ch: Float32Array, freq: number, sampleRate: number): Float32Array {
  const a = 1 - Math.exp((-2 * Math.PI * freq) / sampleRate);
  let out = ch;
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(out.length);
    let y = 0;
    for (let i = 0; i < out.length; i++) {
      y += a * (out[i]! - y);
      next[i] = y;
    }
    out = next;
  }
  return out;
}

/** DC blocker (one-pole highpass ~10 Hz). */
function dcBlock(ch: Float32Array, sampleRate: number): Float32Array {
  const r = Math.exp((-2 * Math.PI * 10) / sampleRate);
  const out = new Float32Array(ch.length);
  let x1 = 0,
    y1 = 0;
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i]!;
    const y = x - x1 + r * y1;
    out[i] = y;
    x1 = x;
    y1 = y;
  }
  return out;
}

function waveshapeChannel(
  ch: Float32Array,
  sampleRate: number,
  s: SaturationSettings,
): Float32Array {
  const g = driveGain(s.drive);
  const norm = Math.tanh(g);
  let input = ch;
  // Mode pre-voicing.
  if (s.mode === "tape") {
    input = biquad(input, bandCoefficients(shelf("lowshelf", 120), 2, sampleRate));
  } else if (s.mode === "console") {
    input = biquad(input, bandCoefficients(shelf("highshelf", 5000), 1.5, sampleRate));
  }

  const out = new Float32Array(ch.length);
  if (s.mode === "exciter") {
    const low = lowpass(ch, 2500, sampleRate);
    for (let i = 0; i < ch.length; i++) {
      const high = ch[i]! - low[i]!;
      out[i] = ch[i]! + (Math.tanh(g * 2 * high) / Math.tanh(g * 2)) * 0.9;
    }
    return out;
  }
  if (s.mode === "tube") {
    const bias = 0.18 * (s.drive / 100);
    const offset = Math.tanh(g * bias);
    for (let i = 0; i < input.length; i++) {
      out[i] = (Math.tanh(g * (input[i]! + bias)) - offset) / norm;
    }
    return dcBlock(out, sampleRate);
  }
  if (s.mode === "console") {
    for (let i = 0; i < input.length; i++) {
      const x = Math.max(-1.5, Math.min(1.5, (g * input[i]!) / 2));
      out[i] = ((x - (x * x * x) / 3) * 1.5) / (g / 2 > 1 ? Math.pow(g / 2, 0.35) : 1);
    }
    return out;
  }
  // tape
  for (let i = 0; i < input.length; i++) out[i] = Math.tanh(g * input[i]!) / norm;
  return lowpass(out, 14000, sampleRate);
}

/** Linear-interp upsample, process, block-average downsample. */
function oversampled(ch: Float32Array, sampleRate: number, s: SaturationSettings): Float32Array {
  const factor = s.oversample;
  if (factor === 1) return waveshapeChannel(ch, sampleRate, s);
  const up = new Float32Array(ch.length * factor);
  for (let i = 0; i < ch.length; i++) {
    const a = ch[i]!;
    const b = ch[Math.min(ch.length - 1, i + 1)]!;
    for (let k = 0; k < factor; k++) up[i * factor + k] = a + ((b - a) * k) / factor;
  }
  const wet = waveshapeChannel(up, sampleRate * factor, s);
  const out = new Float32Array(ch.length);
  for (let i = 0; i < ch.length; i++) {
    let sum = 0;
    for (let k = 0; k < factor; k++) sum += wet[i * factor + k]!;
    out[i] = sum / factor;
  }
  return out;
}

export type BandShares = { low: number; mid: number; presence: number; air: number };

/** Energy share % in <250 / 250-2k / 2k-8k / >8k bands (mono mix). */
export function bandShares(channels: Float32Array[], sampleRate: number): BandShares {
  const n = channels[0]?.length ?? 0;
  if (!n) return { low: 0, mid: 0, presence: 0, air: 0 };
  const mono = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) mono[i]! += ch[i]! / channels.length;
  const energy = (ch: Float32Array) => {
    let sum = 0;
    for (let i = 0; i < ch.length; i++) sum += ch[i]! * ch[i]!;
    return sum;
  };
  const below250 = energy(lowpass(mono, 250, sampleRate));
  const below2k = energy(lowpass(mono, 2000, sampleRate));
  const below8k = energy(lowpass(mono, 8000, sampleRate));
  const total = energy(mono) || 1;
  const pct = (v: number) => Math.max(0, Math.min(100, (v / total) * 100));
  return {
    low: pct(below250),
    mid: pct(below2k - below250),
    presence: pct(below8k - below2k),
    air: pct(total - below8k),
  };
}

/**
 * Added-distortion estimate: residual after best-fit scaling of the dry
 * signal, as % of the fitted dry RMS. For a pure tone this tracks THD;
 * on real programme it is an estimate, labelled as such in the UI.
 */
export function thdEstimatePct(dry: Float32Array[], wet: Float32Array[]): number {
  let dd = 0,
    dw = 0;
  dry.forEach((ch, c) => {
    const w = wet[c] ?? ch;
    for (let i = 0; i < ch.length; i++) {
      dd += ch[i]! * ch[i]!;
      dw += ch[i]! * w[i]!;
    }
  });
  if (dd <= 0) return 0;
  const a = dw / dd;
  let residual = 0;
  dry.forEach((ch, c) => {
    const w = wet[c] ?? ch;
    for (let i = 0; i < ch.length; i++) {
      const r = w[i]! - a * ch[i]!;
      residual += r * r;
    }
  });
  const fitted = Math.abs(a) * Math.sqrt(dd);
  return fitted > 0 ? (Math.sqrt(residual) / fitted) * 100 : 0;
}

export type SaturationResult = {
  channels: Float32Array[];
  lufsBefore: number;
  lufsAfter: number;
  /** Gain applied by auto level-match (0 when off/identity). */
  matchGainDb: number;
  thdPct: number;
  bandsBefore: BandShares;
  bandsAfter: BandShares;
  identity: boolean;
};

export function renderSaturation(
  channels: Float32Array[],
  sampleRate: number,
  settings: SaturationSettings,
): SaturationResult {
  const s = sanitizeSaturation(settings);
  const lufsBefore = integratedLoudness(channels, sampleRate);
  const bandsBefore = bandShares(channels, sampleRate);
  const identity = (s.drive === 0 || s.mix === 0) && s.outputDb === 0;
  if (identity) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      lufsBefore,
      lufsAfter: lufsBefore,
      matchGainDb: 0,
      thdPct: 0,
      bandsBefore,
      bandsAfter: bandsBefore,
      identity: true,
    };
  }

  const mixAmt = s.mix / 100;
  let out: Float32Array[];
  if (s.drive === 0 || s.mix === 0) {
    out = channels.map((ch) => new Float32Array(ch));
  } else {
    out = channels.map((ch) => {
      let wet = oversampled(ch, sampleRate, s);
      // Tone tilt on the wet path.
      if (s.tone !== 0) {
        const t = s.tone / 50;
        wet = biquad(wet, bandCoefficients(shelf("highshelf", 6000), t * 5, sampleRate));
        wet = biquad(wet, bandCoefficients(shelf("lowshelf", 200), -t * 3, sampleRate));
      }
      const blended = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) {
        blended[i] = ch[i]! * (1 - mixAmt) + wet[i]! * mixAmt;
      }
      return blended;
    });
  }

  // Auto level-match to the input's integrated LUFS (clamped ±12 dB).
  let matchGainDb = 0;
  if (s.autoLevel && Number.isFinite(lufsBefore)) {
    const wetLufs = integratedLoudness(out, sampleRate);
    if (Number.isFinite(wetLufs)) {
      matchGainDb = clamp(lufsBefore - wetLufs, -12, 12);
      const g = Math.pow(10, matchGainDb / 20);
      out = out.map((ch) => ch.map((v) => v * g));
    }
  }
  if (s.outputDb !== 0) {
    const g = Math.pow(10, s.outputDb / 20);
    out = out.map((ch) => ch.map((v) => v * g));
  }
  out = applyLimiter(out, sampleRate);

  return {
    channels: out,
    lufsBefore,
    lufsAfter: integratedLoudness(out, sampleRate),
    matchGainDb,
    thdPct: thdEstimatePct(channels, out),
    bandsBefore,
    bandsAfter: bandShares(out, sampleRate),
    identity: false,
  };
}

export const saturationLabel = (s: SaturationSettings) =>
  `Saturation · ${saturationModeName(sanitizeSaturation(s).mode)}`;

export function saturationFileName(sourceName: string, s: SaturationSettings, ext: string): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[^\w\- ]+/g, "")
      .trim()
      .slice(0, 60) || "recording";
  return `${base} - saturation ${saturationModeName(sanitizeSaturation(s).mode).toLowerCase()}.${ext}`;
}

export function saturationSummary(s: SaturationSettings, r?: SaturationResult): string {
  const clean = sanitizeSaturation(s);
  const parts = [
    `${saturationModeName(clean.mode)}, drive ${Math.round(clean.drive)}, mix ${Math.round(clean.mix)}%`,
    clean.tone !== 0 ? `tone ${clean.tone > 0 ? "+" : ""}${Math.round(clean.tone)}` : null,
    clean.oversample > 1 ? `${clean.oversample}x oversampled` : "no oversampling",
    clean.autoLevel ? "level-matched" : "not level-matched",
    r && !r.identity ? `added distortion ≈${r.thdPct.toFixed(1)}%` : null,
  ].filter(Boolean);
  return parts.join(", ");
}
