import { resampleChannel } from "./audio-joiner";
import { normalizeToLufs } from "./enhance";

/**
 * Audio converter (Studio Sound panel under BPM & key detection).
 * Pure conversion maths + DSP, free and browser-local: decode happens
 * in the component (anything the browser can decode, video included —
 * only its audio track is kept), encoding reuses the existing WAV/MP3
 * encoders. Honest limits: MP3 is lossy, upsampling adds no quality
 * that wasn't there, downsampling uses a simple smoothing filter (not
 * a mastering-grade anti-alias filter), and AAC/FLAC/OGG are NOT
 * offered because no verified encoder for them exists in the app.
 */

export type ConverterFormat = "wav" | "mp3";
export type ConverterChannels = "mono" | "stereo";

export type ConverterSettings = {
  format: ConverterFormat;
  /** WAV only. */
  bitDepth: 16 | 24;
  /** MP3 only, kbps. */
  bitrateKbps: number;
  sampleRate: number;
  channels: ConverterChannels;
  /** Loudness-normalize to -14 LUFS (true BS.1770, -1 dB ceiling). */
  normalize: boolean;
};

export const CONVERTER_SAMPLE_RATES = [8000, 16000, 22050, 44100, 48000] as const;
export const CONVERTER_BITRATES = [64, 96, 128, 192, 256, 320] as const;
export const CONVERTER_NORMALIZE_LUFS = -14;
export const MAX_CONVERTER_FILES = 20;

export const DEFAULT_CONVERTER_SETTINGS: ConverterSettings = {
  format: "mp3",
  bitDepth: 16,
  bitrateKbps: 192,
  sampleRate: 44100,
  channels: "stereo",
  normalize: false,
};

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

export function sanitizeConverterSettings(
  input: Partial<ConverterSettings> | null | undefined,
): ConverterSettings {
  const d = DEFAULT_CONVERTER_SETTINGS;
  if (!input || typeof input !== "object") return { ...d };
  const nearest = (options: readonly number[], value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value)
      ? options.reduce((best, o) => (Math.abs(o - value) < Math.abs(best - value) ? o : best))
      : fallback;
  return {
    format: input.format === "wav" ? "wav" : "mp3",
    bitDepth: input.bitDepth === 24 ? 24 : 16,
    bitrateKbps: nearest(CONVERTER_BITRATES, input.bitrateKbps, d.bitrateKbps),
    sampleRate: nearest(CONVERTER_SAMPLE_RATES, input.sampleRate, d.sampleRate),
    channels: input.channels === "mono" ? "mono" : "stereo",
    normalize: input.normalize === true,
  };
}

export const converterChannelCount = (s: ConverterSettings) => (s.channels === "mono" ? 1 : 2);

/**
 * Estimated output size in bytes. WAV is exact (44-byte header +
 * PCM frames); MP3 is bitrate × duration (close — encoder padding
 * adds a frame or two).
 */
export function estimateConverterBytes(seconds: number, settings: ConverterSettings): number {
  const s = sanitizeConverterSettings(settings);
  const secs = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  if (s.format === "wav") {
    const frames = Math.round(secs * s.sampleRate);
    return 44 + frames * converterChannelCount(s) * (s.bitDepth / 8);
  }
  return Math.round((s.bitrateKbps * 1000 * secs) / 8);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Quantize a float sample to a signed integer at the given bit depth. */
export function quantizeSample(value: number, bitDepth: 16 | 24): number {
  const v = clamp(value, -1, 1);
  const max = bitDepth === 24 ? 0x7fffff : 0x7fff;
  const min = bitDepth === 24 ? -0x800000 : -0x8000;
  return Math.round(v < 0 ? v * -min : v * max);
}

/** Mix any channel count down/up to the requested layout. */
export function convertChannelLayout(
  channels: Float32Array[],
  layout: ConverterChannels,
): Float32Array[] {
  const usable = channels.filter((c) => c && c.length);
  if (!usable.length) return [new Float32Array(0)];
  if (layout === "mono") {
    if (usable.length === 1) return [Float32Array.from(usable[0]!)];
    const n = Math.max(...usable.map((c) => c.length));
    const out = new Float32Array(n);
    for (const ch of usable) for (let i = 0; i < ch.length; i++) out[i]! += ch[i]! / usable.length;
    return [out];
  }
  if (usable.length >= 2) return [Float32Array.from(usable[0]!), Float32Array.from(usable[1]!)];
  return [Float32Array.from(usable[0]!), Float32Array.from(usable[0]!)];
}

/**
 * Resample one channel. Downsampling first smooths with a short
 * moving average (cheap anti-alias help, honestly not mastering
 * grade); upsampling is plain linear interpolation and adds no
 * detail that wasn't in the original.
 */
export function convertResample(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (!input.length || fromRate === toRate) return Float32Array.from(input);
  let source = input;
  if (toRate < fromRate) {
    const width = Math.max(2, Math.round(fromRate / toRate));
    const smoothed = new Float32Array(input.length);
    let sum = 0;
    for (let i = 0; i < input.length; i++) {
      sum += input[i]!;
      if (i >= width) sum -= input[i - width]!;
      smoothed[i] = sum / Math.min(i + 1, width);
    }
    source = smoothed;
  }
  return resampleChannel(source, fromRate, toRate);
}

export type ConvertedAudio = {
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
  /** Gain applied by loudness normalize, dB (0 when off/silence). */
  appliedGainDb: number;
};

/** Full conversion: channel layout → resample → optional normalize. */
export function convertAudio(
  channels: Float32Array[],
  inputRate: number,
  settings: ConverterSettings,
): ConvertedAudio {
  const s = sanitizeConverterSettings(settings);
  const laid = convertChannelLayout(channels, s.channels);
  let out = laid.map((ch) => convertResample(ch, inputRate, s.sampleRate));
  let appliedGainDb = 0;
  if (s.normalize && out[0]?.length) {
    const normalized = normalizeToLufs(out, s.sampleRate, CONVERTER_NORMALIZE_LUFS, true);
    if (normalized) {
      out = normalized.channels;
      appliedGainDb = normalized.appliedGainDb;
    }
  }
  return {
    channels: out,
    sampleRate: s.sampleRate,
    seconds: (out[0]?.length ?? 0) / s.sampleRate,
    appliedGainDb,
  };
}

export function converterSpecLabel(settings: ConverterSettings): string {
  const s = sanitizeConverterSettings(settings);
  const rate =
    s.sampleRate % 1000 === 0 ? `${s.sampleRate / 1000} kHz` : `${s.sampleRate / 1000} kHz`;
  const layout = s.channels === "mono" ? "mono" : "stereo";
  return s.format === "wav"
    ? `WAV ${s.bitDepth}-bit · ${rate} · ${layout}`
    : `MP3 ${s.bitrateKbps} kbps · ${rate} · ${layout}`;
}

export function converterFileName(sourceName: string, settings: ConverterSettings): string {
  const s = sanitizeConverterSettings(settings);
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[^\w\- ]+/g, "")
      .trim()
      .slice(0, 60) || "recording";
  return `${base} - converted.${s.format}`;
}

export function converterSummary(
  sourceName: string,
  seconds: number,
  settings: ConverterSettings,
  actualBytes?: number,
): string {
  const est = estimateConverterBytes(seconds, settings);
  const size =
    actualBytes !== undefined
      ? `${formatBytes(actualBytes)} (estimated ${formatBytes(est)})`
      : `about ${formatBytes(est)}`;
  return `${sourceName} → ${converterSpecLabel(settings)} · ${seconds.toFixed(1)}s · ${size}`;
}
