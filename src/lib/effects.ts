/**
 * Effects rack maths + DSP (Studio Sound page panel) — free and
 * browser-local. Reverb is a Schroeder/Freeverb-style network
 * (8 parallel damped feedback combs into 4 series allpasses per
 * channel, stereo spread on the second channel): a GENERATED
 * space, deterministic, not a recording of a real hall. Echo is a
 * feedback delay line with a one-pole lowpass in the loop so
 * repeats darken as they decay. Old radio is a bandpass
 * (high-pass + low-pass biquads) with gentle saturation. The
 * render extends past the clip end by the effect tail (reverb
 * decay / echo repeats to about -60 dB, capped) and passes
 * through Studio Sound's -1 dB limiter so wet + dry can't clip.
 * Mix 0% is exact identity. Pure functions on decoded channels so
 * tests can pin the maths.
 */

import { applyLimiter } from "./enhance";

export type EffectKind = "reverb" | "echo" | "radio";

export type EffectPreset = {
  id: string;
  name: string;
  kind: EffectKind;
  blurb: string;
  /** Wet mix 0..0.8 (radio: blend toward the filtered sound). */
  wet: number;
  /** Reverb size/decay 0..1 (maps to comb feedback). */
  decay: number;
  /** Echo delay in milliseconds. */
  delayMs: number;
  /** Echo feedback 0..0.8. */
  feedback: number;
  /** Fixed per preset: reverb comb damping / echo loop darkening. */
  damping: number;
  /** Fixed per preset: reverb pre-delay in milliseconds. */
  predelayMs: number;
};

export const EFFECT_PRESETS: EffectPreset[] = [
  {
    id: "small-room",
    name: "Small room",
    kind: "reverb",
    blurb: "A short, close room — adds life without washing out words.",
    wet: 0.18,
    decay: 0.12,
    delayMs: 120,
    feedback: 0.3,
    damping: 0.55,
    predelayMs: 5,
  },
  {
    id: "hall",
    name: "Hall",
    kind: "reverb",
    blurb: "A concert-hall wash for narration, singing and trailers.",
    wet: 0.28,
    decay: 0.6,
    delayMs: 180,
    feedback: 0.35,
    damping: 0.4,
    predelayMs: 20,
  },
  {
    id: "cathedral",
    name: "Cathedral",
    kind: "reverb",
    blurb: "Long stone decay. Beautiful on single lines, muddy on fast speech.",
    wet: 0.38,
    decay: 0.88,
    delayMs: 260,
    feedback: 0.45,
    damping: 0.3,
    predelayMs: 35,
  },
  {
    id: "stadium",
    name: "Stadium PA",
    kind: "reverb",
    blurb: "Big open-air bounce with a pre-delay slap, like a PA across a field.",
    wet: 0.32,
    decay: 0.72,
    delayMs: 220,
    feedback: 0.4,
    damping: 0.45,
    predelayMs: 70,
  },
  {
    id: "cave-echo",
    name: "Cave echo",
    kind: "echo",
    blurb: "Distinct repeats that darken as they bounce away.",
    wet: 0.35,
    decay: 0.5,
    delayMs: 320,
    feedback: 0.55,
    damping: 0.35,
    predelayMs: 0,
  },
  {
    id: "slapback",
    name: "Slapback",
    kind: "echo",
    blurb: "One quick rockabilly bounce thickening the voice.",
    wet: 0.3,
    decay: 0.3,
    delayMs: 110,
    feedback: 0.22,
    damping: 0.2,
    predelayMs: 0,
  },
  {
    id: "old-radio",
    name: "Old radio",
    kind: "radio",
    blurb: "Thin band-limited broadcast voice, lows and highs stripped away.",
    wet: 0.9,
    decay: 0.3,
    delayMs: 120,
    feedback: 0.3,
    damping: 0.4,
    predelayMs: 0,
  },
];

export const MAX_WET = 0.8;
export const MAX_RADIO_WET = 1;
export const MIN_DELAY_MS = 40;
export const MAX_DELAY_MS = 800;
export const MAX_FEEDBACK = 0.8;
export const MAX_TAIL_SECONDS = 8;

export type EffectSettings = {
  presetId: string;
  wet: number;
  decay: number;
  delayMs: number;
  feedback: number;
};

export function effectPreset(id: string): EffectPreset {
  return EFFECT_PRESETS.find((p) => p.id === id) ?? EFFECT_PRESETS[1]!;
}

export function presetEffectSettings(id: string): EffectSettings {
  const p = effectPreset(id);
  return { presetId: p.id, wet: p.wet, decay: p.decay, delayMs: p.delayMs, feedback: p.feedback };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Clamp settings into range; junk falls back to the preset default. */
export function sanitizeEffectSettings(input: Partial<EffectSettings>): EffectSettings {
  const preset = effectPreset(typeof input.presetId === "string" ? input.presetId : "hall");
  const base = presetEffectSettings(preset.id);
  const num = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return {
    presetId: preset.id,
    wet: clamp(num(input.wet, base.wet), 0, preset.kind === "radio" ? MAX_RADIO_WET : MAX_WET),
    decay: clamp(num(input.decay, base.decay), 0, 1),
    delayMs: Math.round(clamp(num(input.delayMs, base.delayMs), MIN_DELAY_MS, MAX_DELAY_MS)),
    feedback: clamp(num(input.feedback, base.feedback), 0, MAX_FEEDBACK),
  };
}

/** Comb feedback for a decay/size setting: 0.75 (small) .. 0.97 (vast). */
export function combFeedback(decay: number): number {
  return 0.75 + clamp(Number.isFinite(decay) ? decay : 0, 0, 1) * 0.22;
}

/** Freeverb comb tunings at 44.1 kHz; scaled to the clip's rate. */
const COMB_TUNINGS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS_TUNINGS = [556, 441, 341, 225];
const STEREO_SPREAD = 23;
const ALLPASS_GAIN = 0.5;

/** Approx RT60 (seconds to decay 60 dB) for a decay setting. */
export function reverbRt60(decay: number, sampleRate: number): number {
  const meanComb = COMB_TUNINGS.reduce((a, b) => a + b, 0) / COMB_TUNINGS.length / 44100;
  void sampleRate; // tunings scale with rate, so RT60 is rate-independent
  return (-3 * meanComb) / Math.log10(combFeedback(decay));
}

/**
 * How long the render runs past the clip end: reverb pre-delay +
 * RT60, echo repeats until they fall about 60 dB, radio nothing.
 * Capped so a wild setting can't produce a minute of tail.
 */
export function effectTailSeconds(settings: EffectSettings, sampleRate: number): number {
  const s = sanitizeEffectSettings(settings);
  if (s.wet <= 0) return 0;
  const preset = effectPreset(s.presetId);
  if (preset.kind === "radio") return 0;
  if (preset.kind === "echo") {
    const delaySec = s.delayMs / 1000;
    const repeats =
      s.feedback <= 0 ? 1 : Math.ceil(Math.log(0.001) / Math.log(Math.min(s.feedback, 0.999)));
    return Math.min(MAX_TAIL_SECONDS, repeats * delaySec);
  }
  return Math.min(MAX_TAIL_SECONDS, preset.predelayMs / 1000 + reverbRt60(s.decay, sampleRate));
}

export function effectOutputSeconds(
  inputSeconds: number,
  settings: EffectSettings,
  sampleRate: number,
): number {
  return Math.max(0, inputSeconds) + effectTailSeconds(settings, sampleRate);
}

const KIND_LABEL: Record<EffectKind, string> = {
  reverb: "Reverb",
  echo: "Echo",
  radio: "Radio",
};

/** "Reverb · Hall", "Echo · Slapback", "Radio · Old radio". */
export function effectLabel(settings: EffectSettings): string {
  const preset = effectPreset(settings.presetId);
  return `${KIND_LABEL[preset.kind]} · ${preset.name}`;
}

export function effectFileName(sourceName: string, settings: EffectSettings, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  return `${base} - ${effectPreset(settings.presetId).id}.${ext}`;
}

export const formatWet = (wet: number) => `${Math.round(clamp(wet, 0, 1) * 100)}%`;

/* ---------------- DSP ---------------- */

function renderReverbChannel(
  input: Float32Array,
  outLength: number,
  sampleRate: number,
  channelIndex: number,
  feedback: number,
  damping: number,
  predelaySamples: number,
): Float32Array {
  const scale = sampleRate / 44100;
  const spread = channelIndex > 0 ? Math.round(STEREO_SPREAD * scale) : 0;
  // Normalize comb input so wet RMS stays near dry RMS as feedback
  // grows: parallel-comb power gain is ~8/(1-g^2) for noise-like input.
  const inputGain = Math.sqrt((1 - feedback * feedback) / COMB_TUNINGS.length) * 1.2;
  const damp1 = clamp(damping, 0, 0.95);
  const damp2 = 1 - damp1;

  const combs = COMB_TUNINGS.map((t) => ({
    buf: new Float32Array(Math.max(1, Math.round(t * scale) + spread)),
    idx: 0,
    store: 0,
  }));
  const allpasses = ALLPASS_TUNINGS.map((t) => ({
    buf: new Float32Array(Math.max(1, Math.round(t * scale) + spread)),
    idx: 0,
  }));

  const wet = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const src = i - predelaySamples;
    const x = (src >= 0 && src < input.length ? input[src]! : 0) * inputGain;
    let sum = 0;
    for (const comb of combs) {
      const out = comb.buf[comb.idx]!;
      comb.store = out * damp2 + comb.store * damp1;
      comb.buf[comb.idx] = x + comb.store * feedback;
      comb.idx = comb.idx + 1 === comb.buf.length ? 0 : comb.idx + 1;
      sum += out;
    }
    let y = sum;
    for (const ap of allpasses) {
      const bufOut = ap.buf[ap.idx]!;
      ap.buf[ap.idx] = y + bufOut * ALLPASS_GAIN;
      y = bufOut - y * ALLPASS_GAIN;
      ap.idx = ap.idx + 1 === ap.buf.length ? 0 : ap.idx + 1;
    }
    wet[i] = y;
  }
  return wet;
}

/**
 * Feedback delay wet signal — the shared echo DSP. The effects
 * rack echo and the dedicated Echo & delay maker both render
 * through here so there is one delay line implementation, not
 * two. One-pole lowpass in the loop (damping) darkens repeats.
 * Ping-pong (stereo only): the mono sum feeds the left delay,
 * each side's output feeds the other side's delay, so repeats
 * bounce left-right-left; dry stereo is untouched by this wet
 * path. Non-ping-pong channels are independent, exactly the
 * original rack behaviour.
 */
export function renderFeedbackDelay(
  channels: Float32Array[],
  outLength: number,
  sampleRate: number,
  delayMs: number,
  feedback: number,
  damping: number,
  pingPong = false,
): Float32Array[] {
  const delaySamples = Math.max(1, Math.round((delayMs / 1000) * sampleRate));
  const damp = clamp(damping, 0, 0.95);
  const bufs = channels.map(() => new Float32Array(delaySamples));
  const stores = channels.map(() => 0);
  const wet = channels.map(() => new Float32Array(outLength));
  const bounce = pingPong && channels.length >= 2;
  let idx = 0;
  for (let i = 0; i < outLength; i++) {
    const delayed = bufs.map((buf) => buf[idx]!);
    for (let c = 0; c < channels.length; c++) {
      stores[c] = delayed[c]! * (1 - damp) + stores[c]! * damp;
    }
    if (bounce) {
      const mono =
        ((i < channels[0]!.length ? channels[0]![i]! : 0) +
          (i < channels[1]!.length ? channels[1]![i]! : 0)) /
        2;
      bufs[0]![idx] = mono + stores[1]! * feedback;
      bufs[1]![idx] = stores[0]! * feedback;
      for (let c = 2; c < channels.length; c++) {
        const x = i < channels[c]!.length ? channels[c]![i]! : 0;
        bufs[c]![idx] = x + stores[c]! * feedback;
      }
    } else {
      for (let c = 0; c < channels.length; c++) {
        const x = i < channels[c]!.length ? channels[c]![i]! : 0;
        bufs[c]![idx] = x + stores[c]! * feedback;
      }
    }
    for (let c = 0; c < channels.length; c++) wet[c]![i] = delayed[c]!;
    idx = idx + 1 === delaySamples ? 0 : idx + 1;
  }
  return wet;
}

function renderEchoChannel(
  input: Float32Array,
  outLength: number,
  sampleRate: number,
  delayMs: number,
  feedback: number,
  damping: number,
): Float32Array {
  return renderFeedbackDelay([input], outLength, sampleRate, delayMs, feedback, damping)[0]!;
}

/** RBJ biquad coefficients (normalized), Q = 1/sqrt(2) Butterworth. */
function biquad(kind: "highpass" | "lowpass", freq: number, sampleRate: number) {
  const w = (2 * Math.PI * clamp(freq, 10, sampleRate / 2 - 10)) / sampleRate;
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const cos = Math.cos(w);
  const a0 = 1 + alpha;
  if (kind === "lowpass") {
    return {
      b0: (1 - cos) / 2 / a0,
      b1: (1 - cos) / a0,
      b2: (1 - cos) / 2 / a0,
      a1: (-2 * cos) / a0,
      a2: (1 - alpha) / a0,
    };
  }
  return {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function renderRadioChannel(
  input: Float32Array,
  outLength: number,
  sampleRate: number,
): Float32Array {
  // Two passes each side steepens the band edges toward a real
  // small-speaker response; gentle tanh adds broadcast grit.
  const stages = [
    biquad("highpass", 350, sampleRate),
    biquad("highpass", 350, sampleRate),
    biquad("lowpass", 3200, sampleRate),
    biquad("lowpass", 3200, sampleRate),
  ].map((c) => ({ ...c, x1: 0, x2: 0, y1: 0, y2: 0 }));
  const wet = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    let y = i < input.length ? input[i]! : 0;
    for (const s of stages) {
      const out = s.b0 * y + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2;
      s.x2 = s.x1;
      s.x1 = y;
      s.y2 = s.y1;
      s.y1 = out;
      y = out;
    }
    wet[i] = Math.tanh(y * 1.6) * 0.8;
  }
  return wet;
}

/**
 * Render the effect over decoded channels. Output runs past the
 * input by the tail; dry is mixed under wet by the mix law
 * dry*(1-wet) + wet*wetSignal (radio blends the same way). The
 * result passes the -1 dB limiter. Mix 0% returns exact copies.
 */
export function renderEffects(
  channels: Float32Array[],
  sampleRate: number,
  settings: EffectSettings,
): Float32Array[] {
  const s = sanitizeEffectSettings(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0) return channels.map((ch) => new Float32Array(ch));
  if (s.wet <= 0) return channels.map((ch) => new Float32Array(ch));

  const preset = effectPreset(s.presetId);
  const tailSamples = Math.round(effectTailSeconds(s, sampleRate) * sampleRate);
  const outLength = n + tailSamples;
  const predelaySamples = Math.round((preset.predelayMs / 1000) * sampleRate);

  const mixed = channels.map((input, channelIndex) => {
    const wetSignal =
      preset.kind === "reverb"
        ? renderReverbChannel(
            input,
            outLength,
            sampleRate,
            channelIndex,
            combFeedback(s.decay),
            preset.damping,
            predelaySamples,
          )
        : preset.kind === "echo"
          ? renderEchoChannel(input, outLength, sampleRate, s.delayMs, s.feedback, preset.damping)
          : renderRadioChannel(input, outLength, sampleRate);
    const out = new Float32Array(outLength);
    const dryGain = 1 - s.wet;
    for (let i = 0; i < outLength; i++) {
      const dry = i < n ? input[i]! : 0;
      out[i] = dry * dryGain + wetSignal[i]! * s.wet;
    }
    // Short fade at the very end so a capped tail never clicks off
    // (only when there is a tail — never fade the clip itself).
    const fade = tailSamples > 0 ? Math.min(tailSamples, Math.round(sampleRate * 0.03)) : 0;
    for (let i = 0; i < fade; i++) {
      const pos = outLength - fade + i;
      out[pos] = out[pos]! * (1 - i / fade);
    }
    return out;
  });

  return applyLimiter(mixed, sampleRate);
}
