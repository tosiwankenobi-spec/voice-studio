import { applyLimiter } from "./enhance";

/**
 * Noise reduction (Studio Sound page) — pure, browser-local spectral
 * gating, free, no credits, nothing leaves the device until Save.
 *
 * Classic DSP, NOT AI: the clip is split into overlapping Hann-windowed
 * frames (STFT, radix-2 FFT below), a noise profile is measured either
 * from the quietest frames of the clip or from a user-chosen sample at
 * the start, and each frequency bin is turned down by how much of it
 * the profile explains. Gains are smoothed across frequency and time
 * to keep "musical noise" (random warbling tones) down, and a gain
 * floor caps the maximum reduction so the result never goes fully
 * dead. Works best on steady noise — fan, hiss, air conditioning,
 * room tone. It cannot cleanly separate noise that changes (traffic,
 * other voices, music) and strong settings can make speech sound
 * watery; the panel offers a "hear what's removed" residual preview
 * so over-reduction (voice leaking into the removed part) is audible
 * before saving. Mains hum is a narrow tone: a notch/EQ cut is often
 * cleaner than broad reduction, and the UI says so.
 */

export type NoisePresetId = "gentle" | "standard" | "strong";
export type NoiseProfileSource = "quietest" | "start";

export type NoiseReductionSettings = {
  /** Maximum attenuation of noise-only bins, dB (0 = off/identity). */
  amountDb: number;
  /** How aggressively bins near the profile are treated, 0–100. */
  sensitivity: number;
  /** Where the noise profile is measured from. */
  profileSource: NoiseProfileSource;
  /** Seconds at the start used when profileSource is "start". */
  sampleSeconds: number;
};

export const NOISE_PRESETS: Array<{
  id: NoisePresetId;
  label: string;
  blurb: string;
  settings: Pick<NoiseReductionSettings, "amountDb" | "sensitivity">;
}> = [
  {
    id: "gentle",
    label: "Gentle",
    blurb: "Takes the edge off steady hiss or fan noise. Safest for natural speech.",
    settings: { amountDb: 8, sensitivity: 40 },
  },
  {
    id: "standard",
    label: "Standard",
    blurb: "Good default for room tone, fans and air conditioning under narration.",
    settings: { amountDb: 14, sensitivity: 60 },
  },
  {
    id: "strong",
    label: "Strong",
    blurb: "For noisy rooms. Preview carefully — speech can turn watery at this level.",
    settings: { amountDb: 20, sensitivity: 80 },
  },
];

export const DEFAULT_NOISE_REDUCTION: NoiseReductionSettings = {
  amountDb: 14,
  sensitivity: 60,
  profileSource: "quietest",
  sampleSeconds: 2,
};

export const MIN_AMOUNT_DB = 0;
export const MAX_AMOUNT_DB = 24;
export const MIN_SENSITIVITY = 0;
export const MAX_SENSITIVITY = 100;
export const MIN_SAMPLE_SECONDS = 0.5;
export const MAX_SAMPLE_SECONDS = 10;

/** STFT frame size (radix-2) and hop. 2048/512 at 44.1 kHz ≈ 46 ms frames. */
export const FFT_SIZE = 2048;
const HOP = FFT_SIZE / 4;
const BINS = FFT_SIZE / 2 + 1;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const lin = (db: number) => Math.pow(10, db / 20);
const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export function sanitizeNoiseReduction(s: NoiseReductionSettings): NoiseReductionSettings {
  return {
    amountDb: clamp(
      finiteOr(s.amountDb, DEFAULT_NOISE_REDUCTION.amountDb),
      MIN_AMOUNT_DB,
      MAX_AMOUNT_DB,
    ),
    sensitivity: Math.round(
      clamp(
        finiteOr(s.sensitivity, DEFAULT_NOISE_REDUCTION.sensitivity),
        MIN_SENSITIVITY,
        MAX_SENSITIVITY,
      ),
    ),
    profileSource: s.profileSource === "start" ? "start" : "quietest",
    sampleSeconds: clamp(
      finiteOr(s.sampleSeconds, DEFAULT_NOISE_REDUCTION.sampleSeconds),
      MIN_SAMPLE_SECONDS,
      MAX_SAMPLE_SECONDS,
    ),
  };
}

export function noisePresetId(s: NoiseReductionSettings): NoisePresetId | "custom" {
  const clean = sanitizeNoiseReduction(s);
  return (
    NOISE_PRESETS.find(
      (p) => p.settings.amountDb === clean.amountDb && p.settings.sensitivity === clean.sensitivity,
    )?.id ?? "custom"
  );
}

export const isNoiseIdentity = (s: NoiseReductionSettings) =>
  sanitizeNoiseReduction(s).amountDb <= 0;

export function noiseLabel(s: NoiseReductionSettings): string {
  const clean = sanitizeNoiseReduction(s);
  if (clean.amountDb <= 0) return "Noise reduced · off";
  const preset = noisePresetId(clean);
  return preset === "custom"
    ? `Noise reduced · ${clean.amountDb} dB`
    : `Noise reduced · ${NOISE_PRESETS.find((p) => p.id === preset)!.label}`;
}

export function noiseSummary(s: NoiseReductionSettings): string {
  const clean = sanitizeNoiseReduction(s);
  const profile =
    clean.profileSource === "start"
      ? `profile from first ${clean.sampleSeconds}s`
      : "profile from quietest frames";
  return `${noiseLabel(clean)}, sensitivity ${clean.sensitivity}, ${profile}.`;
}

export function noiseFileName(sourceName: string, s: NoiseReductionSettings, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  const preset = noisePresetId(s);
  const tag = preset === "custom" ? `${sanitizeNoiseReduction(s).amountDb}db` : preset;
  return `${base}-noise-reduced-${tag}.${ext}`;
}

/* ---------------- FFT (iterative radix-2, in place) ---------------- */

/**
 * In-place complex FFT. Lengths must be a power of two. The inverse
 * transform includes the 1/N scaling, so fft then inverse-fft is an
 * exact roundtrip (up to float error).
 */
export function fft(re: Float32Array, im: Float32Array, inverse = false): void {
  const n = re.length;
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error("FFT length must be a power of two");
  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < half; k++) {
        const aRe = re[i + k]!;
        const aIm = im[i + k]!;
        const bRe = re[i + k + half]! * curRe - im[i + k + half]! * curIm;
        const bIm = re[i + k + half]! * curIm + im[i + k + half]! * curRe;
        re[i + k] = aRe + bRe;
        im[i + k] = aIm + bIm;
        re[i + k + half] = aRe - bRe;
        im[i + k + half] = aIm - bIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i]! /= n;
      im[i]! /= n;
    }
  }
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

/** Frame start positions covering the clip (padded by one hop each side). */
function frameStarts(length: number): number[] {
  const starts: number[] = [];
  for (let s = -HOP; s < length; s += HOP) starts.push(s);
  return starts.length ? starts : [0];
}

function frameMagnitudes(
  mono: Float32Array,
  start: number,
  re: Float32Array,
  im: Float32Array,
): Float32Array {
  re.fill(0);
  im.fill(0);
  for (let i = 0; i < FFT_SIZE; i++) {
    const idx = start + i;
    if (idx >= 0 && idx < mono.length) re[i] = mono[idx]! * HANN[i]!;
  }
  fft(re, im);
  const mags = new Float32Array(BINS);
  for (let b = 0; b < BINS; b++) mags[b] = Math.hypot(re[b]!, im[b]!);
  return mags;
}

export type NoiseProfile = {
  /** Mean magnitude per bin over the profile frames. */
  mags: Float32Array;
  framesUsed: number;
  /** RMS level (dBFS) of the profile frames — the measured noise. */
  profileDb: number;
};

/**
 * Measure the noise profile: mean bin magnitudes over either the
 * quietest fifth of frames (capped sample) or the opening sample.
 * Quietest-frame selection assumes the clip has pauses; if speech
 * runs wall-to-wall the profile will contain voice and reduction
 * will eat into it — the residual preview makes that audible.
 */
export function measureNoiseProfile(
  channels: Float32Array[],
  sampleRate: number,
  settings: NoiseReductionSettings,
): NoiseProfile {
  const clean = sanitizeNoiseReduction(settings);
  const mono = mixDown(channels);
  const starts = frameStarts(mono.length);
  let chosen: number[];
  if (clean.profileSource === "start") {
    const limit = Math.round(clean.sampleSeconds * sampleRate);
    chosen = starts.filter((s) => s >= 0 && s < limit);
    if (!chosen.length) chosen = starts.slice(0, 1);
  } else {
    const energies = starts.map((s) => {
      let sum = 0;
      let count = 0;
      for (let i = Math.max(0, s); i < Math.min(mono.length, s + FFT_SIZE); i += 4) {
        sum += mono[i]! * mono[i]!;
        count++;
      }
      return { s, rms: count ? Math.sqrt(sum / count) : 0 };
    });
    energies.sort((a, b) => a.rms - b.rms);
    const take = Math.max(1, Math.min(200, Math.floor(energies.length * 0.2)));
    chosen = energies.slice(0, take).map((e) => e.s);
  }
  const mags = new Float32Array(BINS);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  let energySum = 0;
  let energyCount = 0;
  for (const s of chosen) {
    const m = frameMagnitudes(mono, s, re, im);
    for (let b = 0; b < BINS; b++) mags[b]! += m[b]! / chosen.length;
    for (let i = Math.max(0, s); i < Math.min(mono.length, s + FFT_SIZE); i++) {
      energySum += mono[i]! * mono[i]!;
      energyCount++;
    }
  }
  return {
    mags,
    framesUsed: chosen.length,
    profileDb: toDb(energyCount ? Math.sqrt(energySum / energyCount) : 0),
  };
}

/** Over-subtraction factor from sensitivity: 0.6 (cautious) → 2.2 (eager). */
const alphaFor = (sensitivity: number) => 0.6 + (sensitivity / 100) * 1.6;

/**
 * Per-bin gains for one frame's magnitudes. Power-domain subtraction
 * with a floor; frequency smoothing (3-bin) is applied by the caller
 * together with time smoothing.
 */
function rawGains(mags: Float32Array, profile: Float32Array, alpha: number, floor: number) {
  const gains = new Float32Array(BINS);
  for (let b = 0; b < BINS; b++) {
    const mag = mags[b]!;
    if (mag <= 1e-12) {
      gains[b] = floor;
      continue;
    }
    const ratio = (alpha * profile[b]!) / mag;
    gains[b] = clamp(1 - ratio * ratio, floor, 1);
  }
  return gains;
}

export type NoiseReductionResult = {
  channels: Float32Array[];
  /** What was removed (original − cleaned, before the limiter). */
  residual: Float32Array[];
  /** Fraction of frames where mean gain dropped below 0.9. */
  treatedFraction: number;
  profile: NoiseProfile;
};

/**
 * Render the cleaned audio plus the residual. Gains are computed once
 * from the mono mix and applied to every channel (stereo-linked, so
 * the image never wobbles), smoothed across frequency (3-bin) and
 * time (one-pole per bin) against musical noise. Amount 0 returns
 * exact copies. Non-identity renders pass the -1 dB limiter.
 */
export function renderNoiseReduction(
  channels: Float32Array[],
  sampleRate: number,
  settings: NoiseReductionSettings,
): NoiseReductionResult {
  const clean = sanitizeNoiseReduction(settings);
  const n = channels[0]?.length ?? 0;
  const profile = measureNoiseProfile(channels, sampleRate, clean);
  if (clean.amountDb <= 0 || n === 0 || !channels.length) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      residual: channels.map(() => new Float32Array(n)),
      treatedFraction: 0,
      profile,
    };
  }
  const mono = mixDown(channels);
  const alpha = alphaFor(clean.sensitivity);
  const floor = lin(-clean.amountDb);
  const starts = frameStarts(n);
  const out = channels.map(() => new Float32Array(n));
  const envelope = new Float32Array(n);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  let prevGains: Float32Array | null = null;
  let treated = 0;

  for (const start of starts) {
    const mags = frameMagnitudes(mono, start, re, im);
    let gains = rawGains(mags, profile.mags, alpha, floor);
    // Frequency smoothing (3-bin moving average).
    const smoothed = new Float32Array(BINS);
    for (let b = 0; b < BINS; b++) {
      const lo = gains[Math.max(0, b - 1)]!;
      const hi = gains[Math.min(BINS - 1, b + 1)]!;
      smoothed[b] = (lo + 2 * gains[b]! + hi) / 4;
    }
    gains = smoothed;
    // Time smoothing: fall fast when noise dominates, recover slower
    // so gains don't chatter between frames.
    if (prevGains) {
      for (let b = 0; b < BINS; b++) {
        const target = gains[b]!;
        const prev = prevGains[b]!;
        gains[b] = target < prev ? prev + (target - prev) * 0.7 : prev + (target - prev) * 0.35;
      }
    }
    prevGains = gains;
    let gainSum = 0;
    for (let b = 0; b < BINS; b++) gainSum += gains[b]!;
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
        re[b]! *= gains[b]!;
        im[b]! *= gains[b]!;
        if (b > 0 && b < FFT_SIZE / 2) {
          re[FFT_SIZE - b]! *= gains[b]!;
          im[FFT_SIZE - b]! *= gains[b]!;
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
      // Synthesis has no second window, so the envelope is the sum of
      // the analysis windows themselves (constant 2 at hop N/4).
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
    profile,
  };
}

export type NoiseAnalysis = {
  /** Noise floor before (10th-percentile 50 ms frame RMS, dBFS). */
  floorBeforeDb: number;
  /**
   * Estimated floor after: profile level minus the mean gain the
   * settings apply to profile-like frames. An estimate — the render
   * is the truth, and the panel labels it so.
   */
  floorAfterDb: number;
  /** Estimated fraction of frames the gate engages on. */
  treatedFraction: number;
  profile: NoiseProfile;
};

/**
 * Cheap readout without a full render: floor from frame levels, the
 * after-estimate from gains measured on the profile itself, and the
 * treated share from how many frames sit near the profile level.
 */
export function analyzeNoiseReduction(
  channels: Float32Array[],
  sampleRate: number,
  settings: NoiseReductionSettings,
): NoiseAnalysis {
  const clean = sanitizeNoiseReduction(settings);
  const mono = mixDown(channels);
  const profile = measureNoiseProfile(channels, sampleRate, clean);
  const frame = Math.max(1, Math.round(sampleRate * 0.05));
  const levels: number[] = [];
  for (let s = 0; s < mono.length; s += frame) {
    const end = Math.min(mono.length, s + frame);
    let sum = 0;
    for (let i = s; i < end; i++) sum += mono[i]! * mono[i]!;
    const rms = Math.sqrt(sum / Math.max(1, end - s));
    if (rms > 0) levels.push(toDb(rms));
  }
  levels.sort((a, b) => a - b);
  const floorBeforeDb = levels.length
    ? levels[Math.min(levels.length - 1, Math.floor(levels.length * 0.1))]!
    : -Infinity;
  if (clean.amountDb <= 0 || !levels.length) {
    return { floorBeforeDb, floorAfterDb: floorBeforeDb, treatedFraction: 0, profile };
  }
  // Mean gain applied to a frame that IS the profile (noise only).
  const gains = rawGains(
    profile.mags,
    profile.mags,
    alphaFor(clean.sensitivity),
    lin(-clean.amountDb),
  );
  let weighted = 0;
  let weight = 0;
  for (let b = 0; b < BINS; b++) {
    weighted += gains[b]! * profile.mags[b]!;
    weight += profile.mags[b]!;
  }
  const meanGain = weight > 0 ? weighted / weight : 1;
  const reductionDb = Math.min(clean.amountDb, -toDb(Math.max(meanGain, 1e-6)));
  // Frames within (sensitivity-scaled) reach of the profile level get
  // treated; louder frames mostly pass.
  const reachDb = 6 + (clean.sensitivity / 100) * 14;
  const treated = levels.filter((l) => l < profile.profileDb + reachDb).length;
  return {
    floorBeforeDb,
    floorAfterDb: floorBeforeDb - reductionDb,
    treatedFraction: levels.length ? treated / levels.length : 0,
    profile,
  };
}
