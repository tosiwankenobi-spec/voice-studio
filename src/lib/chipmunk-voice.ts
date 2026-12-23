import { applyLimiter } from "@/lib/enhance";
import { pitchShiftChannel } from "@/lib/pitch-shift";
import { resampleChannel } from "@/lib/speed-change";

/**
 * Chipmunk voice maker (Studio Sound) — counterpart to the
 * deep voice maker. Pitch up (reusing the pitch shifter),
 * brightness shelf, optional varispeed speed-up (pitch and
 * tempo rise together, clip gets shorter). All-zero settings
 * are exact identity.
 *
 * Honest limits: formants shift up with pitch (no true
 * formant preservation), extreme settings turn into an
 * unintelligible squeak, and Nightcore-ish is an
 * approximation of the genre edit, not the real thing.
 * Free, browser-local.
 */

export type ChipmunkSettings = {
  /** Pitch shift semitones 0..+12 (half steps). */
  semitones: number;
  /** Brightness shelf boost 0–12 dB. */
  brightness: number;
  /** Varispeed: speed up instead of pitch-shift (shorter clip). */
  speedUp: boolean;
};

export const CHIPMUNK_DEFAULTS: ChipmunkSettings = {
  semitones: 7,
  brightness: 6,
  speedUp: false,
};

export type ChipmunkPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: ChipmunkSettings;
};

export const CHIPMUNK_PRESETS: ChipmunkPreset[] = [
  {
    id: "chipmunk",
    name: "Chipmunk",
    blurb: "Seven semitones up with brightness — the classic squeak.",
    settings: { ...CHIPMUNK_DEFAULTS },
  },
  {
    id: "cartoon",
    name: "Cartoon",
    blurb: "Gentle five-semitone lift — animated, still clearly you.",
    settings: { semitones: 5, brightness: 4, speedUp: false },
  },
  {
    id: "fairy",
    name: "Fairy",
    blurb: "Nine semitones up, extra sparkle — tiny and magical.",
    settings: { semitones: 9, brightness: 8, speedUp: false },
  },
  {
    id: "nightcore-ish",
    name: "Nightcore-ish",
    blurb: "Varispeed speed-up, pitch and tempo together — an approximation.",
    settings: { semitones: 4, brightness: 3, speedUp: true },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeChipmunk(settings: Partial<ChipmunkSettings>): ChipmunkSettings {
  const d = CHIPMUNK_DEFAULTS;
  return {
    semitones:
      Math.round(clamp(settings.semitones ?? d.semitones, 0, 12, d.semitones) * 2) / 2 + 0,
    brightness: Math.round(clamp(settings.brightness ?? d.brightness, 0, 12, d.brightness) * 2) / 2,
    speedUp: settings.speedUp ?? d.speedUp,
  };
}

export function matchingChipmunkPreset(settings: ChipmunkSettings): ChipmunkPreset | null {
  const clean = sanitizeChipmunk(settings);
  return (
    CHIPMUNK_PRESETS.find((p) => {
      const s = sanitizeChipmunk(p.settings);
      return (Object.keys(clean) as (keyof ChipmunkSettings)[]).every((k) => s[k] === clean[k]);
    }) ?? null
  );
}

function isIdentity(s: ChipmunkSettings): boolean {
  return s.semitones === 0 && s.brightness === 0;
}

/** Varispeed factor for a semitone lift (2^(st/12)). */
export function chipmunkSpeedFactor(semitones: number): number {
  return Math.pow(2, clamp(semitones, 0, 12, 0) / 12);
}

/** Output seconds for a source length under these settings. */
export function chipmunkOutputSeconds(seconds: number, settings: Partial<ChipmunkSettings>): number {
  const clean = sanitizeChipmunk(settings);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return clean.speedUp ? seconds / chipmunkSpeedFactor(clean.semitones) : seconds;
}

function renderChannel(ch: Float32Array, sampleRate: number, s: ChipmunkSettings): Float32Array {
  const shifted =
    s.semitones === 0
      ? ch.slice()
      : s.speedUp
        ? resampleChannel(ch, chipmunkSpeedFactor(s.semitones))
        : pitchShiftChannel(ch, s.semitones);
  const out = new Float32Array(shifted.length);
  // One-pole low-pass at ~4 kHz; brightness adds the high part back boosted.
  const lpCoeff = 1 - Math.exp((-2 * Math.PI * 4000) / sampleRate);
  const brightGain = Math.pow(10, s.brightness / 20) - 1;
  let lp = 0;
  for (let i = 0; i < shifted.length; i++) {
    const x = shifted[i]!;
    lp += lpCoeff * (x - lp);
    out[i] = x + brightGain * (x - lp);
  }
  return out;
}

/**
 * Render chipmunk voice. Channel count preserved; length
 * preserved unless speedUp varispeed shortens it. All-zero
 * settings return an exact copy, no limiter. Otherwise -1 dB.
 */
export function renderChipmunk(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<ChipmunkSettings>,
): Float32Array[] {
  const clean = sanitizeChipmunk(settings);
  const left = channels[0] ?? new Float32Array(0);
  if (left.length === 0 || isIdentity(clean)) return channels.map((c) => c.slice());
  return applyLimiter(
    channels.map((ch) => renderChannel(ch, sampleRate, clean)),
    sampleRate,
  );
}

export function chipmunkLabel(settings: ChipmunkSettings): string {
  const preset = matchingChipmunkPreset(settings);
  return `Chipmunk · ${preset ? preset.name : "Custom"}`;
}

export function chipmunkFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-chipmunk.${ext}`;
}

export function chipmunkSummary(settings: ChipmunkSettings): string {
  const clean = sanitizeChipmunk(settings);
  if (isIdentity(clean)) return "Everything at zero — this renders the original unchanged.";
  const preset = matchingChipmunkPreset(clean);
  const name = preset ? `${preset.name} preset` : "Custom";
  const mode = clean.speedUp
    ? " Varispeed: pitch and tempo rise together, so the clip gets shorter."
    : "";
  return `${name}: pitch +${clean.semitones} semitones, +${clean.brightness} dB brightness.${mode} Formants shift up with pitch, so extreme settings squeak and can turn unintelligible.`;
}
