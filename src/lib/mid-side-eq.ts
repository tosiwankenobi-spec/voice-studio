import { applyLimiter } from "@/lib/enhance";
import { applyBiquad, bandCoefficients, formatGainDb, type EqBand } from "@/lib/eq";

/**
 * Mid/side EQ (Studio Sound page) — pure encode/EQ/decode in the
 * browser, free, no credits. Stereo is split into mid (L+R)/2, the
 * centre content where vocals and bass usually sit, and side
 * (L-R)/2, the stereo difference where width and reverb live. Each
 * gets its own 3-band EQ (low shelf 150 Hz, peaking 1 kHz, high
 * shelf 8 kHz, ±12 dB) reusing eq.ts RBJ biquads — never a second
 * EQ implementation. Flat with no solo is an exact identity copy;
 * anything else decodes through Studio Sound's limiter (-1 dB).
 * Centre content is not perfectly isolated: panned elements leak
 * into both components, so this is tone shaping, not stem
 * separation. Mono has no side signal and is not applicable.
 */

export const MS_MIN_DB = -12;
export const MS_MAX_DB = 12;

export const MS_BANDS: EqBand[] = [
  { id: "low", label: "Low", freq: 150, kind: "lowshelf", q: 0.9, hint: "Bass weight" },
  { id: "mid", label: "Mid", freq: 1000, kind: "peaking", q: 0.9, hint: "Voice body and presence" },
  { id: "high", label: "High", freq: 8000, kind: "highshelf", q: 0.9, hint: "Air and brightness" },
];

export type MidSideSettings = {
  /** Gain in dB per MS_BANDS band, applied to the mid (centre) signal. */
  mid: number[];
  /** Gain in dB per MS_BANDS band, applied to the side (width) signal. */
  side: number[];
};

export type MidSidePreset = {
  id: string;
  name: string;
  blurb: string;
  settings: MidSideSettings;
};

export const MS_PRESETS: MidSidePreset[] = [
  {
    id: "flat",
    name: "Flat",
    blurb: "No change — the original, untouched.",
    settings: { mid: [0, 0, 0], side: [0, 0, 0] },
  },
  {
    id: "centre-vocal-clarity",
    name: "Centre vocal clarity",
    blurb: "Lifts centre presence, trims wide low-end mud around the voice.",
    settings: { mid: [0, 3, 1.5], side: [-6, 0, 0] },
  },
  {
    id: "wider-chorus",
    name: "Wider chorus",
    blurb: "Brightens the stereo edges so backing parts feel wider.",
    settings: { mid: [0, 0, 0], side: [0, 1.5, 4] },
  },
  {
    id: "mono-safe-bass",
    name: "Mono-safe bass",
    blurb: "Cuts side lows hard so bass survives mono playback.",
    settings: { mid: [0, 0, 0], side: [-12, 0, 0] },
  },
];

const clampDb = (v: number) =>
  Number.isFinite(v) ? Math.min(MS_MAX_DB, Math.max(MS_MIN_DB, Math.round(v * 2) / 2)) : 0;

const sanitizeBand = (gains: readonly number[]) =>
  MS_BANDS.map((_, i) => clampDb(gains[i] ?? 0));

/** Both gain rows clamped to ±12 dB in half-dB steps; junk becomes 0. */
export function sanitizeMidSide(settings: MidSideSettings): MidSideSettings {
  return { mid: sanitizeBand(settings.mid), side: sanitizeBand(settings.side) };
}

export const isFlatMidSide = (settings: MidSideSettings) => {
  const clean = sanitizeMidSide(settings);
  return [...clean.mid, ...clean.side].every((g) => g === 0);
};

/** Preset whose settings match exactly, or null for custom. */
export function matchingMsPreset(settings: MidSideSettings): MidSidePreset | null {
  const clean = sanitizeMidSide(settings);
  return (
    MS_PRESETS.find(
      (p) =>
        p.settings.mid.every((g, i) => g === clean.mid[i]) &&
        p.settings.side.every((g, i) => g === clean.side[i]),
    ) ?? null
  );
}

export type MidSideSolo = "none" | "mid" | "side";

/** L/R -> mid (centre) and side (difference), each halved so decode is exact. */
export function encodeMidSide(left: Float32Array, right: Float32Array) {
  const n = Math.min(left.length, right.length);
  const mid = new Float32Array(n);
  const side = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    mid[i] = (left[i]! + right[i]!) / 2;
    side[i] = (left[i]! - right[i]!) / 2;
  }
  return { mid, side };
}

/** Mid/side -> L/R. Inverse of encodeMidSide. */
export function decodeMidSide(mid: Float32Array, side: Float32Array) {
  const n = Math.min(mid.length, side.length);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = mid[i]! + side[i]!;
    right[i] = mid[i]! - side[i]!;
  }
  return { left, right };
}

function eqComponent(channel: Float32Array, sampleRate: number, gains: number[]): Float32Array {
  let out: Float32Array[] = [new Float32Array(channel)];
  MS_BANDS.forEach((band, i) => {
    if (gains[i] !== 0) out = applyBiquad(out, bandCoefficients(band, gains[i]!, sampleRate));
  });
  return out[0]!;
}

/**
 * Render mid/side EQ. Mono (or empty) input is returned as an exact
 * copy — there is no side signal to shape. Flat with no solo is an
 * exact identity copy with no limiter. Solo "mid" decodes the EQ'd
 * centre to both channels; solo "side" decodes the EQ'd difference
 * (left = side, right = -side) — diagnostic previews, labelled so
 * in the UI. Non-identity renders pass the -1 dB limiter.
 */
export function renderMidSideEq(
  channels: Float32Array[],
  sampleRate: number,
  settings: MidSideSettings,
  solo: MidSideSolo = "none",
): Float32Array[] {
  if (channels.length < 2) return channels.map((ch) => new Float32Array(ch));
  const clean = sanitizeMidSide(settings);
  if (solo === "none" && isFlatMidSide(clean)) {
    return channels.map((ch) => new Float32Array(ch));
  }
  const { mid, side } = encodeMidSide(channels[0]!, channels[1]!);
  const eqMid = eqComponent(mid, sampleRate, clean.mid);
  const eqSide = eqComponent(side, sampleRate, clean.side);
  const zeros = new Float32Array(eqMid.length);
  const { left, right } =
    solo === "mid"
      ? decodeMidSide(eqMid, zeros)
      : solo === "side"
        ? decodeMidSide(zeros, eqSide)
        : decodeMidSide(eqMid, eqSide);
  return applyLimiter([left, right], sampleRate);
}

/** RMS level of mid vs side in dB, for the centre/width readout. */
export function midSideLevels(channels: Float32Array[]): {
  midDb: number;
  sideDb: number;
  /** Side level relative to mid; -Infinity for pure centre content. */
  sideRelDb: number;
} | null {
  if (channels.length < 2) return null;
  const { mid, side } = encodeMidSide(channels[0]!, channels[1]!);
  const rmsDb = (ch: Float32Array) => {
    if (!ch.length) return -Infinity;
    let sum = 0;
    for (let i = 0; i < ch.length; i++) sum += ch[i]! * ch[i]!;
    const rms = Math.sqrt(sum / ch.length);
    return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
  };
  const midDb = rmsDb(mid);
  const sideDb = rmsDb(side);
  return { midDb, sideDb, sideRelDb: sideDb - midDb };
}

export function midSideLabel(settings: MidSideSettings): string {
  const preset = matchingMsPreset(settings);
  return preset && preset.id !== "flat"
    ? `Mid/side EQ · ${preset.name}`
    : preset
      ? "Mid/side EQ · flat"
      : "Mid/side EQ · custom";
}

export function midSideFileName(sourceName: string, settings: MidSideSettings, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  const slug = midSideLabel(settings)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${base}-${slug}.${ext}`;
}

/** One-line summary of both curves for the saved clip text. */
export function midSideSummary(settings: MidSideSettings): string {
  const clean = sanitizeMidSide(settings);
  const row = (name: string, gains: number[]) =>
    `${name} ${MS_BANDS.map((band, i) => `${band.label} ${formatGainDb(gains[i]!)}`).join(", ")}`;
  return `${row("Mid", clean.mid)}; ${row("Side", clean.side)}`;
}
