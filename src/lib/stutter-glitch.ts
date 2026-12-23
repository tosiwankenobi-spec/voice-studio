import { applyLimiter } from "@/lib/enhance";

/**
 * Stutter & glitch maker (Studio Sound page) — rhythmic repeat
 * effect. The clip is cut into slices (a musical division at a
 * BPM, or a fixed millisecond length); with probability
 * "density" a slice is captured and repeated for the next 1–3
 * slices instead of the original audio. Options: gate shape
 * (only the first gate% of each slice sounds), pitch drop per
 * repeat (resampled slower each time), reversed repeats, and
 * stereo ping-pong repeats. The pattern is seeded, so a render
 * is reproducible — same seed, same glitches; reroll for a new
 * pattern. Wet/dry mix, -1 dB limiter, always stereo out
 * (except exact-identity renders, which keep the input shape).
 *
 * Honest limits: a destructive rhythm effect, not musical
 * intelligence — the seeded pattern does not listen to the
 * music, so repeats can land on ugly transients. Check the
 * result, reroll the seed, or lower the density. Free,
 * browser-local, nothing leaves the device until Save.
 */

export type StutterDivision = 4 | 8 | 16 | 32;

export type StutterSettings = {
  /** Slice timing: musical division at a BPM, or fixed ms. */
  mode: "bpm" | "ms";
  bpm: number;
  division: StutterDivision;
  sliceMs: number;
  /** Chance a slice is captured and repeated, 0–100%. */
  density: number;
  /** Audible portion of each slice, 10–100%. */
  gate: number;
  /** Semitones of pitch drop per repeat, 0–12. */
  pitchDrop: number;
  reverseRepeats: boolean;
  pingPong: boolean;
  /** Wet mix, 0–100%. */
  wet: number;
  seed: number;
};

export const STUTTER_DEFAULTS: StutterSettings = {
  mode: "bpm",
  bpm: 120,
  division: 16,
  sliceMs: 125,
  density: 35,
  gate: 85,
  pitchDrop: 0,
  reverseRepeats: false,
  pingPong: false,
  wet: 75,
  seed: 1,
};

export const STUTTER_LIMITS = {
  bpm: { min: 60, max: 180 },
  sliceMs: { min: 30, max: 500 },
  density: { min: 0, max: 100 },
  gate: { min: 10, max: 100 },
  pitchDrop: { min: 0, max: 12 },
  wet: { min: 0, max: 100 },
} as const;

export type StutterPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: Omit<StutterSettings, "seed">;
};

export const STUTTER_PRESETS: StutterPreset[] = [
  {
    id: "vocal-chop",
    name: "Vocal chop",
    blurb: "Sixteenth-note repeats at 120 BPM, a third of slices stutter — pop vocal chops without a sampler.",
    settings: { mode: "bpm", bpm: 120, division: 16, sliceMs: 125, density: 35, gate: 85, pitchDrop: 0, reverseRepeats: false, pingPong: false, wet: 75 },
  },
  {
    id: "glitch-hop",
    name: "Glitch hop",
    blurb: "Eighth notes at 90 BPM with pitch-dropping, reversed repeats bouncing left-right. Wonky on purpose.",
    settings: { mode: "bpm", bpm: 90, division: 8, sliceMs: 333, density: 45, gate: 90, pitchDrop: 4, reverseRepeats: true, pingPong: true, wet: 85 },
  },
  {
    id: "trance-gate",
    name: "Trance gate",
    blurb: "Sixteenths at 138 BPM gated to half length — the classic pulsing pad/vocal gate, few repeats.",
    settings: { mode: "bpm", bpm: 138, division: 16, sliceMs: 109, density: 15, gate: 45, pitchDrop: 0, reverseRepeats: false, pingPong: false, wet: 100 },
  },
  {
    id: "random-chaos",
    name: "Random chaos",
    blurb: "Thirty-second slices, most of them repeated, dropping and reversing — labelled chaos; reroll the seed until it grooves.",
    settings: { mode: "bpm", bpm: 140, division: 32, sliceMs: 54, density: 70, gate: 70, pitchDrop: 7, reverseRepeats: true, pingPong: true, wet: 90 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** Clamp settings into range; junk falls back to the defaults. */
export function sanitizeStutter(settings: Partial<StutterSettings>): StutterSettings {
  const d = STUTTER_DEFAULTS;
  const division = [4, 8, 16, 32].includes(settings.division as number)
    ? (settings.division as StutterDivision)
    : d.division;
  return {
    mode: settings.mode === "ms" ? "ms" : "bpm",
    bpm: Math.round(clamp(settings.bpm ?? d.bpm, 60, 180, d.bpm)),
    division,
    sliceMs: Math.round(clamp(settings.sliceMs ?? d.sliceMs, 30, 500, d.sliceMs)),
    density: Math.round(clamp(settings.density ?? d.density, 0, 100, d.density)),
    gate: Math.round(clamp(settings.gate ?? d.gate, 10, 100, d.gate)),
    pitchDrop: Math.round(clamp(settings.pitchDrop ?? d.pitchDrop, 0, 12, d.pitchDrop)),
    reverseRepeats: settings.reverseRepeats === true,
    pingPong: settings.pingPong === true,
    wet: Math.round(clamp(settings.wet ?? d.wet, 0, 100, d.wet)),
    seed: Number.isFinite(settings.seed) ? Math.floor(Math.abs(settings.seed!)) % 1_000_000 : d.seed,
  };
}

/** Slice length in seconds for the current timing settings. */
export function stutterSliceSeconds(settings: Partial<StutterSettings>): number {
  const clean = sanitizeStutter(settings);
  if (clean.mode === "ms") return clean.sliceMs / 1000;
  return (60 / clean.bpm) * (4 / clean.division);
}

/** Preset match ignores the seed (it is the pattern, not the sound). */
export function matchingStutterPreset(settings: StutterSettings): StutterPreset | null {
  const clean = sanitizeStutter(settings);
  return (
    STUTTER_PRESETS.find((p) => {
      const preset = sanitizeStutter({ ...p.settings, seed: clean.seed });
      return (
        preset.mode === clean.mode &&
        preset.bpm === clean.bpm &&
        preset.division === clean.division &&
        preset.sliceMs === clean.sliceMs &&
        preset.density === clean.density &&
        preset.gate === clean.gate &&
        preset.pitchDrop === clean.pitchDrop &&
        preset.reverseRepeats === clean.reverseRepeats &&
        preset.pingPong === clean.pingPong &&
        preset.wet === clean.wet
      );
    }) ?? null
  );
}

/** Deterministic PRNG so a seed always renders the same pattern. */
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

type SlicePlan = { sourceSlice: number; repeatIndex: number };

/** Decide, per slice, whether it plays itself or repeats a captured slice. */
export function planStutterSlices(sliceCount: number, settings: Partial<StutterSettings>): SlicePlan[] {
  const clean = sanitizeStutter(settings);
  const rand = mulberry32(clean.seed * 2654435761);
  const plan: SlicePlan[] = [];
  let captured = -1;
  let repeatsLeft = 0;
  let repeatIndex = 0;
  for (let n = 0; n < sliceCount; n++) {
    if (repeatsLeft > 0) {
      repeatIndex += 1;
      plan.push({ sourceSlice: captured, repeatIndex });
      repeatsLeft -= 1;
      continue;
    }
    plan.push({ sourceSlice: n, repeatIndex: 0 });
    if (rand() * 100 < clean.density && n + 1 < sliceCount) {
      captured = n;
      repeatsLeft = 1 + Math.floor(rand() * 3); // 1–3 repeats
      repeatIndex = 0;
    }
  }
  return plan;
}

/**
 * Render the stutter effect. Density 0 or wet 0 is an exact
 * copy of the input. Otherwise always stereo out, same length
 * as the input, through the -1 dB limiter.
 */
export function renderStutterGlitch(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<StutterSettings>,
): Float32Array[] {
  const clean = sanitizeStutter(settings);
  const left = channels[0] ?? new Float32Array(0);
  if (clean.density === 0 || clean.wet === 0 || left.length === 0) {
    return channels.map((ch) => new Float32Array(ch));
  }
  const right = channels[1] ?? left;
  const length = left.length;
  const sliceLen = Math.max(64, Math.round(stutterSliceSeconds(clean) * sampleRate));
  const sliceCount = Math.ceil(length / sliceLen);
  const plan = planStutterSlices(sliceCount, clean);
  const gateLen = Math.max(16, Math.floor((sliceLen * clean.gate) / 100));
  const fade = Math.min(256, Math.floor(gateLen / 4));
  const wetGain = clean.wet / 100;
  const dryGain = 1 - wetGain;

  const wetChannels = [new Float32Array(length), new Float32Array(length)];
  const sources = [left, right];
  for (let n = 0; n < sliceCount; n++) {
    const { sourceSlice, repeatIndex } = plan[n]!;
    const outStart = n * sliceLen;
    const srcStart = sourceSlice * sliceLen;
    const rate = Math.pow(2, (-clean.pitchDrop * repeatIndex) / 12);
    const reversed = clean.reverseRepeats && repeatIndex > 0;
    // Ping-pong: repeats alternate sides; dry slices stay centred.
    const pan =
      clean.pingPong && repeatIndex > 0 ? (repeatIndex % 2 === 1 ? -0.8 : 0.8) : 0;
    const gains = [Math.cos(((pan + 1) * Math.PI) / 4), Math.sin(((pan + 1) * Math.PI) / 4)];
    // Normalise centre pan back to unity per channel.
    const centreNorm = pan === 0 ? 1 / gains[0]! : 1.15;
    for (let ch = 0; ch < 2; ch++) {
      const src = sources[ch]!;
      const out = wetChannels[ch]!;
      const gain = gains[ch]! * centreNorm;
      for (let i = 0; i < sliceLen && outStart + i < length; i++) {
        if (i >= gateLen) break;
        let env = 1;
        if (i < fade) env = i / fade;
        else if (i > gateLen - fade) env = Math.max(0, (gateLen - i) / fade);
        const pos = reversed
          ? srcStart + sliceLen - 1 - i * rate
          : srcStart + i * rate;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const a = idx >= 0 && idx < length ? src[idx]! : 0;
        const b = idx + 1 >= 0 && idx + 1 < length ? src[idx + 1]! : 0;
        out[outStart + i] = (a + (b - a) * frac) * env * gain;
      }
    }
  }

  const mixed = wetChannels.map((wetCh, ch) => {
    const dry = sources[ch]!;
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = dry[i]! * dryGain + wetCh[i]! * wetGain;
    return out;
  });
  return applyLimiter(mixed, sampleRate);
}

export function stutterLabel(settings: StutterSettings): string {
  const clean = sanitizeStutter(settings);
  const preset = matchingStutterPreset(clean);
  return `Stutter · ${preset ? preset.name : "custom"}`;
}

export function stutterFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-stutter-glitch.${ext}`;
}

export function stutterSummary(settings: StutterSettings, monoIn: boolean): string {
  const clean = sanitizeStutter(settings);
  const preset = matchingStutterPreset(clean);
  const timing =
    clean.mode === "ms"
      ? `${clean.sliceMs} ms slices`
      : `1/${clean.division} notes at ${clean.bpm} BPM`;
  return `${preset ? `${preset.name} preset` : "Custom stutter"}: ${timing}, ${clean.density}% of slices captured and repeated 1–3 times (seed ${clean.seed} — same seed, same pattern), gate ${clean.gate}%${clean.pitchDrop > 0 ? `, pitch dropping ${clean.pitchDrop} semitones per repeat` : ""}${clean.reverseRepeats ? ", repeats reversed" : ""}${clean.pingPong ? ", repeats ping-ponging left-right" : ""}, ${clean.wet}% wet${monoIn ? ", stereo out from your mono recording" : ""}. The pattern does not listen to the music — reroll the seed if repeats land badly.`;
}
