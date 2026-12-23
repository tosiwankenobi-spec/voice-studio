import { applyLimiter } from "@/lib/enhance";

/**
 * Chorus maker (Studio Sound) — modulated-delay chorus: 1–4
 * voices read a short delay line (18 ms centre) at LFO-swept
 * offsets, phase-spread so the copies drift against the dry
 * sound and each other. That constant slow detune is the
 * shimmer; the Vocal doubler (ADT) is the static cousin — one
 * fixed-offset copy, no movement.
 *
 * Honest limits: classic modulated delay, not modelled
 * hardware. Deep/fast settings turn seasick and smear
 * transients; on speech keep it gentle or use the doubler.
 * Mix 0% is exact identity. Free, browser-local.
 */

export type ChorusSettings = {
  /** LFO rate in Hz, 0.05–5. */
  rateHz: number;
  /** Delay sweep depth in ms either side of centre, 0–15. */
  depthMs: number;
  /** Modulated voices, 1–4. */
  voices: number;
  /** Wet mix 0–0.8. 0 is exact identity. */
  mix: number;
  /** Light feedback into the delay line, 0–0.5. */
  feedback: number;
};

export const CHORUS_DEFAULTS: ChorusSettings = {
  rateHz: 0.4,
  depthMs: 3,
  voices: 2,
  mix: 0.35,
  feedback: 0,
};

export type ChorusPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: ChorusSettings;
};

export const CHORUS_PRESETS: ChorusPreset[] = [
  {
    id: "gentle",
    name: "Gentle chorus",
    blurb: "Slow, shallow shimmer that thickens without wobbling.",
    settings: { ...CHORUS_DEFAULTS },
  },
  {
    id: "eighties",
    name: "80s chorus",
    blurb: "The glossy, obvious sweep — clean guitar and synth territory.",
    settings: { rateHz: 0.8, depthMs: 6, voices: 2, mix: 0.5, feedback: 0.15 },
  },
  {
    id: "ensemble",
    name: "Ensemble",
    blurb: "Four phase-spread voices — one part reads as a small section.",
    settings: { rateHz: 0.25, depthMs: 8, voices: 4, mix: 0.55, feedback: 0.1 },
  },
  {
    id: "detune-widen",
    name: "Detune widen",
    blurb: "Very slow and shallow: width and size, almost no audible wobble.",
    settings: { rateHz: 0.08, depthMs: 2.5, voices: 2, mix: 0.45, feedback: 0 },
  },
];

/** Centre delay the LFO sweeps around, in ms. */
export const CHORUS_CENTRE_MS = 18;

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeChorus(settings: Partial<ChorusSettings>): ChorusSettings {
  const d = CHORUS_DEFAULTS;
  return {
    rateHz: Math.round(clamp(settings.rateHz ?? d.rateHz, 0.05, 5, d.rateHz) * 100) / 100,
    depthMs: Math.round(clamp(settings.depthMs ?? d.depthMs, 0, 15, d.depthMs) * 10) / 10,
    voices: Math.round(clamp(settings.voices ?? d.voices, 1, 4, d.voices)),
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 0.8, d.mix) * 100) / 100,
    feedback: Math.round(clamp(settings.feedback ?? d.feedback, 0, 0.5, d.feedback) * 100) / 100,
  };
}

export function matchingChorusPreset(settings: ChorusSettings): ChorusPreset | null {
  const clean = sanitizeChorus(settings);
  return (
    CHORUS_PRESETS.find((p) => {
      const s = sanitizeChorus(p.settings);
      return (Object.keys(clean) as (keyof ChorusSettings)[]).every((k) => s[k] === clean[k]);
    }) ?? null
  );
}

/**
 * Render dry + chorus, always stereo out when the mix is up
 * (mono in: dry centre, voices phase-spread across the sides
 * so the shimmer decorrelates). Each channel runs its own
 * delay line; voice v on channel c sweeps at phase
 * 2π·v/voices + c·π/voices. Wet is averaged over voices,
 * dry*(1-mix) + wet*mix, -1 dB limiter. Mix 0 returns an
 * exact copy, shape kept. Same length out as in.
 */
export function renderChorus(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<ChorusSettings>,
): Float32Array[] {
  const s = sanitizeChorus(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0) return channels.map((c) => c.slice());

  const centre = (CHORUS_CENTRE_MS / 1000) * sampleRate;
  const depth = (s.depthMs / 1000) * sampleRate;
  const bufferSize = Math.ceil(centre + depth) + 2;

  const renderChannel = (dry: Float32Array, channelIndex: number): Float32Array => {
    const buffer = new Float32Array(bufferSize);
    let write = 0;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let wet = 0;
      for (let v = 0; v < s.voices; v++) {
        const phase = (2 * Math.PI * v) / s.voices + (channelIndex * Math.PI) / s.voices;
        const delay =
          centre + depth * Math.sin(2 * Math.PI * s.rateHz * (i / sampleRate) + phase);
        const readPos = write - delay;
        const base = Math.floor(readPos);
        const frac = readPos - base;
        const idx = ((base % bufferSize) + bufferSize) % bufferSize;
        const next = (idx + 1) % bufferSize;
        wet += buffer[idx]! * (1 - frac) + buffer[next]! * frac;
      }
      wet /= s.voices;
      buffer[write] = dry[i]! + wet * s.feedback;
      write = (write + 1) % bufferSize;
      out[i] = dry[i]! * (1 - s.mix) + wet * s.mix;
    }
    return out;
  };

  const left = channels[0]!;
  const right = channels[1] ?? left;
  return applyLimiter([renderChannel(left, 0), renderChannel(right, 1)], sampleRate);
}

export function chorusLabel(settings: ChorusSettings): string {
  const preset = matchingChorusPreset(settings);
  return `Chorus · ${preset ? preset.name : "Custom"}`;
}

export function chorusFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-chorus.${ext}`;
}

export function chorusSummary(settings: ChorusSettings): string {
  const s = sanitizeChorus(settings);
  if (s.mix <= 0) return "Mix at zero — this renders the original unchanged.";
  const preset = matchingChorusPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom chorus";
  return `${name}: ${s.voices} modulated voice${s.voices === 1 ? "" : "s"} sweeping ${s.depthMs.toFixed(1)} ms at ${s.rateHz.toFixed(2)} Hz, ${Math.round(s.mix * 100)}% mix${s.feedback > 0 ? `, ${Math.round(s.feedback * 100)}% feedback` : ""}. Unlike the static Vocal doubler, the copies keep drifting — that movement is the shimmer.`;
}
