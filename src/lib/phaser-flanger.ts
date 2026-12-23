import { applyLimiter } from "@/lib/enhance";

/**
 * Phaser & flanger maker (Studio Sound) — the two classic
 * sweeping-notch effects in one panel. Flanger: a very short
 * modulated delay (0.1–10 ms) mixed with the dry sound, so a
 * comb of notches sweeps through the spectrum; feedback
 * sharpens the comb into the jet-plane whoosh. Phaser: a
 * cascade of allpass stages (4/6/8) whose phase shift is
 * LFO-swept, so a few notches glide up and down — subtler,
 * chewier, the funk-guitar sound.
 *
 * Honest limits: classic DSP, not modelled hardware — no
 * tape machines or bucket-brigade chips were harmed. High
 * feedback gets resonant and can whistle on steady tones;
 * on speech both modes are an effect, not a polish. Mix 0%
 * is exact identity. Free, browser-local.
 */

export type PhaserFlangerMode = "flanger" | "phaser";

export type PhaserFlangerSettings = {
  mode: PhaserFlangerMode;
  /** LFO rate in Hz, 0.05–8. */
  rateHz: number;
  /** Sweep depth 0–1 (flanger: delay range, phaser: notch range). */
  depth: number;
  /** Feedback 0–0.85. Sharpens notches; high values resonate. */
  feedback: number;
  /** Wet mix 0–0.8. 0 is exact identity; 0.5 gives deepest notches. */
  mix: number;
  /** Allpass stages for phaser mode: 4, 6 or 8. */
  stages: number;
};

export const PHASER_FLANGER_DEFAULTS: PhaserFlangerSettings = {
  mode: "flanger",
  rateHz: 0.25,
  depth: 0.9,
  feedback: 0.7,
  mix: 0.5,
  stages: 6,
};

export type PhaserFlangerPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: PhaserFlangerSettings;
};

export const PHASER_FLANGER_PRESETS: PhaserFlangerPreset[] = [
  {
    id: "jet-flanger",
    name: "Jet flanger",
    blurb: "Slow, deep, high feedback — the whooshing jet-plane sweep.",
    settings: { ...PHASER_FLANGER_DEFAULTS },
  },
  {
    id: "slow-phaser",
    name: "Slow phaser",
    blurb: "Six stages gliding gently — movement you feel more than hear.",
    settings: { mode: "phaser", rateHz: 0.15, depth: 0.7, feedback: 0.3, mix: 0.5, stages: 6 },
  },
  {
    id: "funk-phaser",
    name: "Funk phaser",
    blurb: "Four chewy stages at a strut — rhythm guitar territory.",
    settings: { mode: "phaser", rateHz: 0.6, depth: 0.85, feedback: 0.55, mix: 0.5, stages: 4 },
  },
  {
    id: "underwater",
    name: "Underwater",
    blurb: "Eight stages, full depth, resonant — submerged and woozy.",
    settings: { mode: "phaser", rateHz: 0.35, depth: 1, feedback: 0.65, mix: 0.65, stages: 8 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizePhaserFlanger(
  settings: Partial<PhaserFlangerSettings>,
): PhaserFlangerSettings {
  const d = PHASER_FLANGER_DEFAULTS;
  const stagesRaw = Math.round(clamp(settings.stages ?? d.stages, 4, 8, d.stages));
  return {
    mode: settings.mode === "phaser" ? "phaser" : "flanger",
    rateHz: Math.round(clamp(settings.rateHz ?? d.rateHz, 0.05, 8, d.rateHz) * 100) / 100,
    depth: Math.round(clamp(settings.depth ?? d.depth, 0, 1, d.depth) * 100) / 100,
    feedback: Math.round(clamp(settings.feedback ?? d.feedback, 0, 0.85, d.feedback) * 100) / 100,
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 0.8, d.mix) * 100) / 100,
    stages: stagesRaw <= 4 ? 4 : stagesRaw >= 8 ? 8 : 6,
  };
}

export function matchingPhaserFlangerPreset(
  settings: PhaserFlangerSettings,
): PhaserFlangerPreset | null {
  const clean = sanitizePhaserFlanger(settings);
  return (
    PHASER_FLANGER_PRESETS.find((p) => {
      const s = sanitizePhaserFlanger(p.settings);
      return (Object.keys(clean) as (keyof PhaserFlangerSettings)[]).every(
        (k) => s[k] === clean[k],
      );
    }) ?? null
  );
}

function renderFlangerChannel(
  dry: Float32Array,
  sampleRate: number,
  s: PhaserFlangerSettings,
  channelIndex: number,
): Float32Array {
  const n = dry.length;
  const maxDelay = (10 / 1000) * sampleRate;
  const bufferSize = Math.ceil(maxDelay) + 2;
  const buffer = new Float32Array(bufferSize);
  let write = 0;
  const out = new Float32Array(n);
  const phaseOffset = channelIndex * Math.PI;
  for (let i = 0; i < n; i++) {
    const lfo = 0.5 + 0.5 * Math.sin(2 * Math.PI * s.rateHz * (i / sampleRate) + phaseOffset);
    const delayMs = 0.1 + s.depth * 9.9 * lfo;
    const delay = (delayMs / 1000) * sampleRate;
    const readPos = write - delay;
    const base = Math.floor(readPos);
    const frac = readPos - base;
    const idx = ((base % bufferSize) + bufferSize) % bufferSize;
    const next = (idx + 1) % bufferSize;
    const wet = buffer[idx]! * (1 - frac) + buffer[next]! * frac;
    buffer[write] = dry[i]! + wet * s.feedback;
    write = (write + 1) % bufferSize;
    out[i] = dry[i]! * (1 - s.mix) + wet * s.mix;
  }
  return out;
}

function renderPhaserChannel(
  dry: Float32Array,
  sampleRate: number,
  s: PhaserFlangerSettings,
  channelIndex: number,
): Float32Array {
  const n = dry.length;
  const out = new Float32Array(n);
  const xPrev = new Float32Array(s.stages);
  const yPrev = new Float32Array(s.stages);
  let feedbackSample = 0;
  const phaseOffset = channelIndex * Math.PI;
  for (let i = 0; i < n; i++) {
    const lfo = Math.sin(2 * Math.PI * s.rateHz * (i / sampleRate) + phaseOffset);
    // Notch centre sweeps log-wise around 800 Hz; full depth
    // reaches roughly 140 Hz to 4.5 kHz.
    const fc = 800 * Math.pow(2, s.depth * 2.5 * lfo);
    const t = Math.tan((Math.PI * fc) / sampleRate);
    const a = (1 - t) / (1 + t);
    let signal = dry[i]! + feedbackSample * s.feedback;
    for (let stage = 0; stage < s.stages; stage++) {
      const y = -a * signal + xPrev[stage]! + a * yPrev[stage]!;
      xPrev[stage] = signal;
      yPrev[stage] = y;
      signal = y;
    }
    feedbackSample = signal;
    out[i] = dry[i]! * (1 - s.mix) + signal * s.mix;
  }
  return out;
}

/**
 * Render dry + effect, always stereo out when the mix is up
 * (mono in: dry centre, LFO phase-flipped on the right so
 * the sweep decorrelates). dry*(1-mix) + wet*mix, -1 dB
 * limiter. Mix 0 returns an exact copy, shape kept. Same
 * length out as in.
 */
export function renderPhaserFlanger(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<PhaserFlangerSettings>,
): Float32Array[] {
  const s = sanitizePhaserFlanger(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0) return channels.map((c) => c.slice());

  const render = s.mode === "phaser" ? renderPhaserChannel : renderFlangerChannel;
  const left = channels[0]!;
  const right = channels[1] ?? left;
  return applyLimiter([render(left, sampleRate, s, 0), render(right, sampleRate, s, 1)], sampleRate);
}

export function phaserFlangerLabel(settings: PhaserFlangerSettings): string {
  const preset = matchingPhaserFlangerPreset(settings);
  return `Phaser/Flanger · ${preset ? preset.name : "Custom"}`;
}

export function phaserFlangerFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-phaser-flanger.${ext}`;
}

export function phaserFlangerSummary(settings: PhaserFlangerSettings): string {
  const s = sanitizePhaserFlanger(settings);
  if (s.mix <= 0) return "Mix at zero — this renders the original unchanged.";
  const preset = matchingPhaserFlangerPreset(s);
  const name = preset ? `${preset.name} preset` : `Custom ${s.mode}`;
  const detail =
    s.mode === "phaser"
      ? `${s.stages} allpass stages sweeping at ${s.rateHz.toFixed(2)} Hz`
      : `a ${(0.1 + s.depth * 9.9).toFixed(1)} ms delay sweep at ${s.rateHz.toFixed(2)} Hz`;
  return `${name}: ${detail}, ${Math.round(s.mix * 100)}% mix${s.feedback > 0 ? `, ${Math.round(s.feedback * 100)}% feedback` : ""}. Classic DSP, not modelled hardware — high feedback can whistle on steady tones.`;
}
