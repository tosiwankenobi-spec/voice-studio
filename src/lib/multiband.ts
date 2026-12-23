import { gainReductionEnvelope, type CompressorSettings } from "@/lib/compressor";
import { highBand, lowBand } from "@/lib/deesser";
import { analyzeAudio, applyLimiter } from "@/lib/enhance";

/**
 * Multiband compressor (Studio Sound page) — three bands split by
 * Linkwitz-Riley style crossovers (the de-esser's cascaded
 * Butterworth pairs: low <250 Hz, mid 250 Hz–4 kHz, high >4 kHz),
 * each with its own threshold/ratio/gain, stereo-linked peak
 * detector per band (compressor.ts envelope), summed back through
 * makeup / auto level-match and Studio Sound's -1 dB limiter.
 * Pure TypeScript, free and browser-local.
 *
 * Honest limits: the crossover pair sums to flat magnitude but the
 * bands are phase-shifted against each other, so heavy per-band
 * gain differences can colour the crossover regions; it is very
 * easy to overdo (pumping lows, dull highs) — the panel shows
 * per-band gain reduction and level-matched loudness so A/B isn't
 * fooled by "louder sounds better". Attack/release are fixed per
 * band (lows slower); the single-band Compressor panel is the
 * finer tool for one full-range envelope.
 */

export const LOW_CROSSOVER_HZ = 250;
export const HIGH_CROSSOVER_HZ = 4000;

export type MultibandBandId = "low" | "mid" | "high";

export type MultibandBand = {
  thresholdDb: number;
  ratio: number;
  gainDb: number;
  bypass: boolean;
  solo: boolean;
};

export type MultibandSettings = {
  bands: [MultibandBand, MultibandBand, MultibandBand];
  makeupDb: number;
  autoLevel: boolean;
};

export const BAND_META: {
  id: MultibandBandId;
  name: string;
  range: string;
  attackMs: number;
  releaseMs: number;
}[] = [
  { id: "low", name: "Low", range: "below 250 Hz", attackMs: 30, releaseMs: 300 },
  { id: "mid", name: "Mid", range: "250 Hz – 4 kHz", attackMs: 10, releaseMs: 180 },
  { id: "high", name: "High", range: "above 4 kHz", attackMs: 3, releaseMs: 100 },
];

export const MIN_BAND_THRESHOLD_DB = -48;
export const MAX_BAND_THRESHOLD_DB = 0;
export const MIN_BAND_RATIO = 1;
export const MAX_BAND_RATIO = 20;
export const MIN_BAND_GAIN_DB = -12;
export const MAX_BAND_GAIN_DB = 12;
export const MIN_MAKEUP_DB = 0;
export const MAX_MAKEUP_DB = 24;

const band = (thresholdDb: number, ratio: number, gainDb: number): MultibandBand => ({
  thresholdDb,
  ratio,
  gainDb,
  bypass: false,
  solo: false,
});

export type MultibandPresetId = "podcast" | "broadcast" | "glue" | "bass";

export const MULTIBAND_PRESETS: {
  id: MultibandPresetId;
  label: string;
  blurb: string;
  settings: MultibandSettings;
}[] = [
  {
    id: "podcast",
    label: "Podcast voice",
    blurb: "Tames boomy lows and harsh highs while the voice body stays put.",
    settings: {
      bands: [band(-20, 3, 0), band(-18, 2.5, 1), band(-22, 2, 0.5)],
      makeupDb: 2,
      autoLevel: true,
    },
  },
  {
    id: "broadcast",
    label: "Broadcast",
    blurb: "Denser, louder, radio-style — every band working. Easy to overdo.",
    settings: {
      bands: [band(-16, 4, 0), band(-14, 3.5, 1), band(-18, 3, 1)],
      makeupDb: 3,
      autoLevel: true,
    },
  },
  {
    id: "glue",
    label: "Gentle glue",
    blurb: "Low ratios everywhere; the whole recording breathes together a little.",
    settings: {
      bands: [band(-24, 1.8, 0), band(-24, 1.6, 0), band(-24, 1.5, 0)],
      makeupDb: 1,
      autoLevel: true,
    },
  },
  {
    id: "bass",
    label: "Bass control",
    blurb: "Clamps rumble and proximity boom, leaves voice and air mostly alone.",
    settings: {
      bands: [band(-18, 6, -1), band(-20, 2, 0), band(-24, 1.5, 0)],
      makeupDb: 1,
      autoLevel: true,
    },
  },
];

export const DEFAULT_MULTIBAND: MultibandSettings = structuredClone(MULTIBAND_PRESETS[0]!.settings);

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const roundTo = (v: number, step: number) => Math.round(v / step) * step;

function sanitizeBand(
  b: Partial<MultibandBand> | null | undefined,
  fallback: MultibandBand,
): MultibandBand {
  const s = b ?? {};
  return {
    thresholdDb: clamp(
      roundTo(finiteOr(s.thresholdDb ?? fallback.thresholdDb, fallback.thresholdDb), 0.5),
      MIN_BAND_THRESHOLD_DB,
      MAX_BAND_THRESHOLD_DB,
    ),
    ratio: clamp(
      roundTo(finiteOr(s.ratio ?? fallback.ratio, fallback.ratio), 0.1),
      MIN_BAND_RATIO,
      MAX_BAND_RATIO,
    ),
    gainDb: clamp(
      roundTo(finiteOr(s.gainDb ?? fallback.gainDb, fallback.gainDb), 0.5),
      MIN_BAND_GAIN_DB,
      MAX_BAND_GAIN_DB,
    ),
    bypass: s.bypass === true,
    solo: s.solo === true,
  };
}

export function sanitizeMultiband(
  settings: Partial<MultibandSettings> | null | undefined,
): MultibandSettings {
  const s = settings ?? {};
  const d = DEFAULT_MULTIBAND;
  const bands = [0, 1, 2].map((i) =>
    sanitizeBand(s.bands?.[i], d.bands[i]!),
  ) as MultibandSettings["bands"];
  return {
    bands,
    makeupDb: clamp(
      roundTo(finiteOr(s.makeupDb ?? d.makeupDb, d.makeupDb), 0.5),
      MIN_MAKEUP_DB,
      MAX_MAKEUP_DB,
    ),
    autoLevel: s.autoLevel === undefined ? d.autoLevel : s.autoLevel === true,
  };
}

export function multibandPresetId(settings: MultibandSettings): MultibandPresetId | "custom" {
  const s = sanitizeMultiband(settings);
  const match = MULTIBAND_PRESETS.find((p) => JSON.stringify(p.settings) === JSON.stringify(s));
  return match?.id ?? "custom";
}

/** True when the render would be an exact copy (no solo active). */
export function isMultibandIdentity(settings: MultibandSettings): boolean {
  const s = sanitizeMultiband(settings);
  if (s.bands.some((b) => b.solo)) return false;
  if (s.makeupDb !== 0) return false;
  return s.bands.every((b) => b.bypass || (b.ratio <= 1 && b.gainDb === 0));
}

/**
 * Split into [low, mid, high] with Linkwitz-Riley style crossovers:
 * low = LP250, rest = HP250, mid = LP4k(rest), high = HP4k(rest).
 * Each pair sums to flat magnitude; phase shifts at the crossovers
 * are the honest cost (stated in UI/Vera).
 */
export function splitBands(
  channels: Float32Array[],
  sampleRate: number,
): [Float32Array[], Float32Array[], Float32Array[]] {
  const low = lowBand(channels, sampleRate, LOW_CROSSOVER_HZ);
  const rest = highBand(channels, sampleRate, LOW_CROSSOVER_HZ);
  const mid = lowBand(rest, sampleRate, HIGH_CROSSOVER_HZ);
  const high = highBand(rest, sampleRate, HIGH_CROSSOVER_HZ);
  return [low, mid, high];
}

function bandCompressorSettings(b: MultibandBand, index: number): CompressorSettings {
  const meta = BAND_META[index]!;
  return {
    thresholdDb: b.thresholdDb,
    ratio: b.bypass ? 1 : b.ratio,
    attackMs: meta.attackMs,
    releaseMs: meta.releaseMs,
    kneeDb: 6,
    makeupDb: 0,
    autoMakeup: false,
  };
}

export type BandGrStats = {
  maxGrDb: number;
  /** Mean reduction over samples reducing by more than 0.1 dB. */
  activeAvgGrDb: number;
  /** Share of the clip reducing by more than 0.1 dB, 0-1. */
  activeFraction: number;
};

function grStats(gr: Float32Array): BandGrStats {
  let max = 0;
  let activeSum = 0;
  let active = 0;
  for (let i = 0; i < gr.length; i++) {
    const v = gr[i]!;
    if (v > max) max = v;
    if (v > 0.1) {
      activeSum += v;
      active++;
    }
  }
  return {
    maxGrDb: max,
    activeAvgGrDb: active ? activeSum / active : 0,
    activeFraction: gr.length ? active / gr.length : 0,
  };
}

/**
 * Per-band gain-reduction stats for the meters, without rendering.
 * Bypassed bands report zero; solo doesn't change the stats.
 */
export function analyzeMultiband(
  channels: Float32Array[],
  sampleRate: number,
  settings: MultibandSettings,
): BandGrStats[] {
  const s = sanitizeMultiband(settings);
  if (!channels[0]?.length || !(sampleRate > 0)) {
    return BAND_META.map(() => ({ maxGrDb: 0, activeAvgGrDb: 0, activeFraction: 0 }));
  }
  const split = splitBands(channels, sampleRate);
  return split.map((bandChannels, i) =>
    s.bands[i]!.bypass
      ? { maxGrDb: 0, activeAvgGrDb: 0, activeFraction: 0 }
      : grStats(
          gainReductionEnvelope(bandChannels, sampleRate, bandCompressorSettings(s.bands[i]!, i)),
        ),
  );
}

export type MultibandResult = {
  channels: Float32Array[];
  bands: BandGrStats[];
  lufsBefore: number;
  lufsAfter: number;
  /** Gain applied by auto level-match (0 when off). */
  matchGainDb: number;
  identity: boolean;
};

/**
 * Render: split, compress + gain each audible band (solo wins over
 * the full mix; bypass passes the band uncompressed), sum, makeup,
 * optional auto level-match to the input LUFS, -1 dB limiter.
 * Neutral settings are an exact identity copy — the crossover is
 * never run just to phase-shift a copy.
 */
export function renderMultiband(
  channels: Float32Array[],
  sampleRate: number,
  settings: MultibandSettings,
): MultibandResult {
  const s = sanitizeMultiband(settings);
  const n = channels[0]?.length ?? 0;
  const lufsBefore = analyzeAudio(channels, sampleRate).loudnessLufs;
  if (isMultibandIdentity(s) || !n || !(sampleRate > 0)) {
    return {
      channels: channels.map((ch) => new Float32Array(ch)),
      bands: BAND_META.map(() => ({ maxGrDb: 0, activeAvgGrDb: 0, activeFraction: 0 })),
      lufsBefore,
      lufsAfter: lufsBefore,
      matchGainDb: 0,
      identity: true,
    };
  }

  const split = splitBands(channels, sampleRate);
  const anySolo = s.bands.some((b) => b.solo);
  const stats: BandGrStats[] = [];
  const out = channels.map(() => new Float32Array(n));

  split.forEach((bandChannels, i) => {
    const b = s.bands[i]!;
    const gr = b.bypass
      ? new Float32Array(n)
      : gainReductionEnvelope(bandChannels, sampleRate, bandCompressorSettings(b, i));
    stats.push(grStats(gr));
    if (anySolo && !b.solo) return;
    const gainLin = Math.pow(10, b.gainDb / 20);
    bandChannels.forEach((ch, c) => {
      const o = out[c]!;
      for (let j = 0; j < n; j++) {
        o[j]! += (ch[j] ?? 0) * Math.pow(10, -gr[j]! / 20) * gainLin;
      }
    });
  });

  const makeupLin = Math.pow(10, s.makeupDb / 20);
  let mixed = out.map((ch) => {
    const o = new Float32Array(n);
    for (let j = 0; j < n; j++) o[j] = ch[j]! * makeupLin;
    return o;
  });

  let matchGainDb = 0;
  if (s.autoLevel && !anySolo) {
    const lufsNow = analyzeAudio(mixed, sampleRate).loudnessLufs;
    if (Number.isFinite(lufsBefore) && Number.isFinite(lufsNow)) {
      matchGainDb = clamp(lufsBefore - lufsNow, -12, 12);
      const lin = Math.pow(10, matchGainDb / 20);
      mixed = mixed.map((ch) => {
        const o = new Float32Array(n);
        for (let j = 0; j < n; j++) o[j] = ch[j]! * lin;
        return o;
      });
    }
  }

  const limited = applyLimiter(mixed, sampleRate);
  return {
    channels: limited,
    bands: stats,
    lufsBefore,
    lufsAfter: analyzeAudio(limited, sampleRate).loudnessLufs,
    matchGainDb,
    identity: false,
  };
}

export function multibandLabel(settings: MultibandSettings): string {
  const s = sanitizeMultiband(settings);
  if (isMultibandIdentity(s)) return "Multiband · unchanged";
  const soloed = BAND_META.filter((_, i) => s.bands[i]!.solo).map((m) => m.name);
  if (soloed.length) return `Multiband · ${soloed.join(" + ")} solo`;
  const id = multibandPresetId(s);
  if (id !== "custom") {
    return `Multiband · ${MULTIBAND_PRESETS.find((p) => p.id === id)!.label}`;
  }
  return "Multiband · custom";
}

export function multibandSummary(settings: MultibandSettings, result?: MultibandResult): string {
  const s = sanitizeMultiband(settings);
  const parts = BAND_META.map((meta, i) => {
    const b = s.bands[i]!;
    const gr = result?.bands[i];
    const grText = gr ? `, max GR ${gr.maxGrDb.toFixed(1)} dB` : "";
    return `${meta.name} (${meta.range}): ${
      b.bypass ? "bypassed" : `threshold ${b.thresholdDb} dB, ratio ${b.ratio}:1`
    }, gain ${b.gainDb > 0 ? "+" : ""}${b.gainDb} dB${b.solo ? ", solo" : ""}${grText}`;
  });
  return `Multiband compressor: ${parts.join("; ")}. Makeup +${s.makeupDb} dB${
    s.autoLevel ? ", auto level-matched to input LUFS" : ""
  }, -1 dB ceiling. Crossover phase shifts mean heavy band gains can colour the joins — judge A/B at matched loudness.`;
}

export function multibandFileName(
  sourceName: string,
  settings: MultibandSettings,
  ext: string,
): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clip";
  const id = multibandPresetId(settings);
  const tag = id === "custom" ? "multiband-custom" : `multiband-${id}`;
  return `${base}-${tag}.${ext}`;
}
