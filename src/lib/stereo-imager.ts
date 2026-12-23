import { highBand, lowBand } from "./deesser";
import { applyLimiter } from "./enhance";
import { measureStereo } from "./stereo-tools";

/**
 * Stereo imager / multiband width (Studio Sound page) — pure DSP.
 *
 * The recording is split with the de-esser's Linkwitz-Riley style
 * crossover pairs into sub (<120 Hz), low (120–250 Hz), mid
 * (250 Hz–4 kHz) and high (>4 kHz). Each band gets its own
 * mid/side width (0% = that band mono, 100% = unchanged, 200% =
 * side doubled). Mono-bass forces the sub band to mono so low end
 * survives phone speakers and mono playback. A global centre/side
 * gain then trims the summed image.
 *
 * A mono source has no side signal to widen — width does nothing
 * there and the UI says so. The optional Haas widener delays the
 * right channel a few ms to fake width from mono; it is phasey
 * and comb-filters in mono, which the mono-compatibility meter
 * shows. Identity settings return exact copies; anything else
 * passes Studio Sound's applyLimiter -1 dB ceiling. Free and
 * browser-local; original never overwritten.
 */

export type StereoImagerSettings = {
  /** Width of the 120–250 Hz band, 0–200%. */
  lowWidth: number;
  /** Width of the 250 Hz–4 kHz band, 0–200%. */
  midWidth: number;
  /** Width above 4 kHz, 0–200%. */
  highWidth: number;
  /** Force everything below 120 Hz to mono. */
  monoBass: boolean;
  /** Global centre (mid) gain, dB. */
  centreGainDb: number;
  /** Global side gain, dB. */
  sideGainDb: number;
  /** Haas delay widener for mono sources. */
  haas: boolean;
  /** Haas delay, ms. */
  haasMs: number;
};

export const MONO_BASS_HZ = 120;
export const IMAGER_LOW_HZ = 250;
export const IMAGER_HIGH_HZ = 4000;

export type StereoImagerPreset = {
  id: string;
  label: string;
  blurb: string;
  settings: StereoImagerSettings;
};

export const STEREO_IMAGER_PRESETS: StereoImagerPreset[] = [
  {
    id: "podcast-safe",
    label: "Podcast safe",
    blurb:
      "Bass locked to mono below 120 Hz, lows narrowed, a touch of extra width in the mids and highs — stereo interest that still folds down cleanly on a phone speaker.",
    settings: {
      lowWidth: 50,
      midWidth: 110,
      highWidth: 120,
      monoBass: true,
      centreGainDb: 0,
      sideGainDb: 0,
      haas: false,
      haasMs: 12,
    },
  },
  {
    id: "wide-music",
    label: "Wide music",
    blurb:
      "Mids and highs pushed wide with a side lift, bass still mono so the low end stays solid. Watch the mono-compatibility meter — very wide images lose content in mono.",
    settings: {
      lowWidth: 80,
      midWidth: 140,
      highWidth: 160,
      monoBass: true,
      centreGainDb: 0,
      sideGainDb: 2,
      haas: false,
      haasMs: 12,
    },
  },
  {
    id: "narrow-centre",
    label: "Narrow / centre",
    blurb:
      "Pulls everything toward the middle with a small centre lift — steadies a washy or over-wide recording and makes voices sit in front.",
    settings: {
      lowWidth: 50,
      midWidth: 60,
      highWidth: 60,
      monoBass: true,
      centreGainDb: 2,
      sideGainDb: 0,
      haas: false,
      haasMs: 12,
    },
  },
  {
    id: "mono-check",
    label: "Mono check",
    blurb:
      "Everything folded to mono. Render B and listen: anything that vanishes or goes hollow here will do the same on a phone speaker or mono radio.",
    settings: {
      lowWidth: 0,
      midWidth: 0,
      highWidth: 0,
      monoBass: true,
      centreGainDb: 0,
      sideGainDb: 0,
      haas: false,
      haasMs: 12,
    },
  },
];

export const DEFAULT_STEREO_IMAGER: StereoImagerSettings = {
  ...STEREO_IMAGER_PRESETS[0]!.settings,
};

const clamp = (v: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

export function sanitizeStereoImager(
  settings: Partial<StereoImagerSettings>,
): StereoImagerSettings {
  const width = (v: number | undefined) => Math.round(clamp(v ?? 100, 0, 200, 100));
  const gain = (v: number | undefined) => Math.round(clamp(v ?? 0, -12, 12, 0) * 2) / 2;
  return {
    lowWidth: width(settings.lowWidth),
    midWidth: width(settings.midWidth),
    highWidth: width(settings.highWidth),
    monoBass: settings.monoBass === true,
    centreGainDb: gain(settings.centreGainDb),
    sideGainDb: gain(settings.sideGainDb),
    haas: settings.haas === true,
    haasMs: Math.round(clamp(settings.haasMs ?? 12, 3, 30, 12)),
  };
}

export function stereoImagerPresetId(settings: StereoImagerSettings): string {
  const s = sanitizeStereoImager(settings);
  const match = STEREO_IMAGER_PRESETS.find((p) => {
    const q = p.settings;
    return (
      q.lowWidth === s.lowWidth &&
      q.midWidth === s.midWidth &&
      q.highWidth === s.highWidth &&
      q.monoBass === s.monoBass &&
      q.centreGainDb === s.centreGainDb &&
      q.sideGainDb === s.sideGainDb &&
      q.haas === s.haas
    );
  });
  return match?.id ?? "custom";
}

export function isStereoImagerIdentity(settings: StereoImagerSettings): boolean {
  const s = sanitizeStereoImager(settings);
  return (
    s.lowWidth === 100 &&
    s.midWidth === 100 &&
    s.highWidth === 100 &&
    !s.monoBass &&
    s.centreGainDb === 0 &&
    s.sideGainDb === 0 &&
    !s.haas
  );
}

const dbToGain = (db: number) => Math.pow(10, db / 20);

/** Split into sub / low / mid / high stereo band pairs. */
function splitBands(
  channels: Float32Array[],
  sampleRate: number,
): { sub: Float32Array[]; low: Float32Array[]; mid: Float32Array[]; high: Float32Array[] } {
  const sub = lowBand(channels, sampleRate, MONO_BASS_HZ);
  const aboveSub = highBand(channels, sampleRate, MONO_BASS_HZ);
  const low = lowBand(aboveSub, sampleRate, IMAGER_LOW_HZ);
  const aboveLow = highBand(aboveSub, sampleRate, IMAGER_LOW_HZ);
  const mid = lowBand(aboveLow, sampleRate, IMAGER_HIGH_HZ);
  const high = highBand(aboveLow, sampleRate, IMAGER_HIGH_HZ);
  return { sub, low, mid, high };
}

/**
 * Render the imaged stereo pair. Mono input is duplicated first
 * (width then does nothing unless Haas is on). Identity returns
 * exact copies with no crossover or limiter.
 */
export function renderStereoImager(
  channels: Float32Array[],
  sampleRate: number,
  settings: StereoImagerSettings,
): Float32Array[] {
  const s = sanitizeStereoImager(settings);
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const n = Math.min(left.length, right.length);
  if (isStereoImagerIdentity(s) || n === 0 || !sampleRate) {
    return [Float32Array.from(left.subarray(0, n)), Float32Array.from(right.subarray(0, n))];
  }
  const bands = splitBands([left.subarray(0, n), right.subarray(0, n)], sampleRate);
  const widths: [Float32Array[], number][] = [
    [bands.sub, s.monoBass ? 0 : s.lowWidth],
    [bands.low, s.lowWidth],
    [bands.mid, s.midWidth],
    [bands.high, s.highWidth],
  ];
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  for (const [band, widthPercent] of widths) {
    const w = widthPercent / 100;
    const bl = band[0]!;
    const br = band[1] ?? bl;
    for (let i = 0; i < n; i++) {
      const mid = (bl[i]! + br[i]!) / 2;
      const side = ((bl[i]! - br[i]!) / 2) * w;
      outL[i] = outL[i]! + mid + side;
      outR[i] = outR[i]! + mid - side;
    }
  }
  // Global centre/side trim on the summed image.
  if (s.centreGainDb !== 0 || s.sideGainDb !== 0) {
    const cg = dbToGain(s.centreGainDb);
    const sg = dbToGain(s.sideGainDb);
    for (let i = 0; i < n; i++) {
      const mid = ((outL[i]! + outR[i]!) / 2) * cg;
      const side = ((outL[i]! - outR[i]!) / 2) * sg;
      outL[i] = mid + side;
      outR[i] = mid - side;
    }
  }
  // Haas: delay the right channel. The head is silence, the tail
  // is dropped so length is exact.
  let finalR = outR;
  if (s.haas) {
    const delay = Math.min(n, Math.round((s.haasMs / 1000) * sampleRate));
    finalR = new Float32Array(n);
    for (let i = delay; i < n; i++) finalR[i] = outR[i - delay]!;
  }
  return applyLimiter([outL, finalR], sampleRate);
}

export type StereoImagerAnalysis = {
  /** True when the source carries (almost) no side signal. */
  monoSource: boolean;
  correlationBefore: number | null;
  correlationAfter: number | null;
  /**
   * Mono compatibility: RMS of the mono fold-down as a percentage
   * of the stereo RMS. 100% = nothing lost in mono, near 0% =
   * the sides cancel. Null for silence.
   */
  monoRetainedBefore: number | null;
  monoRetainedAfter: number | null;
  /** Side energy share of the render, 0–1. */
  sideShareAfter: number;
  /** Downsampled [left, right] points of the render for a vectorscope. */
  scopePoints: [number, number][];
};

function monoRetained(channels: Float32Array[]): number | null {
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const n = Math.min(left.length, right.length);
  if (!n) return null;
  const stride = n > 262_144 ? Math.ceil(n / 262_144) : 1;
  let mono = 0;
  let stereo = 0;
  let count = 0;
  for (let i = 0; i < n; i += stride) {
    const m = (left[i]! + right[i]!) / 2;
    mono += m * m;
    stereo += (left[i]! * left[i]! + right[i]! * right[i]!) / 2;
    count++;
  }
  if (!count || stereo <= 0) return null;
  return Math.min(100, Math.sqrt(mono / count) / Math.sqrt(stereo / count)) * 100;
}

export function analyzeStereoImager(
  channels: Float32Array[],
  sampleRate: number,
  settings: StereoImagerSettings,
): StereoImagerAnalysis {
  const before = measureStereo(channels);
  const rendered = renderStereoImager(channels, sampleRate, settings);
  const after = measureStereo(rendered);
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const n = Math.min(left.length, right.length);
  // Mono source: side energy is a rounding error next to mid.
  let midE = 0;
  let sideE = 0;
  const stride = n > 262_144 ? Math.ceil(n / 262_144) : 1;
  for (let i = 0; i < n; i += stride) {
    const mid = (left[i]! + right[i]!) / 2;
    const side = (left[i]! - right[i]!) / 2;
    midE += mid * mid;
    sideE += side * side;
  }
  const monoSource = channels.length < 2 || sideE <= midE * 1e-6;
  // Side share + vectorscope points from the render.
  const rl = rendered[0] ?? new Float32Array(0);
  const rr = rendered[1] ?? rl;
  const rn = Math.min(rl.length, rr.length);
  let rMid = 0;
  let rSide = 0;
  const scopePoints: [number, number][] = [];
  const scopeStride = Math.max(1, Math.floor(rn / 3000));
  for (let i = 0; i < rn; i++) {
    if (i % stride === 0) {
      const mid = (rl[i]! + rr[i]!) / 2;
      const side = (rl[i]! - rr[i]!) / 2;
      rMid += mid * mid;
      rSide += side * side;
    }
    if (i % scopeStride === 0 && scopePoints.length < 3000) {
      scopePoints.push([rl[i]!, rr[i]!]);
    }
  }
  return {
    monoSource,
    correlationBefore: before.correlation,
    correlationAfter: after.correlation,
    monoRetainedBefore: monoRetained(channels),
    monoRetainedAfter: monoRetained(rendered),
    sideShareAfter: rMid + rSide > 0 ? rSide / (rMid + rSide) : 0,
    scopePoints,
  };
}

/** Plain-language mono-compatibility verdict for a retained %. */
export function monoCompatNote(retained: number | null): string {
  if (retained === null) return "Silent — nothing to fold down.";
  if (retained < 40)
    return "Poor mono compatibility — much of this cancels on a phone speaker or mono radio. Narrow the widths or raise the centre.";
  if (retained < 70) return "Noticeable mono loss — check the mono fold-down before publishing.";
  if (retained < 90) return "Good mono compatibility — the main content survives fold-down.";
  return "Excellent mono compatibility — almost nothing is lost in mono.";
}

export function stereoImagerLabel(settings: StereoImagerSettings): string {
  const s = sanitizeStereoImager(settings);
  const preset = STEREO_IMAGER_PRESETS.find((p) => p.id === stereoImagerPresetId(s));
  if (preset) return `Imager · ${preset.label}`;
  return `Imager · low ${s.lowWidth}% · mid ${s.midWidth}% · high ${s.highWidth}%${s.monoBass ? " · mono bass" : ""}${s.haas ? " · Haas" : ""}`;
}

export function stereoImagerSummary(
  settings: StereoImagerSettings,
  analysis?: StereoImagerAnalysis,
): string {
  const s = sanitizeStereoImager(settings);
  const parts = [
    `Widths low ${s.lowWidth}%, mid ${s.midWidth}%, high ${s.highWidth}%`,
    s.monoBass ? `mono bass below ${MONO_BASS_HZ} Hz` : "bass keeps its width",
    `centre ${s.centreGainDb > 0 ? "+" : ""}${s.centreGainDb} dB, side ${s.sideGainDb > 0 ? "+" : ""}${s.sideGainDb} dB`,
  ];
  if (s.haas) parts.push(`Haas delay ${s.haasMs} ms on the right channel`);
  if (analysis?.monoRetainedAfter !== null && analysis?.monoRetainedAfter !== undefined) {
    parts.push(`mono fold-down keeps ${Math.round(analysis.monoRetainedAfter)}% of level`);
  }
  return `${parts.join(", ")}.`;
}

export function stereoImagerFileName(
  sourceName: string,
  settings: StereoImagerSettings,
  ext: string,
): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clip";
  const presetId = stereoImagerPresetId(settings);
  return `${base}-imager-${presetId}.${ext}`;
}
