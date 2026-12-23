import { highBand, lowBand } from "./deesser";
import { applyLimiter } from "./enhance";

/**
 * Plosive (p-pop) remover (Studio Sound page) — pure, browser-local
 * dynamic low-band attenuation for mic pops, free, no credits,
 * nothing leaves the device until Save.
 *
 * A plosive pop is a short burst of low-frequency energy (mostly
 * below ~150 Hz) when a p/b puff hits the microphone. A fixed
 * high-pass would tame pops but thin the voice for the whole clip.
 * Instead a detector compares low-frequency energy against the
 * voice band (250 Hz–3.4 kHz) frame by frame and only keeps SHORT
 * runs (under ~300 ms) where the lows swamp the voice — sustained
 * low energy is wind or a deep voice, not a pop, and is left alone
 * (the Wind & rumble remover handles that). During a detected pop
 * the render crossfades to a steep high-pass, with a
 * ~20 ms lookahead so the cut is already in place at the pop's
 * onset, then releases quickly. Everything outside pops is
 * untouched.
 *
 * Honest limits: classic DSP, not AI, and detection is
 * threshold-based — a very soft pop may be missed (raise
 * sensitivity) and a strong pop that clipped the mic leaves
 * voice-band distortion no low cut can undo; it may need a second
 * pass or the Spectral repair panel. A pop filter / mic angle
 * beats any repair. The residual preview ("what was removed")
 * should be mostly low thumps; clear voice in it means settings
 * are too hot.
 */

export type PlosivePresetId = "gentle" | "standard" | "strong-pops";

export type PlosiveSettings = {
  /** How fully the render crossfades to the high-pass during a pop, 0–100. */
  strength: number;
  /** How readily a low burst counts as a pop, 0–100. */
  sensitivity: number;
  /** Top of the low band that gets attenuated during pops, Hz. */
  cutoffHz: number;
};

export const PLOSIVE_PRESETS: Array<{
  id: PlosivePresetId;
  label: string;
  blurb: string;
  settings: PlosiveSettings;
}> = [
  {
    id: "gentle",
    label: "Gentle",
    blurb: "Soft pops on an otherwise clean take. Keeps nearly all voice warmth.",
    settings: { strength: 50, sensitivity: 40, cutoffHz: 140 },
  },
  {
    id: "standard",
    label: "Standard",
    blurb: "Good default for podcast speech recorded close to the mic.",
    settings: { strength: 80, sensitivity: 60, cutoffHz: 170 },
  },
  {
    id: "strong-pops",
    label: "Strong pops",
    blurb: "Hard p/b thumps. Preview carefully — deep voices can thin during pops.",
    settings: { strength: 100, sensitivity: 80, cutoffHz: 220 },
  },
];

export const DEFAULT_PLOSIVE: PlosiveSettings = { ...PLOSIVE_PRESETS[1]!.settings };

export const MIN_PLOSIVE_STRENGTH = 0;
export const MAX_PLOSIVE_STRENGTH = 100;
export const MIN_PLOSIVE_SENSITIVITY = 0;
export const MAX_PLOSIVE_SENSITIVITY = 100;
export const MIN_PLOSIVE_CUTOFF_HZ = 100;
export const MAX_PLOSIVE_CUTOFF_HZ = 250;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export function sanitizePlosive(s: PlosiveSettings): PlosiveSettings {
  return {
    strength: Math.round(
      clamp(
        finiteOr(s.strength, DEFAULT_PLOSIVE.strength),
        MIN_PLOSIVE_STRENGTH,
        MAX_PLOSIVE_STRENGTH,
      ),
    ),
    sensitivity: Math.round(
      clamp(
        finiteOr(s.sensitivity, DEFAULT_PLOSIVE.sensitivity),
        MIN_PLOSIVE_SENSITIVITY,
        MAX_PLOSIVE_SENSITIVITY,
      ),
    ),
    cutoffHz: Math.round(
      clamp(
        finiteOr(s.cutoffHz, DEFAULT_PLOSIVE.cutoffHz),
        MIN_PLOSIVE_CUTOFF_HZ,
        MAX_PLOSIVE_CUTOFF_HZ,
      ),
    ),
  };
}

export function plosivePresetId(s: PlosiveSettings): PlosivePresetId | "custom" {
  const clean = sanitizePlosive(s);
  return (
    PLOSIVE_PRESETS.find(
      (p) =>
        p.settings.strength === clean.strength &&
        p.settings.sensitivity === clean.sensitivity &&
        p.settings.cutoffHz === clean.cutoffHz,
    )?.id ?? "custom"
  );
}

export const isPlosiveIdentity = (s: PlosiveSettings) => sanitizePlosive(s).strength <= 0;

export function plosiveLabel(s: PlosiveSettings): string {
  const clean = sanitizePlosive(s);
  if (isPlosiveIdentity(clean)) return "Pops removed · off";
  const preset = plosivePresetId(clean);
  return preset === "custom"
    ? `Pops removed · below ${clean.cutoffHz} Hz`
    : `Pops removed · ${PLOSIVE_PRESETS.find((p) => p.id === preset)!.label}`;
}

export function plosiveSummary(s: PlosiveSettings, analysis?: PlosiveAnalysis): string {
  const clean = sanitizePlosive(s);
  const events = analysis
    ? ` ${analysis.events.length} plosive pop${analysis.events.length === 1 ? "" : "s"} detected.`
    : "";
  return `${plosiveLabel(clean)}, strength ${clean.strength}, sensitivity ${clean.sensitivity}, low band below ${clean.cutoffHz} Hz.${events}`;
}

export function plosiveFileName(sourceName: string, s: PlosiveSettings, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  const preset = plosivePresetId(s);
  const tag = preset === "custom" ? `${sanitizePlosive(s).cutoffHz}hz` : preset;
  return `${base}-pops-removed-${tag}.${ext}`;
}

function mixDown(channels: Float32Array[]): Float32Array {
  const n = channels[0]?.length ?? 0;
  const mono = new Float32Array(n);
  if (!channels.length) return mono;
  for (const ch of channels) for (let i = 0; i < n; i++) mono[i]! += ch[i]! / channels.length;
  return mono;
}

const FRAME_SECONDS = 0.02;
const HOP_SECONDS = 0.01;
/** Runs longer than this are wind/deep voice, not a pop. */
const MAX_POP_FRAMES = 30; // ~300 ms at 10 ms hop
const LOOKAHEAD_FRAMES = 2; // ~20 ms

export type PlosiveEvent = {
  startSeconds: number;
  endSeconds: number;
  /** Peak low-band level during this pop, dBFS. */
  peakLfDb: number;
};

export type PlosiveAnalysis = {
  events: PlosiveEvent[];
  /** RMS level of the <150 Hz band, dBFS (-Infinity → reported as -120). */
  lfLevelDb: number;
  /** Fraction of the clip inside detected pops. */
  popFraction: number;
};

/**
 * Per-hop pop score 0–1. Score comes from LF-vs-voice ratio: a pop
 * pushes the lows well above the voice band for a fraction of a
 * second. An absolute LF floor keeps silence from scoring, and
 * sustained runs are zeroed — that is wind or voice, not a pop.
 */
function popScores(
  channels: Float32Array[],
  sampleRate: number,
  clean: PlosiveSettings,
): { scores: Float32Array; hop: number; lfPeakDb: Float32Array } {
  const mono = mixDown(channels);
  const n = mono.length;
  const hop = Math.max(1, Math.round(sampleRate * HOP_SECONDS));
  const frame = Math.max(hop, Math.round(sampleRate * FRAME_SECONDS));
  const frames = Math.max(1, Math.ceil(n / hop));
  const lf = lowBand([mono], sampleRate, 150)[0]!;
  const voice = lowBand(highBand([mono], sampleRate, 250), sampleRate, 3400)[0]!;
  // Ratio (dB) where a pop starts scoring, by sensitivity: at 0
  // the lows must be +12 dB over the voice; at 100, -6 dB is enough.
  const ratioStartDb = 12 - (clean.sensitivity / 100) * 18;
  const scores = new Float32Array(frames);
  const lfPeakDb = new Float32Array(frames).fill(-120);
  for (let f = 0; f < frames; f++) {
    const start = f * hop;
    const end = Math.min(n, start + frame);
    let lfSum = 0;
    let voiceSum = 0;
    let lfPeak = 0;
    for (let i = start; i < end; i++) {
      lfSum += lf[i]! * lf[i]!;
      voiceSum += voice[i]! * voice[i]!;
      lfPeak = Math.max(lfPeak, Math.abs(lf[i]!));
    }
    const count = Math.max(1, end - start);
    const lfRms = Math.sqrt(lfSum / count);
    const voiceRms = Math.sqrt(voiceSum / count);
    const peakDb = toDb(lfPeak);
    lfPeakDb[f] = Number.isFinite(peakDb) ? peakDb : -120;
    if (lfRms < 0.003) {
      scores[f] = 0; // below ~-50 dBFS there is no pop to chase
      continue;
    }
    const ratioDb = toDb(lfRms) - toDb(Math.max(voiceRms, 1e-6));
    // Smoothstep over a 10 dB window above the start ratio.
    const t = clamp((ratioDb - ratioStartDb) / 10, 0, 1);
    scores[f] = t * t * (3 - 2 * t);
  }
  // Duration gate: zero sustained runs (wind / deep voice).
  let runStart = -1;
  for (let f = 0; f <= frames; f++) {
    const active = f < frames && scores[f]! > 0.25;
    if (active && runStart < 0) runStart = f;
    if (!active && runStart >= 0) {
      if (f - runStart > MAX_POP_FRAMES) {
        for (let i = runStart; i < f; i++) scores[i] = 0;
      }
      runStart = -1;
    }
  }
  return { scores, hop, lfPeakDb };
}

function eventsFromScores(
  scores: Float32Array,
  lfPeakDb: Float32Array,
): PlosiveEvent[] {
  const events: PlosiveEvent[] = [];
  let start = -1;
  let peak = -120;
  let gap = 0;
  const close = (endFrame: number) => {
    if (start < 0) return;
    events.push({
      startSeconds: start * HOP_SECONDS,
      endSeconds: endFrame * HOP_SECONDS,
      peakLfDb: Math.round(peak * 10) / 10,
    });
    start = -1;
    peak = -120;
    gap = 0;
  };
  for (let f = 0; f < scores.length; f++) {
    if (scores[f]! > 0.25) {
      if (start < 0) start = f;
      peak = Math.max(peak, lfPeakDb[f]!);
      gap = 0;
    } else if (start >= 0) {
      gap++;
      if (gap > 5) close(f - gap); // merge gaps under ~50 ms
    }
  }
  close(scores.length);
  return events.slice(0, 100);
}

function lfLevelDb(channels: Float32Array[], sampleRate: number): number {
  const mono = mixDown(channels);
  if (!mono.length) return -120;
  const lf = lowBand([mono], sampleRate, 150)[0]!;
  let sum = 0;
  for (let i = 0; i < lf.length; i++) sum += lf[i]! * lf[i]!;
  const db = toDb(Math.sqrt(sum / lf.length));
  return Number.isFinite(db) ? db : -120;
}

/** Cheap readout without a render: pop events + LF level. */
export function analyzePlosives(
  channels: Float32Array[],
  sampleRate: number,
  settings: PlosiveSettings,
): PlosiveAnalysis {
  const clean = sanitizePlosive(settings);
  const n = channels[0]?.length ?? 0;
  if (!n || !channels.length) {
    return { events: [], lfLevelDb: -120, popFraction: 0 };
  }
  const { scores, lfPeakDb } = popScores(channels, sampleRate, clean);
  let popFrames = 0;
  for (let f = 0; f < scores.length; f++) if (scores[f]! > 0.25) popFrames++;
  return {
    events: eventsFromScores(scores, lfPeakDb),
    lfLevelDb: lfLevelDb(channels, sampleRate),
    popFraction: scores.length ? popFrames / scores.length : 0,
  };
}

/**
 * Per-hop attenuation envelope 0–1: pop score dilated by the
 * lookahead, then fast attack / ~120 ms release smoothing.
 */
function envelope(scores: Float32Array): Float32Array {
  const frames = scores.length;
  const dilated = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let v = 0;
    for (let k = 0; k <= LOOKAHEAD_FRAMES; k++) {
      v = Math.max(v, scores[Math.min(frames - 1, f + k)]!);
    }
    dilated[f] = v;
  }
  const attack = 1 - Math.exp(-HOP_SECONDS / 0.01);
  const release = 1 - Math.exp(-HOP_SECONDS / 0.06);
  const env = new Float32Array(frames);
  let current = 0;
  for (let f = 0; f < frames; f++) {
    const target = dilated[f]!;
    current += (target - current) * (target > current ? attack : release);
    env[f] = current;
  }
  return env;
}

export type PlosiveResult = {
  channels: Float32Array[];
  /** What was removed (original − cleaned, before the limiter). */
  residual: Float32Array[];
  analysis: PlosiveAnalysis;
  /** <150 Hz RMS after the render, dBFS. */
  lfAfterDb: number;
};

/**
 * Render by crossfading to a steady steep high-pass (deesser
 * `highBand`, 24 dB/oct at the cutoff) following the pop envelope:
 * out = (1 − e)·original + e·high-passed, e = envelope × strength.
 * Outside detected pops e is ~0, so the audio is essentially
 * unchanged, and there is no filter ringing leaking into calm
 * passages. Strength 0 is an exact identity copy; otherwise the
 * render passes the -1 dB limiter. (Subtracting a low-passed copy
 * instead underperforms: the low band's phase lag leaves much of
 * the thump behind — caught by the synthetic pop test.)
 */
export function renderPlosiveRemoval(
  channels: Float32Array[],
  sampleRate: number,
  settings: PlosiveSettings,
): PlosiveResult {
  const clean = sanitizePlosive(settings);
  const n = channels[0]?.length ?? 0;
  const analysis = analyzePlosives(channels, sampleRate, clean);
  if (isPlosiveIdentity(clean) || n === 0 || !channels.length) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      residual: channels.map(() => new Float32Array(n)),
      analysis,
      lfAfterDb: analysis.lfLevelDb,
    };
  }
  const { scores, hop } = popScores(channels, sampleRate, clean);
  const env = envelope(scores);
  const gain = clean.strength / 100;
  const highs = highBand(channels, sampleRate, clean.cutoffHz);
  const out = channels.map((ch, c) => {
    const result = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const frameFloat = i / hop;
      const f0 = Math.min(env.length - 1, Math.floor(frameFloat));
      const f1 = Math.min(env.length - 1, f0 + 1);
      const frac = frameFloat - f0;
      const e = gain * (env[f0]! + (env[f1]! - env[f0]!) * frac);
      result[i] = (1 - e) * ch[i]! + e * highs[c]![i]!;
    }
    return result;
  });
  const residual = channels.map((ch, c) => {
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) r[i] = ch[i]! - out[c]![i]!;
    return r;
  });
  return {
    channels: applyLimiter(out, sampleRate),
    residual,
    analysis,
    lfAfterDb: lfLevelDb(out, sampleRate),
  };
}
