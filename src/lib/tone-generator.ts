/**
 * Tone & metronome generator — pure, deterministic, browser-local.
 *
 * Renders test tones (sine/square/triangle/sawtooth), logarithmic
 * frequency sweeps, white/pink/brown noise and metronome click tracks
 * to Float32Array channels. Free, no credits, nothing leaves the
 * device until Save. Every render passes Studio Sound's -1 dB limiter.
 *
 * Safety: volume is capped at 0 dBFS and the limiter ceiling is
 * -1 dB, but a loud high-frequency tone can still hurt — the UI shows
 * `toneSafetyWarning` and defaults to a modest -18 dB.
 */

import { applyLimiter } from "./enhance";

export type ToneMode = "tone" | "sweep" | "noise" | "metronome";
export type Waveform = "sine" | "square" | "triangle" | "sawtooth";
export type NoiseType = "white" | "pink" | "brown";
export type ClickSound = "beep" | "wood" | "tick" | "cowbell";

export type ToneSettings = {
  mode: ToneMode;
  waveform: Waveform;
  frequencyHz: number;
  endFrequencyHz: number;
  durationSeconds: number;
  volumeDb: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
  channels: 1 | 2;
  noiseType: NoiseType;
  bpm: number;
  beatsPerBar: number;
  accentFirstBeat: boolean;
  clickSound: ClickSound;
  bars: number;
  countIn: boolean;
};

export const TONE_SAMPLE_RATE = 48000;
export const MIN_FREQUENCY_HZ = 20;
export const MAX_FREQUENCY_HZ = 20000;
export const MIN_DURATION_SECONDS = 0.1;
export const MAX_DURATION_SECONDS = 300;
export const MIN_VOLUME_DB = -60;
export const MAX_VOLUME_DB = 0;
export const MAX_FADE_SECONDS = 10;
export const MIN_BPM = 30;
export const MAX_BPM = 300;
export const MIN_BEATS_PER_BAR = 1;
export const MAX_BEATS_PER_BAR = 12;
export const MIN_BARS = 1;
export const MAX_BARS = 200;

export const DEFAULT_TONE: ToneSettings = {
  mode: "tone",
  waveform: "sine",
  frequencyHz: 440,
  endFrequencyHz: 1000,
  durationSeconds: 5,
  volumeDb: -18,
  fadeInSeconds: 0.05,
  fadeOutSeconds: 0.05,
  channels: 2,
  noiseType: "pink",
  bpm: 120,
  beatsPerBar: 4,
  accentFirstBeat: true,
  clickSound: "beep",
  bars: 8,
  countIn: false,
};

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

export function sanitizeTone(input: Partial<ToneSettings> | null | undefined): ToneSettings {
  const s = { ...DEFAULT_TONE, ...(input ?? {}) };
  const durationSeconds = clamp(
    Number(s.durationSeconds),
    MIN_DURATION_SECONDS,
    MAX_DURATION_SECONDS,
  );
  return {
    mode: oneOf(s.mode, ["tone", "sweep", "noise", "metronome"], DEFAULT_TONE.mode),
    waveform: oneOf(s.waveform, ["sine", "square", "triangle", "sawtooth"], DEFAULT_TONE.waveform),
    frequencyHz: clamp(Number(s.frequencyHz), MIN_FREQUENCY_HZ, MAX_FREQUENCY_HZ),
    endFrequencyHz: clamp(Number(s.endFrequencyHz), MIN_FREQUENCY_HZ, MAX_FREQUENCY_HZ),
    durationSeconds,
    volumeDb: clamp(Number(s.volumeDb), MIN_VOLUME_DB, MAX_VOLUME_DB),
    fadeInSeconds: clamp(Number(s.fadeInSeconds), 0, Math.min(MAX_FADE_SECONDS, durationSeconds)),
    fadeOutSeconds: clamp(Number(s.fadeOutSeconds), 0, Math.min(MAX_FADE_SECONDS, durationSeconds)),
    channels: s.channels === 1 ? 1 : 2,
    noiseType: oneOf(s.noiseType, ["white", "pink", "brown"], DEFAULT_TONE.noiseType),
    bpm: Math.round(clamp(Number(s.bpm), MIN_BPM, MAX_BPM)),
    beatsPerBar: Math.round(clamp(Number(s.beatsPerBar), MIN_BEATS_PER_BAR, MAX_BEATS_PER_BAR)),
    accentFirstBeat: s.accentFirstBeat !== false,
    clickSound: oneOf(s.clickSound, ["beep", "wood", "tick", "cowbell"], DEFAULT_TONE.clickSound),
    bars: Math.round(clamp(Number(s.bars), MIN_BARS, MAX_BARS)),
    countIn: s.countIn === true,
  };
}

/* ---------------- notes ---------------- */

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export function frequencyForMidi(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function noteNameForMidi(midi: number): string {
  const m = Math.round(midi);
  return `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

/** Nearest equal-temperament note (A440) for a frequency. */
export function nearestNote(frequencyHz: number): { midi: number; name: string; cents: number } {
  const f = clamp(frequencyHz, MIN_FREQUENCY_HZ, MAX_FREQUENCY_HZ);
  const exact = 69 + 12 * Math.log2(f / 440);
  const midi = Math.round(exact);
  return { midi, name: noteNameForMidi(midi), cents: Math.round((exact - midi) * 100) };
}

export const NOTE_OPTIONS: { midi: number; name: string; frequencyHz: number }[] = Array.from(
  { length: 73 },
  (_, i) => {
    const midi = 24 + i; // C1..C7
    return { midi, name: noteNameForMidi(midi), frequencyHz: frequencyForMidi(midi) };
  },
);

/* ---------------- presets ---------------- */

export type TonePreset = {
  id: string;
  name: string;
  blurb: string;
  settings: Partial<ToneSettings>;
};

export const TONE_PRESETS: TonePreset[] = [
  {
    id: "a440",
    name: "A440 tuning",
    blurb: "440 Hz sine — the standard tuning reference.",
    settings: { mode: "tone", waveform: "sine", frequencyHz: 440, durationSeconds: 10 },
  },
  {
    id: "test-1k",
    name: "1 kHz test tone",
    blurb: "1,000 Hz sine — the broadcast line-up tone.",
    settings: { mode: "tone", waveform: "sine", frequencyHz: 1000, durationSeconds: 10 },
  },
  {
    id: "sweep",
    name: "20 Hz–20 kHz sweep",
    blurb: "Logarithmic sweep across the audible range for speaker checks. Keep the volume low.",
    settings: {
      mode: "sweep",
      waveform: "sine",
      frequencyHz: 20,
      endFrequencyHz: 20000,
      durationSeconds: 20,
      volumeDb: -24,
    },
  },
  {
    id: "pink",
    name: "Pink noise",
    blurb: "Equal energy per octave — speaker/room checks and masking.",
    settings: { mode: "noise", noiseType: "pink", durationSeconds: 30 },
  },
  {
    id: "white",
    name: "White noise",
    blurb: "Equal energy per hertz — hiss, masking, test signals.",
    settings: { mode: "noise", noiseType: "white", durationSeconds: 30 },
  },
  {
    id: "brown",
    name: "Brown noise",
    blurb: "Deep, rumbly noise — focus and sleep sounds.",
    settings: { mode: "noise", noiseType: "brown", durationSeconds: 30 },
  },
  {
    id: "metronome",
    name: "Metronome 120",
    blurb: "120 BPM, 4/4, accented downbeat, 16 bars with count-in.",
    settings: {
      mode: "metronome",
      bpm: 120,
      beatsPerBar: 4,
      bars: 16,
      countIn: true,
      accentFirstBeat: true,
      clickSound: "beep",
    },
  },
];

/* ---------------- timing ---------------- */

/** Exact rendered duration in seconds for these settings. */
export function toneDurationSeconds(settings: ToneSettings): number {
  const s = sanitizeTone(settings);
  if (s.mode !== "metronome") return s.durationSeconds;
  const totalBars = s.bars + (s.countIn ? 1 : 0);
  return (totalBars * s.beatsPerBar * 60) / s.bpm;
}

export type MetronomeBeat = {
  /** Seconds from the start of the render. */
  atSeconds: number;
  bar: number;
  beatInBar: number;
  accent: boolean;
  countIn: boolean;
};

/** Every click, at exact beat times (count-in bar first when on). */
export function metronomeBeats(settings: ToneSettings): MetronomeBeat[] {
  const s = sanitizeTone(settings);
  const secondsPerBeat = 60 / s.bpm;
  const totalBars = s.bars + (s.countIn ? 1 : 0);
  const beats: MetronomeBeat[] = [];
  for (let bar = 0; bar < totalBars; bar++) {
    for (let beat = 0; beat < s.beatsPerBar; beat++) {
      beats.push({
        atSeconds: (bar * s.beatsPerBar + beat) * secondsPerBeat,
        bar,
        beatInBar: beat,
        accent: s.accentFirstBeat && beat === 0,
        countIn: s.countIn && bar === 0,
      });
    }
  }
  return beats;
}

/* ---------------- safety ---------------- */

/** Plain-language warning for settings that can hurt ears/speakers, or null. */
export function toneSafetyWarning(settings: ToneSettings): string | null {
  const s = sanitizeTone(settings);
  const topHz = s.mode === "sweep" ? Math.max(s.frequencyHz, s.endFrequencyHz) : s.frequencyHz;
  if (s.mode !== "metronome" && s.mode !== "noise" && topHz >= 8000 && s.volumeDb > -24)
    return "High-frequency tones carry further than they seem and can damage hearing and tweeters — start quiet, especially on headphones.";
  if (s.volumeDb > -6)
    return "That's loud. Start with your device volume low and raise it slowly, especially on headphones.";
  if (s.mode === "sweep" && s.volumeDb > -18)
    return "Sweeps get intense at the top end — keep the volume low for speaker checks.";
  return null;
}

/* ---------------- rendering ---------------- */

const lin = (db: number) => Math.pow(10, db / 20);

function waveSample(waveform: Waveform, phase: number): number {
  const p = phase / (2 * Math.PI);
  const frac = p - Math.floor(p);
  switch (waveform) {
    case "sine":
      return Math.sin(phase);
    case "square":
      return frac < 0.5 ? 1 : -1;
    case "triangle":
      return frac < 0.5 ? 4 * frac - 1 : 3 - 4 * frac;
    case "sawtooth":
      return 2 * frac - 1;
  }
}

/** Deterministic PRNG so noise renders identically every time. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function renderNoise(type: NoiseType, n: number, seed: number): Float32Array {
  const rand = mulberry32(seed);
  const out = new Float32Array(n);
  if (type === "white") {
    for (let i = 0; i < n; i++) out[i] = rand() * 2 - 1;
  } else if (type === "pink") {
    // Paul Kellet's economy pink-noise filter.
    let b0 = 0,
      b1 = 0,
      b2 = 0;
    for (let i = 0; i < n; i++) {
      const white = rand() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      out[i] = b0 + b1 + b2 + white * 0.1848;
    }
  } else {
    // Brown: leaky integration of white noise.
    let last = 0;
    for (let i = 0; i < n; i++) {
      const white = rand() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      out[i] = last * 3.5;
    }
  }
  // Peak-normalize so the volume setting means the same peak for
  // every noise colour (RMS still differs — that's the point).
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]!));
  if (peak > 0) for (let i = 0; i < n; i++) out[i] = out[i]! / peak;
  return out;
}

function clickSample(sound: ClickSound, t: number, accent: boolean, rand: () => number): number {
  switch (sound) {
    case "beep": {
      const freq = accent ? 1568 : 1046;
      return Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 90);
    }
    case "wood": {
      const freq = accent ? 1200 : 800;
      return Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 220);
    }
    case "tick":
      return (rand() * 2 - 1) * Math.exp(-t * 600);
    case "cowbell": {
      const a = Math.sin(2 * Math.PI * (accent ? 587 : 440) * t);
      const b = Math.sin(2 * Math.PI * (accent ? 845 : 587) * t);
      return (a * 0.6 + b * 0.4) * Math.exp(-t * 45);
    }
  }
}

const CLICK_SECONDS = 0.12;

/**
 * Render the settings to channels at `sampleRate`. Exact sample count
 * = round(duration × sampleRate); fades are raised-cosine; the result
 * passes the -1 dB limiter.
 */
export function renderTone(settings: ToneSettings, sampleRate = TONE_SAMPLE_RATE): Float32Array[] {
  const s = sanitizeTone(settings);
  const sr = sampleRate > 0 ? sampleRate : TONE_SAMPLE_RATE;
  const duration = toneDurationSeconds(s);
  const n = Math.max(1, Math.round(duration * sr));
  const amp = lin(s.volumeDb);
  const mono = new Float32Array(n);

  if (s.mode === "tone" || s.mode === "sweep") {
    const f0 = s.frequencyHz;
    const f1 = s.mode === "sweep" ? s.endFrequencyHz : s.frequencyHz;
    const ratio = f1 / f0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let phase: number;
      if (s.mode === "sweep" && Math.abs(ratio - 1) > 1e-9) {
        // Integral of the exponential frequency ramp.
        phase =
          ((2 * Math.PI * f0 * duration) / Math.log(ratio)) * (Math.pow(ratio, t / duration) - 1);
      } else {
        phase = 2 * Math.PI * f0 * t;
      }
      mono[i] = waveSample(s.waveform, phase) * amp;
    }
  } else if (s.mode === "noise") {
    const noise = renderNoise(s.noiseType, n, 0x5eed);
    for (let i = 0; i < n; i++) mono[i] = noise[i]! * amp;
  } else {
    const rand = mulberry32(0xc11c);
    const clickSamples = Math.round(CLICK_SECONDS * sr);
    for (const beat of metronomeBeats(s)) {
      const start = Math.round(beat.atSeconds * sr);
      const gain = amp * (beat.accent ? 1 : 0.65) * (beat.countIn ? 0.8 : 1);
      for (let i = 0; i < clickSamples && start + i < n; i++) {
        mono[start + i] =
          mono[start + i]! + clickSample(s.clickSound, i / sr, beat.accent, rand) * gain;
      }
    }
  }

  // Raised-cosine fades (metronome fades would eat the first click,
  // so they apply to tone/sweep/noise only).
  if (s.mode !== "metronome") {
    const fadeIn = Math.min(n, Math.round(s.fadeInSeconds * sr));
    const fadeOut = Math.min(n, Math.round(s.fadeOutSeconds * sr));
    for (let i = 0; i < fadeIn; i++)
      mono[i] = mono[i]! * (0.5 - 0.5 * Math.cos((Math.PI * i) / fadeIn));
    for (let i = 0; i < fadeOut; i++) {
      const idx = n - 1 - i;
      mono[idx] = mono[idx]! * (0.5 - 0.5 * Math.cos((Math.PI * i) / fadeOut));
    }
  }

  const channels = s.channels === 2 ? [mono, new Float32Array(mono)] : [mono];
  return applyLimiter(channels, sr);
}

/* ---------------- labels ---------------- */

const fmtHz = (hz: number) =>
  hz >= 1000 ? `${(hz / 1000).toFixed(hz % 1000 === 0 ? 0 : 2)} kHz` : `${Math.round(hz)} Hz`;

export function toneLabel(settings: ToneSettings): string {
  const s = sanitizeTone(settings);
  switch (s.mode) {
    case "tone":
      return `Tone · ${fmtHz(s.frequencyHz)} ${s.waveform}`;
    case "sweep":
      return `Sweep · ${fmtHz(s.frequencyHz)}–${fmtHz(s.endFrequencyHz)}`;
    case "noise":
      return `${s.noiseType[0]!.toUpperCase()}${s.noiseType.slice(1)} noise`;
    case "metronome":
      return `Metronome · ${s.bpm} BPM ${s.beatsPerBar}/4`;
  }
}

export function toneSummary(settings: ToneSettings): string {
  const s = sanitizeTone(settings);
  const secs = toneDurationSeconds(s);
  const parts = [
    toneLabel(s),
    `${secs.toFixed(secs % 1 === 0 ? 0 : 1)}s`,
    `${s.volumeDb} dB`,
    s.channels === 2 ? "stereo" : "mono",
  ];
  if (s.mode === "metronome")
    parts.push(
      `${s.bars} bars${s.countIn ? " + count-in" : ""}`,
      s.accentFirstBeat ? "accented downbeat" : "no accent",
      `${s.clickSound} click`,
    );
  if (s.mode === "tone") parts.push(`nearest note ${nearestNote(s.frequencyHz).name}`);
  return parts.join(" · ");
}

export function toneFileName(settings: ToneSettings, ext: string): string {
  const s = sanitizeTone(settings);
  const cleanExt = ext.replace(/^\./, "").toLowerCase() || "wav";
  const slug = (v: string) =>
    v
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  switch (s.mode) {
    case "tone":
      return `tone-${Math.round(s.frequencyHz)}hz-${s.waveform}.${cleanExt}`;
    case "sweep":
      return `sweep-${Math.round(s.frequencyHz)}-${Math.round(s.endFrequencyHz)}hz.${cleanExt}`;
    case "noise":
      return `${s.noiseType}-noise.${cleanExt}`;
    case "metronome":
      return `metronome-${s.bpm}bpm-${slug(`${s.beatsPerBar}-4`)}.${cleanExt}`;
  }
}
