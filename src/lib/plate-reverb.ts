import { applyLimiter } from "@/lib/enhance";

/**
 * Plate reverb maker (Studio Sound) — dense, bright studio
 * plate flavour from a Dattorro-style figure-eight tank:
 * input diffusers feed two cross-coupled delay/allpass
 * branches with damped feedback, tapped at several points
 * so the tail builds dense and smooth instead of echoing.
 *
 * Honest limits: classic DSP approximation, not a modelled
 * EMT plate or studio hardware — presets are labelled
 * approximations. For natural rooms/halls use the Reverb
 * maker; for splashy drip use the Spring reverb maker.
 * Tail handling is explicit: extend the render so the
 * plate rings out, or keep the original length and cut it.
 * Mix 0 is exact identity. Free, browser-local.
 */

export type PlateSettings = {
  /** Plate decay percent, 0–100 (tank feedback). */
  decay: number;
  /** Pre-delay before the wash, 0–200 ms. */
  preDelayMs: number;
  /** Wet tone, -50 (dark) to +50 (bright). */
  tone: number;
  /** Wet level percent, 0–100 (dry stays full). */
  mix: number;
  /** Extend render for the tail vs same length. */
  extendTail: boolean;
};

export const PLATE_DEFAULTS: PlateSettings = {
  decay: 62,
  preDelayMs: 40,
  tone: 15,
  mix: 30,
  extendTail: true,
};

export type PlatePreset = {
  id: string;
  name: string;
  blurb: string;
  settings: PlateSettings;
};

export const PLATE_PRESETS: PlatePreset[] = [
  {
    id: "vocal-plate",
    name: "Vocal plate",
    blurb: "Bright, dense and tucked behind the voice with pre-delay so words stay clear — a studio-plate approximation.",
    settings: { ...PLATE_DEFAULTS },
  },
  {
    id: "snare-plate",
    name: "Snare plate",
    blurb: "Shorter, snappier plate with little pre-delay: the classic drum-send approximation.",
    settings: { decay: 42, preDelayMs: 8, tone: 25, mix: 38, extendTail: true },
  },
  {
    id: "vintage-dark-plate",
    name: "Vintage dark plate",
    blurb: "Longer and darker, like an older damped plate approximation sitting further back.",
    settings: { decay: 74, preDelayMs: 55, tone: -28, mix: 28, extendTail: true },
  },
  {
    id: "ambient-wash",
    name: "Ambient wash",
    blurb: "Very long, bright and washy: pads and ambient textures, heavy on speech.",
    settings: { decay: 92, preDelayMs: 80, tone: 20, mix: 45, extendTail: true },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export const PLATE_MAX_TAIL_SECONDS = 8;
/** Tank loop time (s): branch delays summed, for tail maths. */
export const PLATE_LOOP_SECONDS = 0.11;

export function sanitizePlate(settings: Partial<PlateSettings>): PlateSettings {
  const d = PLATE_DEFAULTS;
  return {
    decay: Math.round(clamp(settings.decay ?? d.decay, 0, 100, d.decay)),
    preDelayMs: Math.round(clamp(settings.preDelayMs ?? d.preDelayMs, 0, 200, d.preDelayMs)),
    tone: Math.round(clamp(settings.tone ?? d.tone, -50, 50, d.tone)),
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 100, d.mix)),
    extendTail: settings.extendTail ?? d.extendTail,
  };
}

export function matchingPlatePreset(settings: PlateSettings): PlatePreset | null {
  const clean = sanitizePlate(settings);
  return (
    PLATE_PRESETS.find((p) => {
      const s = sanitizePlate(p.settings);
      return (
        s.decay === clean.decay &&
        s.preDelayMs === clean.preDelayMs &&
        s.tone === clean.tone &&
        s.mix === clean.mix &&
        s.extendTail === clean.extendTail
      );
    }) ?? null
  );
}

/** Tank feedback gain from the decay slider: 0.30–0.92. */
export function plateFeedback(decay: number): number {
  return 0.3 + (clamp(decay, 0, 100, PLATE_DEFAULTS.decay) / 100) * 0.62;
}

/**
 * Tail length in seconds when extending: pre-delay plus tank
 * passes until feedback decay drops under -60 dB, capped.
 * Zero when same-length or mix 0.
 */
export function plateTailSeconds(settings: Partial<PlateSettings>): number {
  const s = sanitizePlate(settings);
  if (!s.extendTail || s.mix <= 0) return 0;
  const fb = plateFeedback(s.decay);
  const passes = Math.max(1, Math.ceil(Math.log(0.001) / Math.log(fb)));
  return Math.min(s.preDelayMs / 1000 + PLATE_LOOP_SECONDS * passes, PLATE_MAX_TAIL_SECONDS);
}

/** One-pole lowpass coefficient for the wet tone. */
export function plateToneCoeff(tone: number, sampleRate: number): number {
  // tone -50 → ~900 Hz cutoff (dark), +50 → ~14 kHz (bright).
  const cutoff = 900 * Math.pow(15.5, (clamp(tone, -50, 50, 0) + 50) / 100);
  return 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate);
}

type Allpass = { buf: Float32Array; idx: number; g: number };
type Delay = { buf: Float32Array; idx: number };

const makeAllpass = (ms: number, g: number, sampleRate: number): Allpass => ({
  buf: new Float32Array(Math.max(1, Math.round((ms / 1000) * sampleRate))),
  idx: 0,
  g,
});
const makeDelay = (ms: number, sampleRate: number): Delay => ({
  buf: new Float32Array(Math.max(1, Math.round((ms / 1000) * sampleRate))),
  idx: 0,
});

function runAllpass(ap: Allpass, x: number): number {
  const delayed = ap.buf[ap.idx]!;
  const y = -ap.g * x + delayed;
  ap.buf[ap.idx] = x + ap.g * y;
  ap.idx = (ap.idx + 1) % ap.buf.length;
  return y;
}

/** Read a delay tap `back` samples behind the write head. */
function tap(d: Delay, back: number): number {
  const len = d.buf.length;
  return d.buf[(d.idx - back + len * 2) % len]!;
}

type Branch = {
  diffusers: Allpass[];
  delayA: Delay;
  apA: Allpass;
  delayB: Delay;
  apB: Allpass;
  damp: number;
  lp: number;
  feedback: number;
};

function makeBranch(scale: number, sampleRate: number): Branch {
  return {
    diffusers: [4.8, 3.6, 2.7, 1.9].map((ms) => makeAllpass(ms * scale, 0.62, sampleRate)),
    delayA: makeDelay(38 * scale, sampleRate),
    apA: makeAllpass(22 * scale, 0.5, sampleRate),
    delayB: makeDelay(51 * scale, sampleRate),
    apB: makeAllpass(17 * scale, 0.5, sampleRate),
    damp: 0,
    lp: 0,
    feedback: 0,
  };
}

/**
 * Render plate reverb: dry stays full; wet is the figure-
 * eight tank — pre-delayed input through diffusers into two
 * cross-coupled branches (stereo; mono self-feeds), tapped
 * densely, tone lowpass on the way out. Mix 0 = exact copy.
 * -1 dB limiter. Output extends by plateTailSeconds when
 * extendTail.
 */
export function renderPlate(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<PlateSettings>,
): Float32Array[] {
  const s = sanitizePlate(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0)
    return channels.map((c) => c.slice());

  const tailSamples = Math.round(plateTailSeconds(s) * sampleRate);
  const outLength = n + tailSamples;
  const preSamples = Math.round((s.preDelayMs / 1000) * sampleRate);
  const fb = plateFeedback(s.decay);
  const wetGain = (s.mix / 100) * 0.85;
  const coeff = plateToneCoeff(s.tone, sampleRate);
  // Loop damping a touch darker than output tone so the
  // tail mellows instead of building harshness.
  const dampCoeff = plateToneCoeff(s.tone - 12, sampleRate);

  const branches = channels.map((_, ch) => makeBranch(ch === 0 ? 1 : 1.037, sampleRate));
  const out = channels.map(() => new Float32Array(outLength));

  for (let i = 0; i < outLength; i++) {
    // Cross-coupled feedback: each branch hears the other
    // branch's last output (figure-eight), mono hears itself.
    const feeds = branches.map((b, ch) =>
      branches.length > 1 ? branches[1 - ch]!.feedback : b.feedback,
    );
    for (let ch = 0; ch < channels.length; ch++) {
      const branch = branches[ch]!;
      const dry = i < n ? channels[ch]![i]! : 0;
      const srcIdx = i - preSamples;
      let x = srcIdx >= 0 && srcIdx < n ? channels[ch]![srcIdx]! : 0;
      for (const ap of branch.diffusers) x = runAllpass(ap, x);
      x = x * 0.7 + feeds[ch]! * fb;

      // Branch A delay → allpass → branch B delay → allpass.
      const aOut = tap(branch.delayA, 0);
      branch.delayA.buf[branch.delayA.idx] = x;
      branch.delayA.idx = (branch.delayA.idx + 1) % branch.delayA.buf.length;
      const apAOut = runAllpass(branch.apA, aOut);
      const bOut = tap(branch.delayB, 0);
      branch.delayB.buf[branch.delayB.idx] = apAOut;
      branch.delayB.idx = (branch.delayB.idx + 1) % branch.delayB.buf.length;
      const apBOut = runAllpass(branch.apB, bOut);

      branch.damp += dampCoeff * (apBOut - branch.damp);
      branch.feedback = branch.damp;

      // Dense taps along both delays = plate density.
      const wet =
        tap(branch.delayA, Math.floor(branch.delayA.buf.length * 0.35)) * 0.5 +
        tap(branch.delayA, Math.floor(branch.delayA.buf.length * 0.8)) * 0.4 +
        apAOut * 0.45 +
        tap(branch.delayB, Math.floor(branch.delayB.buf.length * 0.3)) * 0.5 +
        tap(branch.delayB, Math.floor(branch.delayB.buf.length * 0.75)) * 0.4 +
        apBOut * 0.45;
      branch.lp += coeff * (wet - branch.lp);
      out[ch]![i] = dry + branch.lp * wetGain;
    }
  }
  return applyLimiter(out, sampleRate);
}

export function plateLabel(settings: PlateSettings): string {
  const preset = matchingPlatePreset(settings);
  return `Plate · ${preset ? preset.name : "Custom"}`;
}

export function plateFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-plate-reverb.${ext}`;
}

export function plateSummary(settings: PlateSettings): string {
  const s = sanitizePlate(settings);
  if (s.mix <= 0) return "Mix at zero — this renders the original unchanged.";
  const preset = matchingPlatePreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const tail = s.extendTail
    ? `tail extends ${plateTailSeconds(s).toFixed(2)}s past the end`
    : "same length as the original (tail cut)";
  return `${name}: plate at ${s.mix}% mix, decay ${s.decay}%, pre-delay ${s.preDelayMs} ms, tone ${s.tone > 0 ? "+" : ""}${s.tone}; ${tail}. Dense tank approximation, not a modelled plate.`;
}
