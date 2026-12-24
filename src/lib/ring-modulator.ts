import { applyLimiter } from "@/lib/enhance";

/**
 * Ring modulator maker (Studio Sound) — multiplies your
 * audio by a carrier oscillator, replacing the original
 * pitch with sum-and-difference sidebands: metallic,
 * bell-like, Dalek-ish, or (at a few Hz) tremolo-ish.
 *
 * Honest limits: classic DSP multiplication, not a
 * modelled pedal or studio unit. Dalek-ish is a labelled
 * approximation (a ~30 Hz carrier is the famous recipe,
 * but this is not the BBC effect and adds no formant or
 * pitch flattening). Sidebands are inharmonic, so speech
 * intelligibility drops fast at high mix — blend dry back
 * in if words disappear. Mix 0 is exact identity.
 * Free, browser-local.
 */

export type RingWave = "sine" | "triangle";

export type RingSettings = {
  wave: RingWave;
  /** Carrier frequency Hz, 1–2000 (log slider in UI). */
  frequency: number;
  /** Wet blend 0–100. */
  mix: number;
};

export const RING_DEFAULTS: RingSettings = {
  wave: "sine",
  frequency: 30,
  mix: 85,
};

export type RingPreset = { id: string; name: string; blurb: string; settings: RingSettings };

export const RING_PRESETS: RingPreset[] = [
  {
    id: "dalek-ish",
    name: "Dalek-ish",
    blurb: "30 Hz sine carrier, the famous sci-fi recipe — an approximation, not the BBC effect.",
    settings: { ...RING_DEFAULTS },
  },
  {
    id: "robot-bell",
    name: "Robot bell",
    blurb: "Mid carrier with triangle edge: clangy, bell-like sidebands on every note.",
    settings: { wave: "triangle", frequency: 220, mix: 70 },
  },
  {
    id: "metallic",
    name: "Metallic",
    blurb: "High carrier, partial mix — a steel sheen over the original sound.",
    settings: { wave: "sine", frequency: 800, mix: 55 },
  },
  {
    id: "tremolo-ish",
    name: "Tremolo-ish low",
    blurb: "6 Hz carrier: slow pulsing like tremolo, but bipolar — the waveform flips each cycle.",
    settings: { wave: "sine", frequency: 6, mix: 100 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export const RING_MIN_HZ = 1;
export const RING_MAX_HZ = 2000;

export function sanitizeRing(settings: Partial<RingSettings>): RingSettings {
  const d = RING_DEFAULTS;
  return {
    wave: settings.wave === "triangle" || settings.wave === "sine" ? settings.wave : d.wave,
    frequency:
      Math.round(clamp(settings.frequency ?? d.frequency, RING_MIN_HZ, RING_MAX_HZ, d.frequency) * 10) / 10,
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 100, d.mix)),
  };
}

export function matchingRingPreset(settings: RingSettings): RingPreset | null {
  const clean = sanitizeRing(settings);
  return (
    RING_PRESETS.find((p) => {
      const s = sanitizeRing(p.settings);
      return (Object.keys(clean) as (keyof RingSettings)[]).every((k) => s[k] === clean[k]);
    }) ?? null
  );
}

/** Carrier sample at a phase in cycles (0..1 wraps). */
export function ringCarrier(wave: RingWave, phase: number): number {
  const p = phase - Math.floor(phase);
  if (wave === "triangle") return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
  return Math.sin(2 * Math.PI * p);
}

/** Log slider position 0..100 <-> carrier Hz, for the UI. */
export function ringSliderToHz(position: number): number {
  const p = Math.min(100, Math.max(0, position)) / 100;
  return RING_MIN_HZ * Math.pow(RING_MAX_HZ / RING_MIN_HZ, p);
}
export function ringHzToSlider(hz: number): number {
  const f = clamp(hz, RING_MIN_HZ, RING_MAX_HZ, RING_DEFAULTS.frequency);
  return (Math.log(f / RING_MIN_HZ) / Math.log(RING_MAX_HZ / RING_MIN_HZ)) * 100;
}

/**
 * Render ring modulation. Mix 0 returns an exact copy.
 * One carrier phase shared across channels so stereo
 * stays coherent; -1 dB limiter; same length out as in.
 */
export function renderRingModulator(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<RingSettings>,
): Float32Array[] {
  const s = sanitizeRing(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0)
    return channels.map((c) => c.slice());

  const wetGain = s.mix / 100;
  const phaseStep = s.frequency / sampleRate;
  const out = channels.map((channel) => {
    const rendered = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = channel[i]!;
      const wet = x * ringCarrier(s.wave, i * phaseStep);
      rendered[i] = x * (1 - wetGain) + wet * wetGain;
    }
    return rendered;
  });
  return applyLimiter(out, sampleRate);
}

export function ringLabel(settings: RingSettings): string {
  const preset = matchingRingPreset(settings);
  return `Ring mod · ${preset ? preset.name : "Custom"}`;
}

export function ringFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-ring-mod.${ext}`;
}

export function ringSummary(settings: RingSettings): string {
  const s = sanitizeRing(settings);
  if (s.mix <= 0) return "Mix at zero — this renders the original unchanged.";
  const preset = matchingRingPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const hz = s.frequency < 10 ? s.frequency.toFixed(1) : String(Math.round(s.frequency));
  return `${name}: ${hz} Hz ${s.wave} carrier multiplied into your audio, ${s.mix}% mix. Classic DSP — Dalek-ish is an approximation, not the BBC effect, and inharmonic sidebands hurt speech intelligibility at high mix.`;
}
