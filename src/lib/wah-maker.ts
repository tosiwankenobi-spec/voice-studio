import { applyLimiter } from "@/lib/enhance";

/**
 * Wah & auto-wah maker (Studio Sound) — a resonant bandpass
 * whose centre sweeps: parked by hand (manual), pushed by
 * how loud you play (auto-wah envelope follower), or swept
 * by an LFO. Presets: Funky auto-wah, Slow sweep,
 * Talk-box-ish and Telephone-ish.
 *
 * Honest limits: classic DSP — one state-variable bandpass,
 * not a modelled pedal, and Talk-box-ish is a vocal-ish
 * filter sweep approximation, NOT a vocoder or a real talk
 * box (no tube, no mouth shaping your voice). Mix 0 is
 * exact identity. Free, browser-local.
 */

export type WahMode = "manual" | "auto" | "lfo";

export type WahSettings = {
  mode: WahMode;
  /** Parked / centre position 0 (heel, dark) .. 100 (toe, bright). */
  position: number;
  /** Sweep depth 0–100 (auto/LFO travel). */
  depth: number;
  /** LFO rate Hz 0.05–8. */
  rate: number;
  /** Envelope sensitivity 0–100 (auto mode). */
  sensitivity: number;
  /** Resonance 0–100. */
  resonance: number;
  /** Wet blend 0–100. */
  mix: number;
};

export const WAH_DEFAULTS: WahSettings = {
  mode: "auto",
  position: 35,
  depth: 80,
  rate: 0.5,
  sensitivity: 65,
  resonance: 70,
  mix: 90,
};

export type WahPreset = { id: string; name: string; blurb: string; settings: WahSettings };

export const WAH_PRESETS: WahPreset[] = [
  {
    id: "funky-auto-wah",
    name: "Funky auto-wah",
    blurb: "Envelope follower: every loud note kicks the filter open — the funk quack.",
    settings: { ...WAH_DEFAULTS },
  },
  {
    id: "slow-sweep",
    name: "Slow sweep",
    blurb: "LFO wah drifting heel to toe over a few seconds, pedal worked by a ghost.",
    settings: { mode: "lfo", position: 50, depth: 90, rate: 0.25, sensitivity: 50, resonance: 60, mix: 85 },
  },
  {
    id: "talk-box-ish",
    name: "Talk-box-ish",
    blurb: "High-resonance envelope sweep that honks vowel-ish — an approximation, not a vocoder or real talk box.",
    settings: { mode: "auto", position: 45, depth: 70, rate: 0.5, sensitivity: 80, resonance: 95, mix: 100 },
  },
  {
    id: "telephone-ish",
    name: "Telephone-ish",
    blurb: "Parked narrow bandpass, midrange only — the down-the-line voice, approximated.",
    settings: { mode: "manual", position: 55, depth: 0, rate: 0.5, sensitivity: 50, resonance: 45, mix: 100 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeWah(settings: Partial<WahSettings>): WahSettings {
  const d = WAH_DEFAULTS;
  const modes: WahMode[] = ["manual", "auto", "lfo"];
  return {
    mode: modes.includes(settings.mode as WahMode) ? (settings.mode as WahMode) : d.mode,
    position: Math.round(clamp(settings.position ?? d.position, 0, 100, d.position)),
    depth: Math.round(clamp(settings.depth ?? d.depth, 0, 100, d.depth)),
    rate: Math.round(clamp(settings.rate ?? d.rate, 0.05, 8, d.rate) * 100) / 100,
    sensitivity: Math.round(clamp(settings.sensitivity ?? d.sensitivity, 0, 100, d.sensitivity)),
    resonance: Math.round(clamp(settings.resonance ?? d.resonance, 0, 100, d.resonance)),
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 100, d.mix)),
  };
}

export function matchingWahPreset(settings: WahSettings): WahPreset | null {
  const clean = sanitizeWah(settings);
  return (
    WAH_PRESETS.find((p) => {
      const s = sanitizeWah(p.settings);
      return (Object.keys(clean) as (keyof WahSettings)[]).every((k) => s[k] === clean[k]);
    }) ?? null
  );
}

export const WAH_MIN_HZ = 180;
export const WAH_MAX_HZ = 4200;

/** Centre frequency for a 0..1 pedal position (log sweep). */
export function wahFrequency(position01: number): number {
  const p = Math.min(1, Math.max(0, position01));
  return WAH_MIN_HZ * Math.pow(WAH_MAX_HZ / WAH_MIN_HZ, p);
}

/**
 * Pedal position 0..1 at a moment: manual parks it, LFO
 * swings around it by depth, auto pushes it up from the
 * parked spot by envelope × sensitivity × depth.
 */
export function wahPositionAt(
  settings: WahSettings,
  seconds: number,
  envelope: number,
): number {
  const s = sanitizeWah(settings);
  const base = s.position / 100;
  const depth = s.depth / 100;
  let p = base;
  if (s.mode === "lfo") {
    p = base + Math.sin(2 * Math.PI * s.rate * seconds) * 0.5 * depth;
  } else if (s.mode === "auto") {
    const drive = Math.min(1, Math.max(0, envelope) * (0.4 + (s.sensitivity / 100) * 2.2));
    p = base + drive * depth * (1 - base);
  }
  return Math.min(1, Math.max(0, p));
}

/**
 * Render wah. Mix 0 returns an exact copy. Envelope is
 * followed on the mono sum (attack fast, release slower)
 * so stereo sweeps together. State-variable bandpass per
 * channel, -1 dB limiter, same length out as in.
 */
export function renderWah(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<WahSettings>,
): Float32Array[] {
  const s = sanitizeWah(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0)
    return channels.map((c) => c.slice());

  const wetGain = s.mix / 100;
  // Q from resonance: 0.7 (gentle) .. ~12 (honking).
  const q = 0.7 + (s.resonance / 100) ** 2 * 11;
  const damp = 1 / q;
  const attack = 1 - Math.exp(-1 / (0.004 * sampleRate));
  const release = 1 - Math.exp(-1 / (0.12 * sampleRate));

  // Envelope track (mono) first so channels sweep together.
  const env = new Float32Array(n);
  let level = 0;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (const c of channels) peak = Math.max(peak, Math.abs(c[i]!));
    level += (peak > level ? attack : release) * (peak - level);
    env[i] = level;
  }

  const out = channels.map((channel) => {
    const rendered = new Float32Array(n);
    let low = 0;
    let band = 0;
    for (let i = 0; i < n; i++) {
      const fc = wahFrequency(wahPositionAt(s, i / sampleRate, env[i]!));
      const f = 2 * Math.sin((Math.PI * Math.min(fc, sampleRate * 0.45)) / sampleRate);
      const x = channel[i]!;
      const high = x - low - damp * band;
      band += f * high;
      low += f * band;
      // Band output scaled toward unity-ish; limiter guards peaks.
      const wet = band * Math.min(2.5, 0.6 + q * 0.35);
      rendered[i] = x * (1 - wetGain) + wet * wetGain;
    }
    return rendered;
  });
  return applyLimiter(out, sampleRate);
}

export function wahLabel(settings: WahSettings): string {
  const preset = matchingWahPreset(settings);
  return `Wah · ${preset ? preset.name : "Custom"}`;
}

export function wahFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-wah.${ext}`;
}

export function wahSummary(settings: WahSettings): string {
  const s = sanitizeWah(settings);
  if (s.mix <= 0) return "Mix at zero — this renders the original unchanged.";
  const preset = matchingWahPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const modeText =
    s.mode === "manual"
      ? `parked at ${s.position}% (${Math.round(wahFrequency(s.position / 100))} Hz)`
      : s.mode === "lfo"
        ? `LFO sweep at ${s.rate} Hz, ${s.depth}% depth around ${s.position}%`
        : `auto-wah envelope follower, ${s.depth}% depth, ${s.sensitivity}% sensitivity from ${s.position}%`;
  return `${name}: resonant bandpass ${modeText}, resonance ${s.resonance}%, ${s.mix}% mix. Classic DSP, not a modelled pedal — Talk-box-ish is a filter approximation, not a vocoder.`;
}
