import { analyzeAudio, applyLimiter } from "./enhance";

/**
 * Transient shaper (Studio Sound page) — pure DSP.
 *
 * Two stereo-linked peak envelopes watch the recording: a fast one
 * (sub-ms rise, ~20 ms fall) and a slow one (~25 ms rise, ~180 ms
 * fall). Where the fast envelope jumps above the slow one, a
 * transient is starting — a consonant, a plosive pop, a drum hit.
 * Where it sinks below, the sound is in its body/decay (sustain).
 * The Attack control (-100..+100) gains only the transient moments
 * up or down; Sustain does the same for the body that follows.
 * Sensitivity sets how big an envelope difference counts.
 *
 * This is level-based envelope maths, NOT source separation: it
 * cannot tell a plosive from a drum hit or a door slam, and a loud
 * sustain boost also lifts room tone and reverb tails. Identity
 * (attack 0, sustain 0) returns exact copies; anything else passes
 * Studio Sound's applyLimiter -1 dB ceiling, with optional auto
 * level-match to the input LUFS so A/B compares shape, not volume.
 * Free and browser-local; original never overwritten.
 */

export type TransientShaperSettings = {
  /** Transient gain direction/amount, -100 (soften) .. +100 (sharpen). */
  attack: number;
  /** Body/decay gain direction/amount, -100 (dry/short) .. +100 (full/long). */
  sustain: number;
  /** How readily envelope differences count, 0–100. */
  sensitivity: number;
  /** Gain the render back to the input integrated LUFS. */
  autoLevel: boolean;
};

export type TransientPreset = {
  id: string;
  label: string;
  blurb: string;
  settings: TransientShaperSettings;
};

export const TRANSIENT_PRESETS: TransientPreset[] = [
  {
    id: "soften-plosives",
    label: "Soften plosives",
    blurb:
      "Pulls down the pop of p/b/t consonants and other sharp starts while leaving the voice body alone — close-mic speech that pokes at the listener.",
    settings: { attack: -55, sustain: 10, sensitivity: 60, autoLevel: true },
  },
  {
    id: "speech-clarity",
    label: "Speech clarity",
    blurb:
      "Lifts consonant starts a little and trims the body between them, so dull or distant speech reads clearer without turning everything up.",
    settings: { attack: 35, sustain: -15, sensitivity: 55, autoLevel: true },
  },
  {
    id: "punch",
    label: "Punch",
    blurb:
      "Strong attack lift with a drier sustain — drum hits and percussive sounds snap harder. On speech this can get spitty; listen to B before saving.",
    settings: { attack: 70, sustain: -30, sensitivity: 65, autoLevel: true },
  },
  {
    id: "gentle",
    label: "Gentle",
    blurb:
      "A small nudge either way: slightly softer starts, slightly fuller body. The safe first try on a recording that is nearly right.",
    settings: { attack: -20, sustain: 15, sensitivity: 40, autoLevel: true },
  },
];

export const DEFAULT_TRANSIENT_SHAPER: TransientShaperSettings = {
  ...TRANSIENT_PRESETS[0]!.settings,
};

/** Max attack gain at ±100, dB. */
export const MAX_ATTACK_GAIN_DB = 12;
/** Max sustain gain at ±100, dB. */
export const MAX_SUSTAIN_GAIN_DB = 9;

const clamp = (v: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

export function sanitizeTransientShaper(
  settings: Partial<TransientShaperSettings>,
): TransientShaperSettings {
  const bipolar = (v: number | undefined) => Math.round(clamp(v ?? 0, -100, 100, 0));
  return {
    attack: bipolar(settings.attack),
    sustain: bipolar(settings.sustain),
    sensitivity: Math.round(clamp(settings.sensitivity ?? 50, 0, 100, 50)),
    autoLevel: settings.autoLevel === undefined ? true : settings.autoLevel === true,
  };
}

export function transientPresetId(settings: TransientShaperSettings): string {
  const s = sanitizeTransientShaper(settings);
  const match = TRANSIENT_PRESETS.find((p) => {
    const q = p.settings;
    return (
      q.attack === s.attack &&
      q.sustain === s.sustain &&
      q.sensitivity === s.sensitivity &&
      q.autoLevel === s.autoLevel
    );
  });
  return match?.id ?? "custom";
}

export function isTransientIdentity(settings: TransientShaperSettings): boolean {
  const s = sanitizeTransientShaper(settings);
  return s.attack === 0 && s.sustain === 0;
}

const EPS = 1e-7;
const toDb = (v: number) => 20 * Math.log10(Math.max(EPS, v));

type EnvelopeData = {
  /** Total gain per sample, dB. */
  gainDb: Float32Array;
  /** Attack-component gain per sample, dB. */
  attackGainDb: Float32Array;
  /** Sustain-component gain per sample, dB. */
  sustainGainDb: Float32Array;
  fastDb: Float32Array;
  slowDb: Float32Array;
  /** Fast-minus-slow envelope difference per sample, dB. */
  diffDb: Float32Array;
};

/**
 * Fast/slow envelope difference → attack + sustain gain curves.
 * Stereo-linked: one gain curve from the louder channel, applied to
 * every channel so the stereo image never wanders.
 */
function computeEnvelopes(
  channels: Float32Array[],
  sampleRate: number,
  s: TransientShaperSettings,
): EnvelopeData {
  const n = channels[0]?.length ?? 0;
  const gainDb = new Float32Array(n);
  const attackGainDb = new Float32Array(n);
  const sustainGainDb = new Float32Array(n);
  const fastDb = new Float32Array(n);
  const slowDb = new Float32Array(n);
  const diffDb = new Float32Array(n);
  if (!n || !(sampleRate > 0)) {
    return { gainDb, attackGainDb, sustainGainDb, fastDb, slowDb, diffDb };
  }
  const coeff = (tauMs: number) => 1 - Math.exp(-1 / ((tauMs / 1000) * sampleRate));
  const fastUp = coeff(0.3);
  const fastDown = coeff(20);
  const slowUp = coeff(25);
  const slowDown = coeff(180);
  // Sensitivity: higher = smaller difference needed, stronger response.
  const thresholdDb = ((100 - s.sensitivity) / 100) * 6;
  const scale = 0.5 + s.sensitivity / 100;
  const attackMax = (s.attack / 100) * MAX_ATTACK_GAIN_DB;
  const sustainMax = (s.sustain / 100) * MAX_SUSTAIN_GAIN_DB;
  // Gain smoothing: attack component moves fast (it must catch the
  // peak), sustain component glides so the body doesn't pump.
  const attackSmooth = coeff(1);
  const attackRelease = coeff(60);
  const sustainSmooth = coeff(30);

  let fast = 0;
  let slow = 0;
  let attackGain = 0;
  let sustainGain = 0;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (const ch of channels) peak = Math.max(peak, Math.abs(ch[i] ?? 0));
    fast += (peak - fast) * (peak > fast ? fastUp : fastDown);
    slow += (peak - slow) * (peak > slow ? slowUp : slowDown);
    const fDb = toDb(fast);
    const sDb = toDb(slow);
    const diff = fDb - sDb;
    fastDb[i] = fDb;
    slowDb[i] = sDb;
    diffDb[i] = diff;

    let attackTarget = 0;
    if (attackMax !== 0 && diff > thresholdDb) {
      attackTarget = attackMax * Math.tanh(((diff - thresholdDb) * scale) / 6);
    }
    let sustainTarget = 0;
    if (sustainMax !== 0 && diff < -thresholdDb * 0.5) {
      // Don't ride near-silence: fade the sustain move out as the
      // slow envelope drops toward the noise floor.
      const levelWeight = clamp((sDb + 55) / 15, 0, 1, 0);
      sustainTarget =
        sustainMax * Math.tanh(((-diff - thresholdDb * 0.5) * scale) / 6) * levelWeight;
    }
    const aCoeff = Math.abs(attackTarget) > Math.abs(attackGain) ? attackSmooth : attackRelease;
    attackGain += (attackTarget - attackGain) * aCoeff;
    sustainGain += (sustainTarget - sustainGain) * sustainSmooth;
    attackGainDb[i] = attackGain;
    sustainGainDb[i] = sustainGain;
    gainDb[i] = clamp(attackGain + sustainGain, -18, 18, 0);
  }
  return { gainDb, attackGainDb, sustainGainDb, fastDb, slowDb, diffDb };
}

export type TransientPoint = {
  /** Seconds from clip start. */
  t: number;
  fastDb: number;
  slowDb: number;
  gainDb: number;
};

export type TransientAnalysis = {
  /** Detected transient starts (envelope-difference peaks). */
  transientCount: number;
  /** Mean envelope-difference peak at detected transients, dB. */
  meanStrengthDb: number;
  /** Strongest detected transient, dB of envelope difference. */
  maxStrengthDb: number;
  /** Largest attack-component move, signed dB (0 if attack is 0). */
  maxAttackGainDb: number;
  /** Largest sustain-component move, signed dB (0 if sustain is 0). */
  maxSustainGainDb: number;
  /** Downsampled envelope + gain curve for the graph. */
  points: TransientPoint[];
};

/** Count transient starts: diff peaks over a fixed bar, 80 ms apart. */
function countTransients(diffDb: Float32Array, sampleRate: number) {
  const bar = 3;
  const refractory = Math.max(1, Math.round(0.08 * sampleRate));
  let count = 0;
  let sum = 0;
  let max = 0;
  let lastAt = -refractory;
  let i = 0;
  while (i < diffDb.length) {
    if (diffDb[i]! > bar && i - lastAt >= refractory) {
      // Walk to the local peak of this rise.
      let peak = diffDb[i]!;
      let j = i;
      while (j + 1 < diffDb.length && diffDb[j + 1]! >= diffDb[j]! - 0.01 && j - i < refractory) {
        j++;
        peak = Math.max(peak, diffDb[j]!);
      }
      count++;
      sum += peak;
      max = Math.max(max, peak);
      lastAt = i;
      i = j + 1;
    } else {
      i++;
    }
  }
  return { count, mean: count ? sum / count : 0, max };
}

function analyzeFrom(env: EnvelopeData, sampleRate: number): TransientAnalysis {
  const n = env.gainDb.length;
  const { count, mean, max } = countTransients(env.diffDb, sampleRate);
  let maxAttack = 0;
  let maxSustain = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(env.attackGainDb[i]!) > Math.abs(maxAttack)) maxAttack = env.attackGainDb[i]!;
    if (Math.abs(env.sustainGainDb[i]!) > Math.abs(maxSustain)) maxSustain = env.sustainGainDb[i]!;
  }
  const buckets = Math.min(240, Math.max(1, n));
  const points: TransientPoint[] = [];
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor((b * n) / buckets);
    const end = Math.max(start + 1, Math.floor(((b + 1) * n) / buckets));
    let f = -Infinity;
    let sl = -Infinity;
    let g = 0;
    for (let i = start; i < end && i < n; i++) {
      f = Math.max(f, env.fastDb[i]!);
      sl = Math.max(sl, env.slowDb[i]!);
      g = Math.abs(env.gainDb[i]!) > Math.abs(g) ? env.gainDb[i]! : g;
    }
    points.push({
      t: sampleRate > 0 ? start / sampleRate : 0,
      fastDb: Number.isFinite(f) ? f : -90,
      slowDb: Number.isFinite(sl) ? sl : -90,
      gainDb: g,
    });
  }
  return {
    transientCount: count,
    meanStrengthDb: mean,
    maxStrengthDb: max,
    maxAttackGainDb: maxAttack,
    maxSustainGainDb: maxSustain,
    points,
  };
}

export function analyzeTransients(
  channels: Float32Array[],
  sampleRate: number,
  settings: TransientShaperSettings,
): TransientAnalysis {
  const s = sanitizeTransientShaper(settings);
  return analyzeFrom(computeEnvelopes(channels, sampleRate, s), sampleRate);
}

export type TransientResult = {
  channels: Float32Array[];
  analysis: TransientAnalysis;
  lufsBefore: number;
  lufsAfter: number;
  matchGainDb: number;
  identity: boolean;
};

/**
 * Render the shaped audio. Identity (attack 0, sustain 0) returns
 * exact copies with no limiter. Otherwise the shared gain curve is
 * applied to every channel, optional auto level-match gains back to
 * the input LUFS (±12 dB clamp), then the -1 dB limiter.
 */
export function renderTransientShaper(
  channels: Float32Array[],
  sampleRate: number,
  settings: TransientShaperSettings,
): TransientResult {
  const s = sanitizeTransientShaper(settings);
  const n = channels[0]?.length ?? 0;
  const lufsBefore = analyzeAudio(channels, sampleRate).loudnessLufs;
  const env = computeEnvelopes(channels, sampleRate, s);
  const analysis = analyzeFrom(env, sampleRate);
  if (isTransientIdentity(s) || !n || !(sampleRate > 0)) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      analysis,
      lufsBefore,
      lufsAfter: lufsBefore,
      matchGainDb: 0,
      identity: true,
    };
  }
  let mixed = channels.map((ch) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = (ch[i] ?? 0) * Math.pow(10, env.gainDb[i]! / 20);
    }
    return out;
  });
  let matchGainDb = 0;
  if (s.autoLevel) {
    const lufsNow = analyzeAudio(mixed, sampleRate).loudnessLufs;
    if (Number.isFinite(lufsBefore) && Number.isFinite(lufsNow)) {
      matchGainDb = clamp(lufsBefore - lufsNow, -12, 12, 0);
      const lin = Math.pow(10, matchGainDb / 20);
      mixed = mixed.map((ch) => {
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) out[i] = ch[i]! * lin;
        return out;
      });
    }
  }
  const limited = applyLimiter(mixed, sampleRate);
  return {
    channels: limited,
    analysis,
    lufsBefore,
    lufsAfter: analyzeAudio(limited, sampleRate).loudnessLufs,
    matchGainDb,
    identity: false,
  };
}

const signed = (v: number) => `${v > 0 ? "+" : ""}${v}`;

export function transientLabel(settings: TransientShaperSettings): string {
  const s = sanitizeTransientShaper(settings);
  if (isTransientIdentity(s)) return "Transients · unchanged";
  const id = transientPresetId(s);
  if (id !== "custom") {
    return `Transients · ${TRANSIENT_PRESETS.find((p) => p.id === id)!.label}`;
  }
  return `Transients · attack ${signed(s.attack)} · sustain ${signed(s.sustain)}`;
}

export function transientSummary(
  settings: TransientShaperSettings,
  analysis?: TransientAnalysis,
): string {
  const s = sanitizeTransientShaper(settings);
  const parts = [
    `attack ${signed(s.attack)}, sustain ${signed(s.sustain)}, sensitivity ${s.sensitivity}`,
  ];
  if (analysis) {
    parts.push(
      `${analysis.transientCount} transient${analysis.transientCount === 1 ? "" : "s"} detected` +
        (analysis.transientCount
          ? ` (mean strength ${analysis.meanStrengthDb.toFixed(1)} dB)`
          : ""),
      `largest attack move ${signed(Number(analysis.maxAttackGainDb.toFixed(1)))} dB, largest sustain move ${signed(Number(analysis.maxSustainGainDb.toFixed(1)))} dB`,
    );
  }
  return `Transient shaper: ${parts.join(", ")}. Envelope-difference shaping (level-based, not source separation), -1 dB ceiling${
    s.autoLevel ? ", auto level-matched to input LUFS" : ""
  }. Judge A/B at matched loudness.`;
}

export function transientFileName(
  sourceName: string,
  settings: TransientShaperSettings,
  ext: string,
): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clip";
  const id = transientPresetId(settings);
  return `${base}-transients-${id}.${ext}`;
}
