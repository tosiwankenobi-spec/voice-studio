import { highBand, lowBand } from "./deesser";
import { applyLimiter } from "./enhance";

/**
 * Wind & rumble remover (Studio Sound page) — pure, browser-local
 * dynamic high-pass for outdoor recordings, free, no credits,
 * nothing leaves the device until Save.
 *
 * Wind buffeting lives almost entirely below ~120 Hz, well under
 * the voice. A fixed steep high-pass would tame it but also thins
 * the voice for the whole clip. Instead a detector compares
 * low-frequency energy (<120 Hz) against the voice band
 * (250 Hz–3.4 kHz) frame by frame; only when the lows swamp the
 * voice — a gust — does the high-pass cutoff ride up (fast attack,
 * slow release), then settle back to the gentle static rumble cut.
 * Calm passages keep their warmth.
 *
 * Honest limits: classic DSP, not AI. Severe wind that clipped the
 * mic cannot be un-clipped — the distortion harmonics sit in the
 * voice band. Deep voices trade some warmth during gusts at high
 * settings, and a furry windscreen / sheltering the mic beats any
 * repair. The residual preview ("what was removed") should be
 * mostly low rumble; clear voice in it means settings are too hot.
 */

export type WindPresetId = "gentle" | "outdoor-interview" | "strong-gusts";

export type WindSettings = {
  /** How far the cutoff rides toward the maximum in a gust, 0–100. */
  strength: number;
  /** Highest cutoff the dynamic filter reaches, Hz. */
  maxCutoffHz: number;
  /** How readily low energy counts as wind, 0–100. */
  sensitivity: number;
  /** Always-on rumble cut the cutoff rests at, Hz (0 = off). */
  staticCutHz: number;
};

export const WIND_PRESETS: Array<{
  id: WindPresetId;
  label: string;
  blurb: string;
  settings: WindSettings;
}> = [
  {
    id: "gentle",
    label: "Gentle",
    blurb: "Light breeze and handling rumble. Keeps nearly all voice warmth.",
    settings: { strength: 40, maxCutoffHz: 180, sensitivity: 40, staticCutHz: 40 },
  },
  {
    id: "outdoor-interview",
    label: "Outdoor interview",
    blurb: "Good default for speech outside: gusts are cut, calm passages stay full.",
    settings: { strength: 70, maxCutoffHz: 260, sensitivity: 60, staticCutHz: 60 },
  },
  {
    id: "strong-gusts",
    label: "Strong gusts",
    blurb: "Exposed, buffeting wind. Preview carefully — deep voices thin out in gusts.",
    settings: { strength: 100, maxCutoffHz: 380, sensitivity: 80, staticCutHz: 80 },
  },
];

export const DEFAULT_WIND: WindSettings = { ...WIND_PRESETS[1]!.settings };

export const MIN_WIND_STRENGTH = 0;
export const MAX_WIND_STRENGTH = 100;
export const MIN_WIND_CUTOFF_HZ = 120;
export const MAX_WIND_CUTOFF_HZ = 400;
export const MIN_WIND_SENSITIVITY = 0;
export const MAX_WIND_SENSITIVITY = 100;
export const MIN_STATIC_CUT_HZ = 0;
export const MAX_STATIC_CUT_HZ = 100;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export function sanitizeWind(s: WindSettings): WindSettings {
  return {
    strength: Math.round(
      clamp(finiteOr(s.strength, DEFAULT_WIND.strength), MIN_WIND_STRENGTH, MAX_WIND_STRENGTH),
    ),
    maxCutoffHz: Math.round(
      clamp(
        finiteOr(s.maxCutoffHz, DEFAULT_WIND.maxCutoffHz),
        MIN_WIND_CUTOFF_HZ,
        MAX_WIND_CUTOFF_HZ,
      ),
    ),
    sensitivity: Math.round(
      clamp(
        finiteOr(s.sensitivity, DEFAULT_WIND.sensitivity),
        MIN_WIND_SENSITIVITY,
        MAX_WIND_SENSITIVITY,
      ),
    ),
    staticCutHz: Math.round(
      clamp(
        finiteOr(s.staticCutHz, DEFAULT_WIND.staticCutHz),
        MIN_STATIC_CUT_HZ,
        MAX_STATIC_CUT_HZ,
      ),
    ),
  };
}

export function windPresetId(s: WindSettings): WindPresetId | "custom" {
  const clean = sanitizeWind(s);
  return (
    WIND_PRESETS.find(
      (p) =>
        p.settings.strength === clean.strength &&
        p.settings.maxCutoffHz === clean.maxCutoffHz &&
        p.settings.sensitivity === clean.sensitivity &&
        p.settings.staticCutHz === clean.staticCutHz,
    )?.id ?? "custom"
  );
}

export const isWindIdentity = (s: WindSettings) => {
  const clean = sanitizeWind(s);
  return clean.strength <= 0 && clean.staticCutHz <= 0;
};

export function windLabel(s: WindSettings): string {
  const clean = sanitizeWind(s);
  if (isWindIdentity(clean)) return "Wind removed · off";
  const preset = windPresetId(clean);
  return preset === "custom"
    ? `Wind removed · up to ${clean.maxCutoffHz} Hz`
    : `Wind removed · ${WIND_PRESETS.find((p) => p.id === preset)!.label}`;
}

export function windSummary(s: WindSettings, analysis?: WindAnalysis): string {
  const clean = sanitizeWind(s);
  const events = analysis
    ? ` ${analysis.events.length} wind gust${analysis.events.length === 1 ? "" : "s"} detected, low-frequency energy ${analysis.lfLevelDb.toFixed(1)} dBFS.`
    : "";
  return `${windLabel(clean)}, strength ${clean.strength}, sensitivity ${clean.sensitivity}, static cut ${clean.staticCutHz} Hz.${events}`;
}

export function windFileName(sourceName: string, s: WindSettings, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  const preset = windPresetId(s);
  const tag = preset === "custom" ? `${sanitizeWind(s).maxCutoffHz}hz` : preset;
  return `${base}-wind-removed-${tag}.${ext}`;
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

export type WindEvent = {
  startSeconds: number;
  endSeconds: number;
  /** Highest cutoff the filter reached during this gust, Hz. */
  peakCutoffHz: number;
};

export type WindAnalysis = {
  events: WindEvent[];
  /** RMS level of the <120 Hz band, dBFS (-Infinity → reported as -120). */
  lfLevelDb: number;
  /** Fraction of the clip where the cutoff rode above the static cut. */
  gustFraction: number;
  /** Highest cutoff reached anywhere, Hz. */
  maxCutoffReachedHz: number;
};

/**
 * Per-hop gust score 0–1 and the smoothed cutoff curve (Hz) the
 * render will follow. Score comes from LF-vs-voice ratio: wind
 * pushes the lows well above the voice band; a deep voice alone
 * rarely does. An absolute LF floor keeps silence from scoring.
 */
function cutoffCurve(
  channels: Float32Array[],
  sampleRate: number,
  clean: WindSettings,
): { cutoffs: Float32Array; hop: number; scores: Float32Array } {
  const mono = mixDown(channels);
  const n = mono.length;
  const hop = Math.max(1, Math.round(sampleRate * HOP_SECONDS));
  const frame = Math.max(hop, Math.round(sampleRate * FRAME_SECONDS));
  const frames = Math.max(1, Math.ceil(n / hop));
  const lf = lowBand([mono], sampleRate, 120)[0]!;
  const voice = lowBand(highBand([mono], sampleRate, 250), sampleRate, 3400)[0]!;
  // Ratio (dB) where a gust starts scoring, by sensitivity: at 0
  // the lows must be +14 dB over the voice; at 100, -4 dB is enough.
  const ratioStartDb = 14 - (clean.sensitivity / 100) * 18;
  const scores = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const start = f * hop;
    const end = Math.min(n, start + frame);
    let lfSum = 0;
    let voiceSum = 0;
    for (let i = start; i < end; i++) {
      lfSum += lf[i]! * lf[i]!;
      voiceSum += voice[i]! * voice[i]!;
    }
    const count = Math.max(1, end - start);
    const lfRms = Math.sqrt(lfSum / count);
    const voiceRms = Math.sqrt(voiceSum / count);
    if (lfRms < 0.003) {
      scores[f] = 0; // below ~-50 dBFS there is no gust to chase
      continue;
    }
    const ratioDb = toDb(lfRms) - toDb(Math.max(voiceRms, 1e-6));
    // Smoothstep over a 12 dB window above the start ratio.
    const t = clamp((ratioDb - ratioStartDb) / 12, 0, 1);
    scores[f] = t * t * (3 - 2 * t);
  }
  const base = clean.staticCutHz;
  const ceiling = base + (clean.maxCutoffHz - base) * (clean.strength / 100);
  const cutoffs = new Float32Array(frames);
  // Fast attack (~60 ms), slow release (~500 ms) in hop units.
  const attack = 1 - Math.exp(-HOP_SECONDS / 0.06);
  const release = 1 - Math.exp(-HOP_SECONDS / 0.5);
  let current = base;
  for (let f = 0; f < frames; f++) {
    const target = base + (ceiling - base) * scores[f]!;
    current += (target - current) * (target > current ? attack : release);
    cutoffs[f] = current;
  }
  return { cutoffs, hop, scores };
}

function eventsFromCurve(
  cutoffs: Float32Array,
  scores: Float32Array,
  clean: WindSettings,
): WindEvent[] {
  const events: WindEvent[] = [];
  const threshold = clean.staticCutHz + 20;
  let start = -1;
  let peak = 0;
  let gap = 0;
  const close = (endFrame: number) => {
    if (start < 0) return;
    const startSeconds = start * HOP_SECONDS;
    const endSeconds = endFrame * HOP_SECONDS;
    if (endSeconds - startSeconds >= 0.15) {
      events.push({ startSeconds, endSeconds, peakCutoffHz: Math.round(peak) });
    }
    start = -1;
    peak = 0;
    gap = 0;
  };
  for (let f = 0; f < cutoffs.length; f++) {
    const active = cutoffs[f]! > threshold && scores[f]! > 0.25;
    if (active) {
      if (start < 0) start = f;
      peak = Math.max(peak, cutoffs[f]!);
      gap = 0;
    } else if (start >= 0) {
      gap++;
      if (gap > 30) close(f - gap); // merge gaps under ~0.3 s
    }
  }
  close(cutoffs.length);
  return events.slice(0, 50);
}

function lfLevelDb(channels: Float32Array[], sampleRate: number): number {
  const mono = mixDown(channels);
  if (!mono.length) return -120;
  const lf = lowBand([mono], sampleRate, 120)[0]!;
  let sum = 0;
  for (let i = 0; i < lf.length; i++) sum += lf[i]! * lf[i]!;
  const db = toDb(Math.sqrt(sum / lf.length));
  return Number.isFinite(db) ? db : -120;
}

/** Cheap readout without a render: gust events + LF level. */
export function analyzeWind(
  channels: Float32Array[],
  sampleRate: number,
  settings: WindSettings,
): WindAnalysis {
  const clean = sanitizeWind(settings);
  const n = channels[0]?.length ?? 0;
  if (!n || !channels.length) {
    return { events: [], lfLevelDb: -120, gustFraction: 0, maxCutoffReachedHz: clean.staticCutHz };
  }
  const { cutoffs, scores } = cutoffCurve(channels, sampleRate, clean);
  let gustFrames = 0;
  let maxReached = clean.staticCutHz;
  for (let f = 0; f < cutoffs.length; f++) {
    if (cutoffs[f]! > clean.staticCutHz + 20) gustFrames++;
    maxReached = Math.max(maxReached, cutoffs[f]!);
  }
  return {
    events: eventsFromCurve(cutoffs, scores, clean),
    lfLevelDb: lfLevelDb(channels, sampleRate),
    gustFraction: cutoffs.length ? gustFrames / cutoffs.length : 0,
    maxCutoffReachedHz: Math.round(maxReached),
  };
}

type BiquadState = { x1: number; x2: number; y1: number; y2: number };

/** RBJ high-pass coefficients, Q = 1/√2 (Butterworth). */
function highPassCoeffs(freq: number, sampleRate: number) {
  const f = clamp(freq, 10, sampleRate * 0.45);
  const w = (2 * Math.PI * f) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

export type WindResult = {
  channels: Float32Array[];
  /** What was removed (original − cleaned, before the limiter). */
  residual: Float32Array[];
  analysis: WindAnalysis;
  /** <120 Hz RMS after the render, dBFS. */
  lfAfterDb: number;
};

/**
 * Render with two cascaded time-varying Butterworth high-passes
 * (24 dB/oct) following the cutoff curve, coefficients refreshed
 * per hop and interpolated within it. Identity settings return
 * exact copies; otherwise the render passes the -1 dB limiter.
 */
export function renderWindRemoval(
  channels: Float32Array[],
  sampleRate: number,
  settings: WindSettings,
): WindResult {
  const clean = sanitizeWind(settings);
  const n = channels[0]?.length ?? 0;
  const analysis = analyzeWind(channels, sampleRate, clean);
  if (isWindIdentity(clean) || n === 0 || !channels.length) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      residual: channels.map(() => new Float32Array(n)),
      analysis,
      lfAfterDb: analysis.lfLevelDb,
    };
  }
  const { cutoffs, hop } = cutoffCurve(channels, sampleRate, clean);
  const out = channels.map((ch) => {
    const result = new Float32Array(n);
    const stages: BiquadState[] = [
      { x1: 0, x2: 0, y1: 0, y2: 0 },
      { x1: 0, x2: 0, y1: 0, y2: 0 },
    ];
    let coeffs = highPassCoeffs(Math.max(cutoffs[0] ?? 0, 10), sampleRate);
    let cutoff = cutoffs[0] ?? 0;
    for (let i = 0; i < n; i++) {
      // Refresh coefficients every 64 samples from the interpolated
      // cutoff — per-sample trig would crawl on a 15-minute clip,
      // and 64 samples is far below audibility for a slow ride.
      if (i % 64 === 0) {
        const frameFloat = i / hop;
        const f0 = Math.min(cutoffs.length - 1, Math.floor(frameFloat));
        const f1 = Math.min(cutoffs.length - 1, f0 + 1);
        const frac = frameFloat - f0;
        cutoff = cutoffs[f0]! + (cutoffs[f1]! - cutoffs[f0]!) * frac;
        if (cutoff > 5) coeffs = highPassCoeffs(cutoff, sampleRate);
      }
      // A resting cutoff of 0 Hz means no filtering until a gust.
      let sample = ch[i]!;
      if (cutoff > 5) {
        const c = coeffs;
        for (const st of stages) {
          const y = c.b0 * sample + c.b1 * st.x1 + c.b2 * st.x2 - c.a1 * st.y1 - c.a2 * st.y2;
          st.x2 = st.x1;
          st.x1 = sample;
          st.y2 = st.y1;
          st.y1 = y;
          sample = y;
        }
      } else {
        for (const st of stages) {
          st.x2 = st.x1;
          st.x1 = sample;
          st.y2 = st.y1;
          st.y1 = sample;
        }
      }
      result[i] = sample;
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
