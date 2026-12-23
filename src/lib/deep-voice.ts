import { applyLimiter } from "@/lib/enhance";
import { pitchShiftChannel } from "@/lib/pitch-shift";

/**
 * Deep voice maker (Studio Sound) — pitch down (reusing the
 * pitch shifter), bass shelf weight, tanh glue, optional
 * octave-down layer and a bandpass "anonymous" narrowing.
 * All-zero settings are exact identity.
 *
 * Honest limits: formants shift with pitch (no true formant
 * preservation), extreme settings get unintelligible, and the
 * Anonymous preset is a disguise effect, not identity
 * protection — voice recognition may still match the speaker.
 * Free, browser-local.
 */

export type DeepVoiceSettings = {
  /** Pitch shift semitones -12..0 (half steps). */
  semitones: number;
  /** Bass shelf boost 0–12 dB. */
  bass: number;
  /** Saturation/compression glue 0–100%. */
  glue: number;
  /** Octave-down layer level 0–100%. */
  octave: number;
  /** Bandpass narrowing 0–100% (anonymous preset). */
  bandpass: number;
};

export const DEEP_VOICE_DEFAULTS: DeepVoiceSettings = {
  semitones: -4,
  bass: 8,
  glue: 40,
  octave: 25,
  bandpass: 0,
};

export type DeepVoicePreset = {
  id: string;
  name: string;
  blurb: string;
  settings: DeepVoiceSettings;
};

export const DEEP_VOICE_PRESETS: DeepVoicePreset[] = [
  {
    id: "movie-trailer",
    name: "Movie trailer",
    blurb: "Four semitones down, big bass, octave layer — in a world…",
    settings: { ...DEEP_VOICE_DEFAULTS },
  },
  {
    id: "deep-narrator",
    name: "Deep narrator",
    blurb: "Gentle two-semitone drop with warmth — still clearly you.",
    settings: { semitones: -2, bass: 5, glue: 25, octave: 0, bandpass: 0 },
  },
  {
    id: "villain",
    name: "Villain",
    blurb: "Seven semitones down, heavy glue and octave — menacing.",
    settings: { semitones: -7, bass: 10, glue: 60, octave: 40, bandpass: 0 },
  },
  {
    id: "anonymous",
    name: "Anonymous",
    blurb: "Pitch down plus bandpass narrowing — a disguise, not a guarantee.",
    settings: { semitones: -5, bass: 2, glue: 20, octave: 0, bandpass: 70 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeDeepVoice(settings: Partial<DeepVoiceSettings>): DeepVoiceSettings {
  const d = DEEP_VOICE_DEFAULTS;
  const pct = (v: number | undefined, fb: number) => Math.round(clamp(v ?? fb, 0, 100, fb));
  return {
    semitones: Math.round(clamp(settings.semitones ?? d.semitones, -12, 0, d.semitones) * 2) / 2 + 0,
    bass: Math.round(clamp(settings.bass ?? d.bass, 0, 12, d.bass) * 2) / 2,
    glue: pct(settings.glue, d.glue),
    octave: pct(settings.octave, d.octave),
    bandpass: pct(settings.bandpass, d.bandpass),
  };
}

export function matchingDeepVoicePreset(settings: DeepVoiceSettings): DeepVoicePreset | null {
  const clean = sanitizeDeepVoice(settings);
  return (
    DEEP_VOICE_PRESETS.find((p) => {
      const s = sanitizeDeepVoice(p.settings);
      return (Object.keys(clean) as (keyof DeepVoiceSettings)[]).every((k) => s[k] === clean[k]);
    }) ?? null
  );
}

function isIdentity(s: DeepVoiceSettings): boolean {
  return s.semitones === 0 && s.bass === 0 && s.glue === 0 && s.octave === 0 && s.bandpass === 0;
}

/** RBJ bandpass (constant 0 dB peak gain), centre 900 Hz. */
function bandpassCoeffs(sampleRate: number) {
  const freq = 900;
  const q = 0.7;
  const w = (2 * Math.PI * freq) / sampleRate;
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  return { b0: alpha / a0, b2: -alpha / a0, a1: (-2 * Math.cos(w)) / a0, a2: (1 - alpha) / a0 };
}

function renderChannel(ch: Float32Array, sampleRate: number, s: DeepVoiceSettings): Float32Array {
  const shifted = s.semitones === 0 ? ch.slice() : pitchShiftChannel(ch, s.semitones);
  const octaveLayer = s.octave > 0 ? pitchShiftChannel(ch, -12) : null;
  const out = new Float32Array(ch.length);
  // One-pole low-pass at ~150 Hz for the bass shelf.
  const lpCoeff = 1 - Math.exp((-2 * Math.PI * 150) / sampleRate);
  const bassGain = Math.pow(10, s.bass / 20) - 1;
  const bp = bandpassCoeffs(sampleRate);
  const bpAmt = s.bandpass / 100;
  const drive = 1 + (s.glue / 100) * 2.5;
  let lp = 0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < ch.length; i++) {
    let x = shifted[i]!;
    if (octaveLayer) x += octaveLayer[i]! * (s.octave / 100) * 0.7;
    lp += lpCoeff * (x - lp);
    x = x + bassGain * lp;
    if (bpAmt > 0) {
      const filtered = bp.b0 * x + bp.b2 * x2 - bp.a1 * y1 - bp.a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = filtered;
      x = x * (1 - bpAmt) + filtered * bpAmt * 1.8;
    }
    if (s.glue > 0) x = Math.tanh(x * drive) / Math.tanh(drive * 0.8);
    out[i] = x;
  }
  return out;
}

/**
 * Render deep voice. Channel count/length preserved; all-zero
 * settings return an exact copy, no limiter. Otherwise -1 dB.
 */
export function renderDeepVoice(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<DeepVoiceSettings>,
): Float32Array[] {
  const clean = sanitizeDeepVoice(settings);
  const left = channels[0] ?? new Float32Array(0);
  if (left.length === 0 || isIdentity(clean)) return channels.map((c) => c.slice());
  return applyLimiter(
    channels.map((ch) => renderChannel(ch, sampleRate, clean)),
    sampleRate,
  );
}

export function deepVoiceLabel(settings: DeepVoiceSettings): string {
  const preset = matchingDeepVoicePreset(settings);
  return `Deep voice · ${preset ? preset.name : "Custom"}`;
}

export function deepVoiceFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-deep-voice.${ext}`;
}

export function deepVoiceSummary(settings: DeepVoiceSettings): string {
  const clean = sanitizeDeepVoice(settings);
  if (isIdentity(clean)) return "Everything at zero — this renders the original unchanged.";
  const preset = matchingDeepVoicePreset(clean);
  const name = preset ? `${preset.name} preset` : "Custom";
  const anon =
    clean.bandpass > 0
      ? " Bandpass narrowing disguises the voice but is not identity protection — recognition may still match you."
      : "";
  return `${name}: pitch ${clean.semitones} semitones, +${clean.bass} dB bass, ${clean.glue}% glue, ${clean.octave}% octave-down layer. Formants shift with pitch, so extreme settings sound giant and can turn unintelligible.${anon}`;
}
