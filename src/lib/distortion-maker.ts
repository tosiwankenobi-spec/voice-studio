import { applyLimiter } from "@/lib/enhance";

/**
 * Distortion & overdrive maker (Studio Sound) — waveshaper
 * drive for grit on purpose: warm overdrive, tube-ish
 * asymmetric shaping, hard-clipped fuzz, and a bit-crush-ish
 * preset (quantization + sample-rate reduction). Drive, tone
 * and mix sliders; A/B against the original.
 *
 * Honest limits: classic DSP waveshaping, not modelled amps,
 * tubes or pedals — the preset names are approximations of
 * the flavour, not circuit simulations. Heavy drive on
 * speech destroys intelligibility (that is the fuzz preset,
 * on purpose). Drive 0 is exact identity. Free,
 * browser-local.
 */

export type DistortionCharacter = "overdrive" | "tube" | "fuzz" | "crush";

export type DistortionSettings = {
  character: DistortionCharacter;
  /** Drive 0–100. 0 is exact identity. */
  drive: number;
  /** Tone tilt -50 (dark) .. +50 (bright). */
  tone: number;
  /** Wet blend 0–100. */
  mix: number;
  /** Quantization bits 2–16 (16 = no crush). */
  bits: number;
  /** Sample-rate reduction factor 1–32 (1 = none). */
  downsample: number;
};

export const DISTORTION_DEFAULTS: DistortionSettings = {
  character: "overdrive",
  drive: 35,
  tone: 10,
  mix: 80,
  bits: 16,
  downsample: 1,
};

export type DistortionPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: DistortionSettings;
};

export const DISTORTION_PRESETS: DistortionPreset[] = [
  {
    id: "warm-overdrive",
    name: "Warm overdrive",
    blurb: "Gentle soft clipping that rounds peaks and adds harmonic body.",
    settings: { ...DISTORTION_DEFAULTS },
  },
  {
    id: "tube-ish",
    name: "Tube-ish",
    blurb: "Asymmetric shaping favouring even harmonics — an approximation, not a tube.",
    settings: {
      character: "tube",
      drive: 55,
      tone: 0,
      mix: 90,
      bits: 16,
      downsample: 1,
    },
  },
  {
    id: "fuzz",
    name: "Fuzz",
    blurb: "Hard clipping, square-wave edges — maximum grit, minimum subtlety.",
    settings: {
      character: "fuzz",
      drive: 85,
      tone: 20,
      mix: 100,
      bits: 16,
      downsample: 1,
    },
  },
  {
    id: "bit-crush-ish",
    name: "Bit-crush-ish",
    blurb: "Quantization plus sample-rate reduction — retro digital crunch.",
    settings: {
      character: "crush",
      drive: 25,
      tone: -10,
      mix: 90,
      bits: 6,
      downsample: 8,
    },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeDistortion(
  settings: Partial<DistortionSettings>,
): DistortionSettings {
  const d = DISTORTION_DEFAULTS;
  const characters: DistortionCharacter[] = ["overdrive", "tube", "fuzz", "crush"];
  return {
    character: characters.includes(settings.character as DistortionCharacter)
      ? (settings.character as DistortionCharacter)
      : d.character,
    drive: Math.round(clamp(settings.drive ?? d.drive, 0, 100, d.drive)),
    tone: Math.round(clamp(settings.tone ?? d.tone, -50, 50, d.tone)),
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 100, d.mix)),
    bits: Math.round(clamp(settings.bits ?? d.bits, 2, 16, d.bits)),
    downsample: Math.round(
      clamp(settings.downsample ?? d.downsample, 1, 32, d.downsample),
    ),
  };
}

export function matchingDistortionPreset(
  settings: DistortionSettings,
): DistortionPreset | null {
  const clean = sanitizeDistortion(settings);
  return (
    DISTORTION_PRESETS.find((p) => {
      const s = sanitizeDistortion(p.settings);
      return (Object.keys(clean) as (keyof DistortionSettings)[]).every(
        (k) => s[k] === clean[k],
      );
    }) ?? null
  );
}

/** Waveshape one sample. drive01 is 0..1. */
export function distortionShape(
  character: DistortionCharacter,
  x: number,
  drive01: number,
): number {
  const k = 1 + drive01 * 24;
  switch (character) {
    case "tube": {
      // Asymmetric: positive half driven harder -> even harmonics.
      const y = x >= 0 ? Math.tanh(k * x) : Math.tanh(k * 0.6 * x) / 0.85;
      return y / Math.tanh(k * 0.8);
    }
    case "fuzz": {
      const y = Math.max(-1, Math.min(1, k * 0.7 * x));
      return y;
    }
    default: {
      // overdrive + crush: symmetric soft clipping.
      return Math.tanh(k * x) / Math.tanh(k);
    }
  }
}

/**
 * Render distortion. Drive 0 (or mix 0) returns an exact
 * copy, shape kept. Tone tilts the wet path dark/bright via
 * a one-pole split; bit-crush quantizes and holds samples.
 * -1 dB limiter. Same length out as in.
 */
export function renderDistortion(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<DistortionSettings>,
): Float32Array[] {
  const s = sanitizeDistortion(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.drive <= 0 || s.mix <= 0)
    return channels.map((c) => c.slice());

  const drive01 = s.drive / 100;
  const wetGain = s.mix / 100;
  // Makeup: keep driven level roughly comparable, limiter guards peaks.
  const makeup = 0.9;
  const levels = Math.pow(2, s.bits - 1);
  // Tone: one-pole lowpass coefficient; tone>0 blends in highs.
  const lpCoef = 0.25;

  const out = channels.map((channel) => {
    const rendered = new Float32Array(n);
    let lp = 0;
    let held = 0;
    for (let i = 0; i < n; i++) {
      let wet = distortionShape(s.character, channel[i]!, drive01) * makeup;
      lp += lpCoef * (wet - lp);
      const hp = wet - lp;
      const tilt = s.tone / 50; // -1..1
      wet = wet + tilt * 0.7 * hp;
      if (s.downsample > 1) {
        if (i % s.downsample === 0) held = wet;
        wet = held;
      }
      if (s.bits < 16) {
        wet = Math.round(wet * levels) / levels;
      }
      rendered[i] = channel[i]! * (1 - wetGain) + wet * wetGain;
    }
    return rendered;
  });
  return applyLimiter(out, sampleRate);
}

export function distortionLabel(settings: DistortionSettings): string {
  const preset = matchingDistortionPreset(settings);
  return `Distortion · ${preset ? preset.name : "Custom"}`;
}

export function distortionFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-distortion.${ext}`;
}

export function distortionSummary(settings: DistortionSettings): string {
  const s = sanitizeDistortion(settings);
  if (s.drive <= 0 || s.mix <= 0)
    return "Drive or mix at zero — this renders the original unchanged.";
  const preset = matchingDistortionPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const crushText =
    s.bits < 16 || s.downsample > 1
      ? `, ${s.bits}-bit quantization, ${s.downsample}x sample-rate reduction`
      : "";
  return `${name}: ${s.character} waveshaping at ${s.drive}% drive, tone ${s.tone > 0 ? "+" : ""}${s.tone}, ${s.mix}% mix${crushText}. Classic DSP, not a modelled amp or pedal — heavy drive wrecks speech intelligibility.`;
}
