import { applyLimiter } from "@/lib/enhance";
import { fft } from "@/lib/noise-reduction";

/**
 * Reverse swell maker (Studio Sound page) — the classic
 * reverse-reverb swell: the clip is reversed, convolved with a
 * generated stereo impulse (exponentially decaying, darkened
 * noise), then reversed back, so the reverb tail that would have
 * trailed each sound instead swells up INTO it. The dry take is
 * mixed back on top, shifted later by the swell length so the
 * pre-swell has room; output is input + swell length. Mono in
 * renders stereo out (dry centre, different impulse each side);
 * stereo keeps its dry image. Output passes Studio Sound's
 * -1 dB limiter; mix 0 is the dry signal exactly, unextended.
 * The effects rack's reverb is a Freeverb comb network with no
 * wet-only path, so convolution here reuses the shared FFT from
 * noise-reduction instead of forking a second reverb.
 *
 * Honest limits: the impulse is generated noise, not a recording
 * of a real room, so the swell is a smooth wash rather than a
 * recognisable space. It works best on sparse phrases — a line
 * with gaps to swell into. Dense, continuous audio turns to
 * wash because every sound's swell overlaps the last. Free,
 * browser-local, nothing leaves the device until Save.
 */

export type ReverseSwellSettings = {
  /** Swell (impulse) length in seconds, 0.5–6. */
  lengthSec: number;
  /** Swell level against the dry take, 0–100%. 0 = dry. */
  mix: number;
  /** Trim near-silence before the swell starts. */
  trimLead: boolean;
};

export const REVERSE_SWELL_DEFAULTS: ReverseSwellSettings = {
  lengthSec: 2.5,
  mix: 45,
  trimLead: false,
};

export const REVERSE_SWELL_LIMITS = {
  lengthSec: { min: 0.5, max: 6 },
  mix: { min: 0, max: 100 },
} as const;

export type ReverseSwellPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: ReverseSwellSettings;
};

export const REVERSE_SWELL_PRESETS: ReverseSwellPreset[] = [
  {
    id: "vocal-swell",
    name: "Vocal swell",
    blurb: "The classic: a 2.5-second ghost of the line rises into each phrase. Best with gaps between lines.",
    settings: { lengthSec: 2.5, mix: 45, trimLead: false },
  },
  {
    id: "ghost-intro",
    name: "Ghost intro",
    blurb: "Long and loud — the voice haunts the seconds before it arrives. Made for intros and reveals.",
    settings: { lengthSec: 4.5, mix: 65, trimLead: true },
  },
  {
    id: "cinematic-rise",
    name: "Cinematic rise",
    blurb: "A full six-second build into the first hit. Trailer energy; dense audio will wash out.",
    settings: { lengthSec: 6, mix: 55, trimLead: true },
  },
  {
    id: "subtle-glue",
    name: "Subtle glue",
    blurb: "A short, quiet pre-echo that glues phrases together without announcing itself.",
    settings: { lengthSec: 1.2, mix: 25, trimLead: false },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** Clamp settings into range; junk falls back to the defaults. */
export function sanitizeReverseSwell(
  settings: Partial<ReverseSwellSettings>,
): ReverseSwellSettings {
  return {
    lengthSec:
      Math.round(
        clamp(
          settings.lengthSec ?? REVERSE_SWELL_DEFAULTS.lengthSec,
          REVERSE_SWELL_LIMITS.lengthSec.min,
          REVERSE_SWELL_LIMITS.lengthSec.max,
          REVERSE_SWELL_DEFAULTS.lengthSec,
        ) * 10,
      ) / 10,
    mix: Math.round(
      clamp(
        settings.mix ?? REVERSE_SWELL_DEFAULTS.mix,
        REVERSE_SWELL_LIMITS.mix.min,
        REVERSE_SWELL_LIMITS.mix.max,
        REVERSE_SWELL_DEFAULTS.mix,
      ),
    ),
    trimLead: settings.trimLead === true,
  };
}

export function matchingReverseSwellPreset(
  settings: ReverseSwellSettings,
): ReverseSwellPreset | null {
  const clean = sanitizeReverseSwell(settings);
  return (
    REVERSE_SWELL_PRESETS.find((p) => {
      const preset = sanitizeReverseSwell(p.settings);
      return (
        preset.lengthSec === clean.lengthSec &&
        preset.mix === clean.mix &&
        preset.trimLead === clean.trimLead
      );
    }) ?? null
  );
}

/** Deterministic PRNG so renders are reproducible (and testable). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generated impulse: white noise through a one-pole lowpass (so
 * the tail darkens like a room, not hiss) under an exponential
 * decay reaching about -39 dB at the end. Energy-normalised so
 * swell level is comparable across lengths. Different seed per
 * channel gives a decorrelated stereo wash.
 */
export function swellImpulse(lengthSamples: number, channelIndex: number): Float32Array {
  const n = Math.max(1, Math.floor(lengthSamples));
  const rand = mulberry32(0x9e3779b9 ^ (channelIndex * 0x85ebca6b));
  const ir = new Float32Array(n);
  let lp = 0;
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const white = rand() * 2 - 1;
    lp += 0.25 * (white - lp);
    const decay = Math.exp((-4.5 * i) / n);
    ir[i] = lp * decay;
    energy += ir[i]! * ir[i]!;
  }
  const scale = energy > 0 ? 1 / Math.sqrt(energy) : 0;
  for (let i = 0; i < n; i++) ir[i] = ir[i]! * scale;
  return ir;
}

const nextPow2 = (v: number) => {
  let p = 1;
  while (p < v) p <<= 1;
  return p;
};

/** FFT overlap-add convolution; output length = a + b - 1. */
export function convolve(signal: Float32Array, ir: Float32Array): Float32Array {
  const n = signal.length;
  const m = ir.length;
  const out = new Float32Array(Math.max(0, n + m - 1));
  if (n === 0 || m === 0) return out;
  const block = Math.max(4096, nextPow2(m));
  const size = nextPow2(block + m);
  const irRe = new Float32Array(size);
  const irIm = new Float32Array(size);
  irRe.set(ir);
  fft(irRe, irIm);
  for (let start = 0; start < n; start += block) {
    const re = new Float32Array(size);
    const im = new Float32Array(size);
    re.set(signal.subarray(start, Math.min(n, start + block)));
    fft(re, im);
    for (let i = 0; i < size; i++) {
      const aRe = re[i]!;
      const aIm = im[i]!;
      re[i] = aRe * irRe[i]! - aIm * irIm[i]!;
      im[i] = aRe * irIm[i]! + aIm * irRe[i]!;
    }
    fft(re, im, true);
    const upto = Math.min(out.length - start, size);
    for (let i = 0; i < upto; i++) out[start + i] = out[start + i]! + re[i]!;
  }
  return out;
}

const reversed = (ch: Float32Array) => Float32Array.from(ch).reverse();

/** Samples the swell adds before the dry take (0 at mix 0). */
export function swellExtensionSamples(
  settings: Partial<ReverseSwellSettings>,
  sampleRate: number,
): number {
  const clean = sanitizeReverseSwell(settings);
  if (clean.mix === 0) return 0;
  return Math.round(clean.lengthSec * sampleRate);
}

/**
 * Render dry + reverse swell, always stereo out. Mix 0 is the
 * dry signal exactly (mono duplicated), no extension, no
 * limiter. Otherwise each channel is reversed, convolved with
 * its generated impulse and reversed back; the wet wash lands
 * before each sound, the dry take sits after the swell length,
 * and the sum passes the -1 dB limiter. Output length is
 * input + swell length (less any trimmed lead silence).
 */
export function renderReverseSwell(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<ReverseSwellSettings>,
): Float32Array[] {
  const clean = sanitizeReverseSwell(settings);
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  if (clean.mix === 0 || left.length === 0) return [left.slice(), right.slice()];

  const irSamples = Math.round(clean.lengthSec * sampleRate);
  const outLength = left.length + irSamples;
  const mix = clean.mix / 100;
  const rendered = [left, right].map((dry, channelIndex) => {
    const wetReversed = convolve(reversed(dry), swellImpulse(irSamples, channelIndex));
    const wet = reversed(wetReversed); // length n + ir - 1, swell first
    const out = new Float32Array(outLength);
    for (let i = 0; i < wet.length; i++) out[i] = mix * wet[i]!;
    for (let i = 0; i < dry.length; i++) out[irSamples + i] = out[irSamples + i]! + dry[i]!;
    return out;
  });

  let [outL, outR] = rendered as [Float32Array, Float32Array];
  if (clean.trimLead) {
    // Cut near-silence before the swell audibly starts (-60 dBFS,
    // 10 ms pad) so a late first phrase doesn't leave dead air.
    const threshold = 0.001;
    let first = outLength;
    for (let i = 0; i < outLength; i++) {
      if (Math.abs(outL[i]!) > threshold || Math.abs(outR[i]!) > threshold) {
        first = i;
        break;
      }
    }
    const start = Math.max(0, first - Math.round(sampleRate * 0.01));
    if (start > 0 && first < outLength) {
      outL = outL.slice(start);
      outR = outR.slice(start);
    }
  }
  return applyLimiter([outL, outR], sampleRate);
}

export function reverseSwellLabel(settings: ReverseSwellSettings): string {
  const preset = matchingReverseSwellPreset(settings);
  return `Reverse swell · ${preset ? preset.name : "custom"}`;
}

export function reverseSwellFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-reverse-swell.${ext}`;
}

export function reverseSwellSummary(
  settings: ReverseSwellSettings,
  inputSeconds: number,
  monoIn: boolean,
): string {
  const clean = sanitizeReverseSwell(settings);
  if (clean.mix === 0) return "Swell mix is 0% — this renders the dry recording unchanged.";
  const preset = matchingReverseSwellPreset(clean);
  const name = preset ? `${preset.name} preset` : "Custom swell";
  const out = inputSeconds + clean.lengthSec;
  return `${name}: a ${clean.lengthSec.toFixed(1)}s generated-reverb swell rises into each sound at ${clean.mix}% under the dry take${monoIn ? ", stereo out from your mono recording" : ""}. Output runs about ${out.toFixed(1)}s — the swell needs its seconds before the first sound.`;
}
