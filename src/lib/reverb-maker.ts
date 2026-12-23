import { applyLimiter } from "@/lib/enhance";
import { convolve, swellImpulse } from "@/lib/reverse-swell";

/**
 * Reverb maker (Studio Sound) — dedicated convolution reverb
 * reusing the reverse-swell FFT convolution and generated
 * impulse machinery. The impulse is shaped per space (early
 * reflection taps, decay curve and damping), delayed by the
 * pre-delay, and width-blended between the decorrelated sides.
 * Mix 0% is exact identity; otherwise the render extends by
 * pre-delay + decay so the tail is not chopped.
 *
 * Honest limits: these are generated impulses, not recordings
 * of real rooms, halls, plates or springs. The space names are
 * approximations of their character — smooth generated wash,
 * no recognisable architecture. Free, browser-local.
 */

export type ReverbSpace = "room" | "hall" | "cathedral" | "plate" | "spring";

export type ReverbSettings = {
  space: ReverbSpace;
  /** Impulse/tail length in seconds, 0.3–8. */
  decaySec: number;
  /** Gap before the wet tail starts, 0–200 ms. */
  preDelayMs: number;
  /** Extra high-frequency damping in the tail, 0–0.95. */
  damping: number;
  /** Wet mix 0–0.8. 0 is exact identity. */
  mix: number;
  /** Stereo width of the wet tail, 0–1 (0 = centred wash). */
  width: number;
};

export const REVERB_DEFAULTS: ReverbSettings = {
  space: "hall",
  decaySec: 2.8,
  preDelayMs: 35,
  damping: 0.45,
  mix: 0.32,
  width: 0.8,
};

export type ReverbPreset = {
  id: ReverbSpace;
  name: string;
  blurb: string;
  settings: ReverbSettings;
};

export const REVERB_PRESETS: ReverbPreset[] = [
  {
    id: "room",
    name: "Small room",
    blurb: "Short, close reflections — a voice in a real room, not a void.",
    settings: { space: "room", decaySec: 0.9, preDelayMs: 12, damping: 0.55, mix: 0.28, width: 0.55 },
  },
  {
    id: "hall",
    name: "Hall",
    blurb: "The all-rounder: a smooth concert-hall wash behind the dry sound.",
    settings: { ...REVERB_DEFAULTS },
  },
  {
    id: "cathedral",
    name: "Cathedral",
    blurb: "Long, dark and vast — phrases bloom and hang in the air.",
    settings: { space: "cathedral", decaySec: 5.5, preDelayMs: 60, damping: 0.65, mix: 0.42, width: 0.9 },
  },
  {
    id: "plate",
    name: "Plate-ish",
    blurb: "Dense, bright studio plate approximation — instant, even shimmer.",
    settings: { space: "plate", decaySec: 1.8, preDelayMs: 5, damping: 0.2, mix: 0.3, width: 0.75 },
  },
  {
    id: "spring",
    name: "Spring-ish",
    blurb: "Boingy, metallic approximation of a spring tank for guitar and voice.",
    settings: { space: "spring", decaySec: 1.4, preDelayMs: 8, damping: 0.35, mix: 0.34, width: 0.45 },
  },
];

export const REVERB_MAX_TAIL_SECONDS = 8.2;

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeReverb(settings: Partial<ReverbSettings>): ReverbSettings {
  const d = REVERB_DEFAULTS;
  return {
    space: REVERB_PRESETS.some((p) => p.id === settings.space)
      ? (settings.space as ReverbSpace)
      : d.space,
    decaySec:
      Math.round(clamp(settings.decaySec ?? d.decaySec, 0.3, 8, d.decaySec) * 10) / 10,
    preDelayMs: Math.round(clamp(settings.preDelayMs ?? d.preDelayMs, 0, 200, d.preDelayMs)),
    damping: Math.round(clamp(settings.damping ?? d.damping, 0, 0.95, d.damping) * 100) / 100,
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 0.8, d.mix) * 100) / 100,
    width: Math.round(clamp(settings.width ?? d.width, 0, 1, d.width) * 100) / 100,
  };
}

export function matchingReverbPreset(settings: ReverbSettings): ReverbPreset | null {
  const clean = sanitizeReverb(settings);
  return (
    REVERB_PRESETS.find((p) => {
      const s = sanitizeReverb(p.settings);
      return (Object.keys(clean) as (keyof ReverbSettings)[]).every((k) => s[k] === clean[k]);
    }) ?? null
  );
}

/** Tail past the clip end: pre-delay plus decay (0 at mix 0). */
export function reverbTailSeconds(settings: Partial<ReverbSettings>): number {
  const s = sanitizeReverb(settings);
  if (s.mix <= 0) return 0;
  return Math.min(REVERB_MAX_TAIL_SECONDS, s.preDelayMs / 1000 + s.decaySec);
}

export function reverbOutputSeconds(seconds: number, settings: Partial<ReverbSettings>): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return seconds + reverbTailSeconds(settings);
}

/**
 * Per-space impulse shaping on top of the shared generated
 * impulse: decay-curve exponent (rooms die faster, cathedrals
 * hang), sparse early-reflection taps (dense for plate, sparse
 * and alternating for the spring approximation), then the
 * damping one-pole. Energy re-normalised so mix means the
 * same thing in every space.
 */
const SPACE_SHAPE: Record<
  ReverbSpace,
  { extraDecay: number; tapsMs: number[]; tapGain: number }
> = {
  room: { extraDecay: 1.6, tapsMs: [11, 23, 37, 53], tapGain: 0.5 },
  hall: { extraDecay: 0.4, tapsMs: [19, 41, 67, 97], tapGain: 0.32 },
  cathedral: { extraDecay: -0.8, tapsMs: [43, 89, 151, 229], tapGain: 0.28 },
  plate: { extraDecay: 0.7, tapsMs: [3, 7, 13, 21, 31, 43], tapGain: 0.42 },
  spring: { extraDecay: 1.0, tapsMs: [29, 47, 71, 103, 149], tapGain: 0.55 },
};

export function reverbImpulse(
  settings: Partial<ReverbSettings>,
  sampleRate: number,
  channelIndex: number,
): Float32Array {
  const s = sanitizeReverb(settings);
  const n = Math.max(1, Math.round(s.decaySec * sampleRate));
  const base = swellImpulse(n, channelIndex);
  const shape = SPACE_SHAPE[s.space];
  const ir = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    ir[i] = base[i]! * Math.exp((-shape.extraDecay * i) / n);
  }
  // Early reflections: short delayed copies of the impulse head.
  shape.tapsMs.forEach((ms, tapIndex) => {
    const offset = Math.round((ms / 1000) * sampleRate) + channelIndex * 37;
    const sign = s.space === "spring" && tapIndex % 2 === 1 ? -1 : 1;
    const gain = sign * shape.tapGain * Math.pow(0.72, tapIndex);
    const head = Math.min(n - offset, Math.round(sampleRate * 0.03));
    for (let i = 0; i < head; i++) {
      ir[offset + i] = ir[offset + i]! + gain * base[i]!;
    }
  });
  // Damping: one-pole lowpass, stronger = darker tail.
  if (s.damping > 0) {
    const alpha = 1 - s.damping * 0.92;
    let lp = 0;
    for (let i = 0; i < n; i++) {
      lp += alpha * (ir[i]! - lp);
      ir[i] = lp;
    }
  }
  let energy = 0;
  for (let i = 0; i < n; i++) energy += ir[i]! * ir[i]!;
  const scale = energy > 0 ? 1 / Math.sqrt(energy) : 0;
  for (let i = 0; i < n; i++) ir[i] = ir[i]! * scale;
  return ir;
}

/**
 * Render dry + convolution reverb, always stereo out when the
 * mix is up (mono in: dry centre, decorrelated wash around
 * it). Width blends the wet sides toward their mono sum.
 * Dry*(1-mix) + wet*mix, -1 dB limiter, short end fade.
 * Mix 0 returns an exact copy, shape kept.
 */
export function renderReverb(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<ReverbSettings>,
): Float32Array[] {
  const s = sanitizeReverb(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0) return channels.map((c) => c.slice());

  const left = channels[0]!;
  const right = channels[1] ?? left;
  const preDelaySamples = Math.round((s.preDelayMs / 1000) * sampleRate);
  const tailSamples = Math.round(reverbTailSeconds(s) * sampleRate);
  const outLength = n + tailSamples;

  const wetRaw = [left, right].map((dry, idx) =>
    convolve(dry, reverbImpulse(s, sampleRate, idx)),
  );
  // Width: mid/side blend of the wet pair.
  const wetLength = Math.max(wetRaw[0]!.length, wetRaw[1]!.length);
  const wet: Float32Array[] = [new Float32Array(wetLength), new Float32Array(wetLength)];
  for (let i = 0; i < wetLength; i++) {
    const l = wetRaw[0]![i] ?? 0;
    const r = wetRaw[1]![i] ?? 0;
    const mid = (l + r) / 2;
    const side = ((l - r) / 2) * s.width;
    wet[0]![i] = mid + side;
    wet[1]![i] = mid - side;
  }

  const mixed = [left, right].map((dry, c) => {
    const out = new Float32Array(outLength);
    const dryGain = 1 - s.mix;
    for (let i = 0; i < outLength; i++) {
      const drySample = i < n ? dry[i]! : 0;
      const wetIndex = i - preDelaySamples;
      const wetSample =
        wetIndex >= 0 && wetIndex < wet[c]!.length ? wet[c]![wetIndex]! : 0;
      out[i] = drySample * dryGain + wetSample * s.mix * 0.9;
    }
    const fade = tailSamples > 0 ? Math.min(tailSamples, Math.round(sampleRate * 0.03)) : 0;
    for (let i = 0; i < fade; i++) {
      const pos = outLength - fade + i;
      out[pos] = out[pos]! * (1 - i / fade);
    }
    return out;
  });

  return applyLimiter(mixed, sampleRate);
}

export function reverbSpaceName(settings: Partial<ReverbSettings>): string {
  const s = sanitizeReverb(settings);
  return REVERB_PRESETS.find((p) => p.id === s.space)?.name ?? "Hall";
}

export function reverbLabel(settings: ReverbSettings): string {
  const preset = matchingReverbPreset(settings);
  return `Reverb · ${preset ? preset.name : `${reverbSpaceName(settings)} custom`}`;
}

export function reverbFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-reverb.${ext}`;
}

export function reverbSummary(settings: ReverbSettings): string {
  const s = sanitizeReverb(settings);
  if (s.mix <= 0) return "Mix at zero — this renders the original unchanged.";
  const preset = matchingReverbPreset(s);
  const name = preset ? `${preset.name} preset` : `${reverbSpaceName(s)} (custom)`;
  return `${name}: ${s.decaySec.toFixed(1)}s generated tail after ${s.preDelayMs} ms pre-delay, ${Math.round(s.mix * 100)}% mix, ${Math.round(s.damping * 100)}% damping, ${Math.round(s.width * 100)}% width. The render extends ${reverbTailSeconds(s).toFixed(1)}s past the clip end for the reverb tail. Generated impulse, not a real space.`;
}
