import { NOTE_NAMES } from "./bpm-key";
import { fft } from "./noise-reduction";

/**
 * Vocal pitch tracker (Studio Sound panel under the DC offset &
 * balance fixer). Pure, browser-local analysis — nothing is
 * changed, saved or sent.
 *
 * Method: the mono mix is decimated to ~12 kHz, then each 85 ms
 * frame (43 ms hop) gets an FFT autocorrelation, normalised per
 * lag (NSDF-style) so confidence is comparable across lags. The
 * chosen period is the shortest lag whose peak reaches 90% of
 * the strongest peak — the classic guard against picking an
 * octave too low — refined by parabolic interpolation. Frames
 * under an RMS gate or under the confidence threshold are
 * unvoiced. Optional median smoothing over voiced runs tames
 * single-frame octave blips.
 *
 * Honest limits: monophonic only. Polyphonic music, backing
 * tracks, harmony and strong reverb confuse autocorrelation;
 * octave errors are still possible on breathy or very harmonic
 * voices and the UI says so. It is a contour sketch of a single
 * voice, not a studio tuner.
 */

export const PITCH_MIN_HZ = 50;
export const PITCH_MAX_HZ = 1200;
/** Analysis window cap so a long clip stays fast in-tab. */
export const MAX_PITCH_SECONDS = 120;

export type PitchRangePreset = "voice" | "bass" | "soprano" | "wide";

export const PITCH_RANGES: Record<PitchRangePreset, { label: string; minHz: number; maxHz: number }> = {
  voice: { label: "Voice (60–1000 Hz)", minHz: 60, maxHz: 1000 },
  bass: { label: "Bass / low voice (50–400 Hz)", minHz: 50, maxHz: 400 },
  soprano: { label: "Soprano / high voice (150–1200 Hz)", minHz: 150, maxHz: 1200 },
  wide: { label: "Wide (50–1200 Hz)", minHz: 50, maxHz: 1200 },
};

export type PitchFrame = {
  /** Frame centre, seconds from clip start. */
  time: number;
  /** Detected fundamental, or null when unvoiced/unreliable. */
  hz: number | null;
  /** 0..1 normalised autocorrelation peak strength. */
  confidence: number;
  /** Frame RMS in dBFS. */
  rmsDb: number;
};

export type NoteName = {
  /** e.g. "A4". */
  name: string;
  midi: number;
  /** Deviation from the named note, -50..+50 cents. */
  cents: number;
};

export type PitchResult = {
  frames: PitchFrame[];
  analysedSeconds: number;
  truncated: boolean;
  voicedFrames: number;
  /** 0..100. */
  voicedPercent: number;
  median: (NoteName & { hz: number }) | null;
  /** 5th / 95th percentile of voiced frames — robust range ends. */
  lowest: (NoteName & { hz: number }) | null;
  highest: (NoteName & { hz: number }) | null;
  /** Most-common notes by voiced frame count, top 5. */
  topNotes: { name: string; percent: number }[];
};

export function hzToMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

export function noteForHz(hz: number): NoteName {
  const midiFloat = hzToMidi(hz);
  const midi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midi) * 100);
  const name = `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
  return { name, midi, cents };
}

const FRAME = 1024; // at ~12 kHz ≈ 85 ms
const HOP = 512; // ≈ 43 ms
const TARGET_RATE = 12000;
const CONFIDENCE_MIN = 0.6;

/** Average-decimate the mono mix toward ~12 kHz. */
function decimate(channels: Float32Array[], sampleRate: number): { data: Float32Array; rate: number } {
  const len = Math.min(...channels.map((c) => c.length));
  const factor = Math.max(1, Math.round(sampleRate / TARGET_RATE));
  const outLen = Math.floor(len / factor);
  const out = new Float32Array(outLen);
  const nCh = channels.length;
  for (let i = 0; i < outLen; i++) {
    let sum = 0;
    for (let k = 0; k < factor; k++) {
      for (let c = 0; c < nCh; c++) sum += channels[c]![i * factor + k]!;
    }
    out[i] = sum / (factor * nCh);
  }
  return { data: out, rate: sampleRate / factor };
}

function framePitch(
  data: Float32Array,
  start: number,
  rate: number,
  minHz: number,
  maxHz: number,
): { hz: number | null; confidence: number; rms: number } {
  const frame = new Float32Array(FRAME);
  let mean = 0;
  for (let i = 0; i < FRAME; i++) mean += data[start + i] ?? 0;
  mean /= FRAME;
  let energy = 0;
  for (let i = 0; i < FRAME; i++) {
    const v = (data[start + i] ?? 0) - mean;
    frame[i] = v;
    energy += v * v;
  }
  const rms = Math.sqrt(energy / FRAME);
  if (rms < 0.0015) return { hz: null, confidence: 0, rms };

  // FFT autocorrelation.
  const size = FRAME * 2;
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  re.set(frame);
  fft(re, im);
  for (let i = 0; i < size; i++) {
    re[i] = re[i]! * re[i]! + im[i]! * im[i]!;
    im[i] = 0;
  }
  fft(re, im, true);
  // re[lag] is now the (unnormalised) autocorrelation sum.

  // Prefix sums of squares for NSDF-style normalisation.
  const prefix = new Float64Array(FRAME + 1);
  for (let i = 0; i < FRAME; i++) prefix[i + 1] = prefix[i]! + frame[i]! * frame[i]!;

  const minLag = Math.max(2, Math.floor(rate / maxHz));
  const maxLag = Math.min(FRAME - 2, Math.ceil(rate / minHz));
  const norm = new Float32Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    const head = prefix[FRAME - lag]!;
    const tail = prefix[FRAME]! - prefix[lag]!;
    const denom = Math.sqrt(head * tail);
    norm[lag] = denom > 0 ? re[lag]! / denom : 0;
  }

  // Local peaks; strongest wins, but a shorter lag reaching 90%
  // of it is preferred (octave-down guard).
  let bestLag = -1;
  let bestVal = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (norm[lag]! > bestVal && norm[lag]! >= norm[lag - 1]! && norm[lag]! >= norm[lag + 1]!) {
      bestVal = norm[lag]!;
      bestLag = lag;
    }
  }
  if (bestLag < 0 || bestVal < CONFIDENCE_MIN) {
    return { hz: null, confidence: Math.max(0, bestVal), rms };
  }
  let chosen = bestLag;
  for (let lag = minLag; lag < bestLag; lag++) {
    if (
      norm[lag]! >= 0.9 * bestVal &&
      norm[lag]! >= norm[lag - 1]! &&
      norm[lag]! >= norm[lag + 1]!
    ) {
      chosen = lag;
      break;
    }
  }
  // Parabolic interpolation around the chosen peak.
  const a = norm[chosen - 1] ?? norm[chosen]!;
  const b = norm[chosen]!;
  const c = norm[chosen + 1] ?? norm[chosen]!;
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? 0.5 * ((a - c) / denom) : 0;
  const lag = chosen + Math.max(-1, Math.min(1, shift));
  return { hz: rate / lag, confidence: Math.min(1, b), rms };
}

/** Median-of-5 smoothing over voiced runs (midi domain). */
function smoothFrames(frames: PitchFrame[]): PitchFrame[] {
  return frames.map((f, i) => {
    if (f.hz === null) return f;
    const midis: number[] = [];
    for (let k = -2; k <= 2; k++) {
      const n = frames[i + k];
      if (n?.hz) midis.push(hzToMidi(n.hz));
    }
    if (midis.length < 3) return f;
    midis.sort((x, y) => x - y);
    const median = midis[Math.floor(midis.length / 2)]!;
    return { ...f, hz: 440 * Math.pow(2, (median - 69) / 12) };
  });
}

export function analysePitch(
  channels: Float32Array[],
  sampleRate: number,
  opts: { minHz?: number; maxHz?: number; smoothing?: boolean } = {},
): PitchResult {
  const minHz = Math.max(PITCH_MIN_HZ, Math.min(opts.minHz ?? 60, PITCH_MAX_HZ));
  const maxHz = Math.max(minHz + 10, Math.min(opts.maxHz ?? 1000, PITCH_MAX_HZ));
  const empty: PitchResult = {
    frames: [],
    analysedSeconds: 0,
    truncated: false,
    voicedFrames: 0,
    voicedPercent: 0,
    median: null,
    lowest: null,
    highest: null,
    topNotes: [],
  };
  if (!channels.length || !channels[0]!.length || sampleRate <= 0) return empty;

  const totalSeconds = channels[0]!.length / sampleRate;
  const truncated = totalSeconds > MAX_PITCH_SECONDS;
  const capped = truncated
    ? channels.map((c) => c.subarray(0, Math.floor(MAX_PITCH_SECONDS * sampleRate)))
    : channels;
  const { data, rate } = decimate(capped, sampleRate);

  let frames: PitchFrame[] = [];
  // First pass for the RMS gate reference (loudest frame).
  const starts: number[] = [];
  for (let s = 0; s + FRAME <= data.length; s += HOP) starts.push(s);
  const raw = starts.map((s) => framePitch(data, s, rate, minHz, maxHz));
  const peakRms = Math.max(0, ...raw.map((r) => r.rms));
  const gate = Math.max(0.0015, peakRms * 0.04);
  frames = raw.map((r, i) => ({
    time: (starts[i]! + FRAME / 2) / rate,
    hz: r.rms >= gate ? r.hz : null,
    confidence: r.confidence,
    rmsDb: r.rms > 0 ? 20 * Math.log10(r.rms) : -120,
  }));
  if (opts.smoothing !== false) frames = smoothFrames(frames);

  const voiced = frames.filter((f) => f.hz !== null).map((f) => f.hz!);
  const sorted = [...voiced].sort((a, b) => a - b);
  const pick = (q: number) => {
    if (!sorted.length) return null;
    const hz = sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
    return { hz, ...noteForHz(hz) };
  };
  const counts = new Map<string, number>();
  for (const hz of voiced) {
    const { name } = noteForHz(hz);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const topNotes = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, n]) => ({ name, percent: voiced.length ? (n / voiced.length) * 100 : 0 }));

  return {
    frames,
    analysedSeconds: Math.min(totalSeconds, MAX_PITCH_SECONDS),
    truncated,
    voicedFrames: voiced.length,
    voicedPercent: frames.length ? (voiced.length / frames.length) * 100 : 0,
    median: pick(0.5),
    lowest: pick(0.05),
    highest: pick(0.95),
    topNotes,
  };
}

/** CSV: time_s,frequency_hz,note,cents,confidence (unvoiced rows blank). */
export function pitchCsv(result: PitchResult): string {
  const lines = ["time_s,frequency_hz,note,cents,confidence"];
  for (const f of result.frames) {
    if (f.hz === null) {
      lines.push(`${f.time.toFixed(3)},,,,${f.confidence.toFixed(3)}`);
    } else {
      const n = noteForHz(f.hz);
      lines.push(
        `${f.time.toFixed(3)},${f.hz.toFixed(2)},${n.name},${n.cents},${f.confidence.toFixed(3)}`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

export function pitchCsvFileName(sourceName: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "-") || "recording";
  return `${base}-pitch.csv`;
}
