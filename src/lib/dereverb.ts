import { applyLimiter } from "./enhance";
import { FFT_SIZE, fft } from "./noise-reduction";

/**
 * Dereverb (Studio Sound page) — pure, browser-local late-reverb
 * suppression, free, no credits, nothing leaves the device until Save.
 *
 * Classic spectral suppression, NOT AI: the clip is split into
 * overlapping Hann-windowed frames (the noise-reduction STFT). For
 * each frequency bin a slowly decaying envelope remembers recent
 * direct sound; energy that sits well below that envelope is mostly
 * the room's decaying tail (late reverb), so those bins are turned
 * down toward a floor set by the amount control. New direct sound —
 * a fresh syllable at envelope level — passes untouched. Gains are
 * smoothed across frequency and time against musical noise and
 * computed from the mono mix, applied stereo-linked.
 *
 * Honest limits: early reflections fused with the voice cannot be
 * separated this way, strong settings sound watery/thin, and a dry
 * re-record closer to the mic beats any dereverb. The residual
 * preview ("what was removed") should sound like echoey wash; clear
 * voice in it means the amount is too high.
 */

export type DereverbPresetId = "gentle" | "small-room" | "hall";

export type DereverbSettings = {
  /** Maximum attenuation of tail-only bins, dB (0 = off/identity). */
  amountDb: number;
  /** How far below the direct envelope counts as tail, 0–100. */
  sensitivity: number;
  /** Room decay length the envelope assumes, seconds. */
  tailSeconds: number;
};

export const DEREVERB_PRESETS: Array<{
  id: DereverbPresetId;
  label: string;
  blurb: string;
  settings: DereverbSettings;
}> = [
  {
    id: "gentle",
    label: "Gentle",
    blurb: "Takes the edge off a slightly live room. Safest for natural speech.",
    settings: { amountDb: 8, sensitivity: 40, tailSeconds: 0.6 },
  },
  {
    id: "small-room",
    label: "Small room",
    blurb: "Good default for bedrooms, offices and untreated rooms under narration.",
    settings: { amountDb: 14, sensitivity: 60, tailSeconds: 1.0 },
  },
  {
    id: "hall",
    label: "Hall",
    blurb: "For churches, halls and big echoey spaces. Preview carefully — speech can thin out.",
    settings: { amountDb: 20, sensitivity: 80, tailSeconds: 2.0 },
  },
];

export const DEFAULT_DEREVERB: DereverbSettings = { ...DEREVERB_PRESETS[1]!.settings };

export const MIN_DEREVERB_AMOUNT_DB = 0;
export const MAX_DEREVERB_AMOUNT_DB = 24;
export const MIN_DEREVERB_SENSITIVITY = 0;
export const MAX_DEREVERB_SENSITIVITY = 100;
export const MIN_TAIL_SECONDS = 0.2;
export const MAX_TAIL_SECONDS = 3;

const HOP = FFT_SIZE / 4;
const BINS = FFT_SIZE / 2 + 1;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const lin = (db: number) => Math.pow(10, db / 20);
const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export function sanitizeDereverb(s: DereverbSettings): DereverbSettings {
  return {
    amountDb: clamp(
      finiteOr(s.amountDb, DEFAULT_DEREVERB.amountDb),
      MIN_DEREVERB_AMOUNT_DB,
      MAX_DEREVERB_AMOUNT_DB,
    ),
    sensitivity: Math.round(
      clamp(
        finiteOr(s.sensitivity, DEFAULT_DEREVERB.sensitivity),
        MIN_DEREVERB_SENSITIVITY,
        MAX_DEREVERB_SENSITIVITY,
      ),
    ),
    tailSeconds: clamp(
      finiteOr(s.tailSeconds, DEFAULT_DEREVERB.tailSeconds),
      MIN_TAIL_SECONDS,
      MAX_TAIL_SECONDS,
    ),
  };
}

export function dereverbPresetId(s: DereverbSettings): DereverbPresetId | "custom" {
  const clean = sanitizeDereverb(s);
  return (
    DEREVERB_PRESETS.find(
      (p) =>
        p.settings.amountDb === clean.amountDb &&
        p.settings.sensitivity === clean.sensitivity &&
        p.settings.tailSeconds === clean.tailSeconds,
    )?.id ?? "custom"
  );
}

export const isDereverbIdentity = (s: DereverbSettings) => sanitizeDereverb(s).amountDb <= 0;

export function dereverbLabel(s: DereverbSettings): string {
  const clean = sanitizeDereverb(s);
  if (clean.amountDb <= 0) return "Dereverbed · off";
  const preset = dereverbPresetId(clean);
  return preset === "custom"
    ? `Dereverbed · ${clean.amountDb} dB`
    : `Dereverbed · ${DEREVERB_PRESETS.find((p) => p.id === preset)!.label}`;
}

export function dereverbSummary(s: DereverbSettings, analysis?: DereverbAnalysis): string {
  const clean = sanitizeDereverb(s);
  const rt =
    analysis?.rt60Seconds != null
      ? ` Estimated room decay (RT60) about ${analysis.rt60Seconds.toFixed(1)}s.`
      : "";
  return `${dereverbLabel(clean)}, sensitivity ${clean.sensitivity}, tail ${clean.tailSeconds.toFixed(1)}s.${rt}`;
}

export function dereverbFileName(sourceName: string, s: DereverbSettings, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  const preset = dereverbPresetId(s);
  const tag = preset === "custom" ? `${sanitizeDereverb(s).amountDb}db` : preset;
  return `${base}-dereverbed-${tag}.${ext}`;
}

const HANN = (() => {
  const w = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE);
  return w;
})();

function mixDown(channels: Float32Array[]): Float32Array {
  const n = channels[0]?.length ?? 0;
  const mono = new Float32Array(n);
  if (!channels.length) return mono;
  for (const ch of channels) for (let i = 0; i < n; i++) mono[i]! += ch[i]! / channels.length;
  return mono;
}

function frameStarts(length: number): number[] {
  const starts: number[] = [];
  for (let s = -HOP; s < length; s += HOP) starts.push(s);
  return starts.length ? starts : [0];
}

/**
 * Envelope decay per hop. The remembered direct envelope falls at
 * roughly 60 dB over 2.5× the tail setting — slower than a real room
 * tail of that length — so genuine decay drops below the envelope
 * and is recognised as late reverb, while sustained direct sound
 * keeps refreshing it.
 */
function envelopeDecay(sampleRate: number, tailSeconds: number): number {
  const hopSeconds = HOP / sampleRate;
  return Math.pow(10, (-3 * hopSeconds) / (tailSeconds * 2.5));
}

/** Ratio below the envelope where suppression starts (sensitivity). */
const ratioThreshold = (sensitivity: number) => 0.25 + (sensitivity / 100) * 0.65;

export type DereverbResult = {
  channels: Float32Array[];
  /** What was removed (original − cleaned, before the limiter). */
  residual: Float32Array[];
  /** Fraction of frames where mean gain dropped below 0.9. */
  treatedFraction: number;
};

/**
 * Render the dereverbed audio plus the residual. Amount 0 returns
 * exact copies. Non-identity renders pass the -1 dB limiter.
 */
export function renderDereverb(
  channels: Float32Array[],
  sampleRate: number,
  settings: DereverbSettings,
): DereverbResult {
  const clean = sanitizeDereverb(settings);
  const n = channels[0]?.length ?? 0;
  if (clean.amountDb <= 0 || n === 0 || !channels.length) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      residual: channels.map(() => new Float32Array(n)),
      treatedFraction: 0,
    };
  }
  const mono = mixDown(channels);
  const floor = lin(-clean.amountDb);
  const threshold = ratioThreshold(clean.sensitivity);
  const decay = envelopeDecay(sampleRate, clean.tailSeconds);
  const starts = frameStarts(n);
  const out = channels.map(() => new Float32Array(n));
  const envelope = new Float32Array(n);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const directEnv = new Float32Array(BINS);
  let prevGains: Float32Array | null = null;
  let treated = 0;

  for (const start of starts) {
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < FFT_SIZE; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < n) re[i] = mono[idx]! * HANN[i]!;
    }
    fft(re, im);
    const gains = new Float32Array(BINS);
    for (let b = 0; b < BINS; b++) {
      const mag = Math.hypot(re[b]!, im[b]!);
      const env = directEnv[b]!;
      if (mag <= 1e-12 || env <= 1e-12) {
        gains[b] = mag <= 1e-12 && env > 1e-12 ? floor : 1;
      } else {
        const ratio = mag / env;
        gains[b] = ratio >= threshold ? 1 : floor + (1 - floor) * Math.pow(ratio / threshold, 1.5);
      }
      directEnv[b] = Math.max(mag, env * decay);
    }
    // Frequency smoothing (3-bin moving average).
    const smoothed = new Float32Array(BINS);
    for (let b = 0; b < BINS; b++) {
      const lo = gains[Math.max(0, b - 1)]!;
      const hi = gains[Math.min(BINS - 1, b + 1)]!;
      smoothed[b] = (lo + 2 * gains[b]! + hi) / 4;
    }
    // Time smoothing: suppress fast, recover slower against chatter.
    if (prevGains) {
      for (let b = 0; b < BINS; b++) {
        const target = smoothed[b]!;
        const prev = prevGains[b]!;
        smoothed[b] = target < prev ? prev + (target - prev) * 0.7 : prev + (target - prev) * 0.35;
      }
    }
    prevGains = smoothed;
    let gainSum = 0;
    for (let b = 0; b < BINS; b++) gainSum += smoothed[b]!;
    if (gainSum / BINS < 0.9) treated++;

    for (let c = 0; c < channels.length; c++) {
      re.fill(0);
      im.fill(0);
      const ch = channels[c]!;
      for (let i = 0; i < FFT_SIZE; i++) {
        const idx = start + i;
        if (idx >= 0 && idx < n) re[i] = ch[idx]! * HANN[i]!;
      }
      fft(re, im);
      for (let b = 0; b < BINS; b++) {
        re[b]! *= smoothed[b]!;
        im[b]! *= smoothed[b]!;
        if (b > 0 && b < FFT_SIZE / 2) {
          re[FFT_SIZE - b]! *= smoothed[b]!;
          im[FFT_SIZE - b]! *= smoothed[b]!;
        }
      }
      fft(re, im, true);
      const outCh = out[c]!;
      for (let i = 0; i < FFT_SIZE; i++) {
        const idx = start + i;
        if (idx >= 0 && idx < n) outCh[idx]! += re[i]!;
      }
    }
    for (let i = 0; i < FFT_SIZE; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < n) envelope[idx]! += HANN[i]!;
    }
  }
  for (let c = 0; c < out.length; c++) {
    const outCh = out[c]!;
    for (let i = 0; i < n; i++) {
      const env = envelope[i]!;
      outCh[i] = env > 1e-6 ? outCh[i]! / env : 0;
    }
  }
  const residual = channels.map((ch, c) => {
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) r[i] = ch[i]! - out[c]![i]!;
    return r;
  });
  return {
    channels: applyLimiter(out, sampleRate),
    residual,
    treatedFraction: starts.length ? treated / starts.length : 0,
  };
}

export type DereverbAnalysis = {
  /**
   * Estimated RT60 (seconds for the room tail to fall 60 dB), from
   * decay slopes after level peaks. An estimate — speech rarely
   * gives a clean laboratory decay — or null when no clear decay
   * stretch was found.
   */
  rt60Seconds: number | null;
  /** Decay stretches the estimate is based on. */
  decayStretches: number;
  /** Level of quiet-frame tails relative to loud frames, dB (≤0). */
  tailLevelDb: number;
};

/**
 * Cheap readout without a render: 50 ms frame levels, decay-slope
 * regression on falling stretches after peaks, and how loud the
 * quiet frames sit under the loud ones.
 */
export function analyzeDereverb(channels: Float32Array[], sampleRate: number): DereverbAnalysis {
  const mono = mixDown(channels);
  const frame = Math.max(1, Math.round(sampleRate * 0.05));
  const levels: number[] = [];
  for (let s = 0; s < mono.length; s += frame) {
    const end = Math.min(mono.length, s + frame);
    let sum = 0;
    for (let i = s; i < end; i++) sum += mono[i]! * mono[i]!;
    const rms = Math.sqrt(sum / Math.max(1, end - s));
    levels.push(toDb(rms));
  }
  const finite = levels.filter((l) => Number.isFinite(l));
  if (finite.length < 8) return { rt60Seconds: null, decayStretches: 0, tailLevelDb: 0 };
  const sorted = [...finite].sort((a, b) => a - b);
  const loud = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))]!;
  const quiet = sorted[Math.floor(sorted.length * 0.1)]!;
  const tailLevelDb = Math.min(0, quiet - loud);

  // Falling stretches: start at a local peak near the loud level,
  // follow while level generally falls (small rises tolerated),
  // stop on a clear new onset (+6 dB) or after 4 s. Regress dB vs
  // time over the stretch; RT60 = 60 / |slope|.
  const frameSeconds = frame / sampleRate;
  const rt60s: number[] = [];
  let i = 1;
  while (i < levels.length - 4) {
    const isPeak =
      Number.isFinite(levels[i]!) &&
      levels[i]! >= loud - 12 &&
      levels[i]! >= levels[i - 1]! &&
      levels[i]! > levels[i + 1]!;
    if (!isPeak) {
      i++;
      continue;
    }
    let j = i + 1;
    let trough = levels[i]!;
    while (j < levels.length && j - i <= Math.round(4 / frameSeconds)) {
      const level = levels[j]!;
      if (!Number.isFinite(level)) break;
      if (level > trough + 6) break;
      trough = Math.min(trough, level);
      j++;
    }
    const drop = levels[i]! - trough;
    const span = j - i;
    if (span >= 4 && drop >= 8) {
      // Least-squares slope over the stretch (finite points only).
      let count = 0;
      let sumX = 0;
      let sumY = 0;
      let sumXX = 0;
      let sumXY = 0;
      for (let k = i; k < j; k++) {
        const y = levels[k]!;
        if (!Number.isFinite(y)) continue;
        const x = (k - i) * frameSeconds;
        count++;
        sumX += x;
        sumY += y;
        sumXX += x * x;
        sumXY += x * y;
      }
      const denom = count * sumXX - sumX * sumX;
      if (count >= 4 && denom > 0) {
        const slope = (count * sumXY - sumX * sumY) / denom;
        if (slope < -3) rt60s.push(clamp(60 / -slope, 0.1, 6));
      }
      i = j;
    } else {
      i++;
    }
  }
  rt60s.sort((a, b) => a - b);
  return {
    rt60Seconds: rt60s.length ? rt60s[Math.floor(rt60s.length / 2)]! : null,
    decayStretches: rt60s.length,
    tailLevelDb,
  };
}
