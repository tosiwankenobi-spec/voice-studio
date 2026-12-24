import { applyLimiter } from "@/lib/enhance";

/**
 * Vibrato maker (Studio Sound) — modulated-delay pitch
 * vibrato: the whole signal is read through a delay line
 * whose length wobbles at the LFO rate, so pitch rises and
 * falls by the chosen depth in cents. 100% mix is true
 * vibrato; partial mix against dry is chorus territory.
 *
 * Honest limits: classic modulated delay, not a modelled
 * Leslie or a singer's natural vibrato — Leslie-ish has no
 * rotating speaker, stereo swirl or amplitude wobble, and
 * deep/slow settings go seasick on speech. Mix 0 or depth
 * 0 is exact identity. Free, browser-local.
 */

export type VibratoShape = "sine" | "triangle";

export type VibratoSettings = {
  /** LFO rate in Hz, 0.1–12. */
  rate: number;
  /** Pitch depth in cents, 0–200. */
  depth: number;
  shape: VibratoShape;
  /** Wet blend 0–100 (100 = true vibrato). */
  mix: number;
};

export const VIBRATO_DEFAULTS: VibratoSettings = {
  rate: 5,
  depth: 25,
  shape: "sine",
  mix: 100,
};

export type VibratoPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: VibratoSettings;
};

export const VIBRATO_PRESETS: VibratoPreset[] = [
  {
    id: "gentle-vocal",
    name: "Gentle vocal",
    blurb: "5 Hz, ±25 cents, fully wet: a singerly wobble on a held note.",
    settings: { ...VIBRATO_DEFAULTS },
  },
  {
    id: "wide-chorus-vibrato",
    name: "Wide chorus-vibrato",
    blurb: "0.8 Hz, ±60 cents at half mix: slow drift against the dry signal, chorus-adjacent.",
    settings: { rate: 0.8, depth: 60, shape: "sine", mix: 50 },
  },
  {
    id: "seasick",
    name: "Seasick",
    blurb: "0.4 Hz, ±150 cents, fully wet: warped-tape pitch sway. Speech will not thank you.",
    settings: { rate: 0.4, depth: 150, shape: "sine", mix: 100 },
  },
  {
    id: "leslie-ish",
    name: "Leslie-ish",
    blurb: "6.5 Hz triangle, ±80 cents at 70% mix: pitch wobble only — no rotating speaker or stereo swirl, an approximation.",
    settings: { rate: 6.5, depth: 80, shape: "triangle", mix: 70 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export const VIBRATO_MIN_RATE = 0.1;
export const VIBRATO_MAX_RATE = 12;
export const VIBRATO_MAX_DEPTH = 200;

export function sanitizeVibrato(settings: Partial<VibratoSettings>): VibratoSettings {
  const d = VIBRATO_DEFAULTS;
  return {
    rate:
      Math.round(
        clamp(settings.rate ?? d.rate, VIBRATO_MIN_RATE, VIBRATO_MAX_RATE, d.rate) * 10,
      ) / 10,
    depth: Math.round(clamp(settings.depth ?? d.depth, 0, VIBRATO_MAX_DEPTH, d.depth)),
    shape: settings.shape === "triangle" ? "triangle" : "sine",
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 100, d.mix)),
  };
}

export function matchingVibratoPreset(settings: VibratoSettings): VibratoPreset | null {
  const clean = sanitizeVibrato(settings);
  return (
    VIBRATO_PRESETS.find((p) => {
      const s = sanitizeVibrato(p.settings);
      return (
        s.rate === clean.rate &&
        s.depth === clean.depth &&
        s.shape === clean.shape &&
        s.mix === clean.mix
      );
    }) ?? null
  );
}

/**
 * Delay-modulation amplitude in seconds for a pitch depth:
 * pitch ratio ≈ 1 + d(delay)/dt, so for delay A·sin(2πrt)
 * the peak ratio is 1 + A·2πr. Solve A from cents, capped
 * so very slow/deep settings stay a sane delay line.
 */
export function vibratoDelayAmplitude(depthCents: number, rateHz: number): number {
  const ratio = Math.pow(2, depthCents / 1200) - 1;
  const a = ratio / (2 * Math.PI * Math.max(rateHz, VIBRATO_MIN_RATE));
  return Math.min(a, 0.02);
}

const lfo = (shape: VibratoShape, phase: number): number =>
  shape === "triangle"
    ? (2 / Math.PI) * Math.asin(Math.sin(phase))
    : Math.sin(phase);

/** Cubic (Catmull-Rom) interpolation at fractional index. */
function sampleAt(channel: Float32Array, pos: number): number {
  const n = channel.length;
  if (pos < 0 || pos > n - 1) return 0;
  const i = Math.floor(pos);
  const frac = pos - i;
  const at = (j: number) => (j >= 0 && j < n ? channel[j]! : 0);
  const p0 = at(i - 1);
  const p1 = at(i);
  const p2 = at(i + 1);
  const p3 = at(i + 2);
  return (
    p1 +
    0.5 *
      frac *
      (p2 - p0 + frac * (2 * p0 - 5 * p1 + 4 * p2 - p3 + frac * (3 * (p1 - p2) + p3 - p0)))
  );
}

/**
 * Render modulated-delay vibrato. Same LFO phase on every
 * channel (pitch wobble, not stereo chorus). Mix 0 or
 * depth 0 = exact copy. -1 dB limiter; same length out.
 */
export function renderVibrato(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<VibratoSettings>,
): Float32Array[] {
  const s = sanitizeVibrato(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0 || s.depth <= 0)
    return channels.map((c) => c.slice());

  const amplitude = vibratoDelayAmplitude(s.depth, s.rate) * sampleRate;
  const base = amplitude + 0.001 * sampleRate;
  const wetGain = s.mix / 100;
  const omega = (2 * Math.PI * s.rate) / sampleRate;
  const out = channels.map((channel) => {
    const rendered = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const delay = base + amplitude * lfo(s.shape, omega * i);
      const wet = sampleAt(channel, i - delay);
      rendered[i] = channel[i]! * (1 - wetGain) + wet * wetGain;
    }
    return rendered;
  });
  return applyLimiter(out, sampleRate);
}

export function vibratoLabel(settings: VibratoSettings): string {
  const preset = matchingVibratoPreset(settings);
  return `Vibrato · ${preset ? preset.name : "Custom"}`;
}

export function vibratoFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-vibrato.${ext}`;
}

export function vibratoSummary(settings: VibratoSettings): string {
  const s = sanitizeVibrato(settings);
  if (s.mix <= 0 || s.depth <= 0)
    return "Depth or mix at zero — this renders the original unchanged.";
  const preset = matchingVibratoPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const kind = s.mix >= 100 ? "true vibrato (fully wet)" : "blended against dry (chorus territory)";
  return `${name}: pitch wobbles ±${s.depth} cents at ${s.rate} Hz (${s.shape}), ${s.mix}% mix — ${kind}. Classic modulated delay, not a modelled Leslie.`;
}
