import { applyLimiter } from "@/lib/enhance";
import { fft } from "@/lib/noise-reduction";
import { pitchShiftChannel } from "@/lib/pitch-shift";

/**
 * Freeze drone maker (Studio Sound page) — spectral freeze: one
 * moment of the recording is analysed with an STFT frame, its
 * bin magnitudes are held, and overlap-add resynthesis with
 * slowly drifting phase stretches that moment into a sustained
 * pad/drone of 2–30 seconds. Movement controls how fast the
 * phase drifts (0 = near-static, buzzy; higher = slow chorus-y
 * motion). Optional octave layer reuses the pitch shifter.
 * Mono in renders stereo out (decorrelated phase per side);
 * stereo keeps each channel's own frozen spectrum. Output
 * passes Studio Sound's -1 dB limiter.
 *
 * Honest limits: it is a frozen spectrum, not new notes — the
 * drone holds whatever harmony/noise was in that instant, so a
 * noisy or consonant-heavy moment makes a noisy drone. Tonal
 * moments (a held note, a chord, a vowel) freeze best. Free,
 * browser-local, nothing leaves the device until Save.
 */

export type FreezeLayer = "none" | "octave-up" | "octave-down";

export type FreezeDroneSettings = {
  /** Freeze point in seconds into the clip. */
  freezeAtSec: number;
  /** Drone length in seconds, 2–30. */
  lengthSec: number;
  /** Fade in / out in seconds, 0–10 each. */
  fadeInSec: number;
  fadeOutSec: number;
  /** Phase-drift movement, 0–100%. */
  movement: number;
  /** Mix the original clip over the drone. */
  includeDry: boolean;
  layer: FreezeLayer;
};

export const FREEZE_DRONE_DEFAULTS: FreezeDroneSettings = {
  freezeAtSec: 0,
  lengthSec: 12,
  fadeInSec: 2,
  fadeOutSec: 3,
  movement: 35,
  includeDry: false,
  layer: "none",
};

export const FREEZE_DRONE_LIMITS = {
  lengthSec: { min: 2, max: 30 },
  fadeSec: { min: 0, max: 10 },
  movement: { min: 0, max: 100 },
} as const;

export type FreezeDronePreset = {
  id: string;
  name: string;
  blurb: string;
  settings: Omit<FreezeDroneSettings, "freezeAtSec">;
};

export const FREEZE_DRONE_PRESETS: FreezeDronePreset[] = [
  {
    id: "ambient-pad",
    name: "Ambient pad",
    blurb: "A soft 12-second bed from one held moment, slow drift, gentle fades. Freeze on a chord or vowel.",
    settings: { lengthSec: 12, fadeInSec: 2, fadeOutSec: 3, movement: 35, includeDry: false, layer: "none" },
  },
  {
    id: "dark-drone",
    name: "Dark drone",
    blurb: "Longer and lower — an octave-down layer under the freeze, barely moving. Tension and underscoring.",
    settings: { lengthSec: 16, fadeInSec: 3, fadeOutSec: 4, movement: 15, includeDry: false, layer: "octave-down" },
  },
  {
    id: "bright-shimmer",
    name: "Bright shimmer",
    blurb: "An octave-up halo over the freeze with more movement — glassy, choir-adjacent, honestly synthetic.",
    settings: { lengthSec: 10, fadeInSec: 1.5, fadeOutSec: 2.5, movement: 55, includeDry: false, layer: "octave-up" },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** Clamp settings into range; junk falls back to the defaults. */
export function sanitizeFreezeDrone(
  settings: Partial<FreezeDroneSettings>,
): FreezeDroneSettings {
  const round1 = (v: number) => Math.round(v * 10) / 10;
  return {
    freezeAtSec: round1(
      clamp(settings.freezeAtSec ?? 0, 0, 900, FREEZE_DRONE_DEFAULTS.freezeAtSec),
    ),
    lengthSec: Math.round(
      clamp(
        settings.lengthSec ?? FREEZE_DRONE_DEFAULTS.lengthSec,
        FREEZE_DRONE_LIMITS.lengthSec.min,
        FREEZE_DRONE_LIMITS.lengthSec.max,
        FREEZE_DRONE_DEFAULTS.lengthSec,
      ),
    ),
    fadeInSec: round1(
      clamp(settings.fadeInSec ?? FREEZE_DRONE_DEFAULTS.fadeInSec, 0, 10, FREEZE_DRONE_DEFAULTS.fadeInSec),
    ),
    fadeOutSec: round1(
      clamp(settings.fadeOutSec ?? FREEZE_DRONE_DEFAULTS.fadeOutSec, 0, 10, FREEZE_DRONE_DEFAULTS.fadeOutSec),
    ),
    movement: Math.round(
      clamp(settings.movement ?? FREEZE_DRONE_DEFAULTS.movement, 0, 100, FREEZE_DRONE_DEFAULTS.movement),
    ),
    includeDry: settings.includeDry === true,
    layer:
      settings.layer === "octave-up" || settings.layer === "octave-down"
        ? settings.layer
        : "none",
  };
}

/** Preset match ignores the freeze point (it depends on the clip). */
export function matchingFreezeDronePreset(
  settings: FreezeDroneSettings,
): FreezeDronePreset | null {
  const clean = sanitizeFreezeDrone(settings);
  return (
    FREEZE_DRONE_PRESETS.find((p) => {
      const preset = sanitizeFreezeDrone({ ...p.settings, freezeAtSec: clean.freezeAtSec });
      return (
        preset.lengthSec === clean.lengthSec &&
        preset.fadeInSec === clean.fadeInSec &&
        preset.fadeOutSec === clean.fadeOutSec &&
        preset.movement === clean.movement &&
        preset.includeDry === clean.includeDry &&
        preset.layer === clean.layer
      );
    }) ?? null
  );
}

/** Centre (seconds) of the loudest 100 ms window — a good freeze candidate. */
export function loudestFrameSec(channels: Float32Array[], sampleRate: number): number {
  const left = channels[0];
  if (!left || left.length === 0 || sampleRate <= 0) return 0;
  const right = channels[1] ?? left;
  const win = Math.max(1, Math.round(sampleRate * 0.1));
  const hop = Math.max(1, Math.round(sampleRate * 0.05));
  let bestStart = 0;
  let bestEnergy = -1;
  for (let start = 0; start + win <= left.length; start += hop) {
    let energy = 0;
    for (let i = start; i < start + win; i += 4) {
      energy += left[i]! * left[i]! + right[i]! * right[i]!;
    }
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestStart = start;
    }
  }
  return Math.round(((bestStart + win / 2) / sampleRate) * 10) / 10;
}

/** Deterministic PRNG so renders are reproducible (and testable). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FFT_SIZE = 4096;
const HOP = FFT_SIZE / 4;

function freezeChannel(
  channel: Float32Array,
  sampleRate: number,
  clean: FreezeDroneSettings,
  channelIndex: number,
  outLength: number,
): Float32Array {
  const out = new Float32Array(outLength);
  if (channel.length === 0) return out;
  // Analysis frame centred on the freeze point, Hann-windowed.
  const centre = Math.min(
    channel.length - 1,
    Math.max(0, Math.round(clean.freezeAtSec * sampleRate)),
  );
  const start = centre - FFT_SIZE / 2;
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  let frameEnergy = 0;
  for (let i = 0; i < FFT_SIZE; i++) {
    const idx = start + i;
    const sample = idx >= 0 && idx < channel.length ? channel[idx]! : 0;
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
    re[i] = sample * win;
    frameEnergy += sample * sample;
  }
  const frameRms = Math.sqrt(frameEnergy / FFT_SIZE);
  if (frameRms < 1e-6) return out; // silent moment = silent drone, honestly
  fft(re, im);
  const mags = new Float32Array(FFT_SIZE / 2 + 1);
  for (let k = 0; k < mags.length; k++) mags[k] = Math.hypot(re[k]!, im[k]!);

  // Resynthesis: held magnitudes, phase advancing at each bin's
  // rate plus a random walk scaled by movement.
  const rand = mulberry32(0x51ab3 ^ (channelIndex * 0x9e3779b9));
  const phases = new Float32Array(mags.length);
  for (let k = 0; k < mags.length; k++) phases[k] = rand() * 2 * Math.PI;
  const drift = (clean.movement / 100) * 0.6; // radians/frame max wander
  const windowSum = new Float32Array(outLength);
  const frameRe = new Float32Array(FFT_SIZE);
  const frameIm = new Float32Array(FFT_SIZE);
  for (let pos = -FFT_SIZE + HOP; pos < outLength; pos += HOP) {
    for (let k = 0; k < mags.length; k++) {
      const phase = phases[k]!;
      frameRe[k] = mags[k]! * Math.cos(phase);
      frameIm[k] = mags[k]! * Math.sin(phase);
      if (k > 0 && k < FFT_SIZE / 2) {
        frameRe[FFT_SIZE - k] = frameRe[k]!;
        frameIm[FFT_SIZE - k] = -frameIm[k]!;
      }
      phases[k] =
        phase + (2 * Math.PI * k * HOP) / FFT_SIZE + (rand() * 2 - 1) * drift;
    }
    frameIm[0] = 0;
    frameIm[FFT_SIZE / 2] = 0;
    fft(frameRe, frameIm, true);
    for (let i = 0; i < FFT_SIZE; i++) {
      const idx = pos + i;
      if (idx < 0 || idx >= outLength) continue;
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
      out[idx] = out[idx]! + frameRe[i]! * win;
      windowSum[idx] = windowSum[idx]! + win * win;
    }
  }
  for (let i = 0; i < outLength; i++) {
    if (windowSum[i]! > 1e-6) out[i] = out[i]! / windowSum[i]!;
  }
  // Match the frozen moment's level (middle section, pre-fade).
  const midStart = Math.floor(outLength * 0.4);
  const midEnd = Math.floor(outLength * 0.6);
  let energy = 0;
  for (let i = midStart; i < midEnd; i++) energy += out[i]! * out[i]!;
  const droneRms = Math.sqrt(energy / Math.max(1, midEnd - midStart));
  if (droneRms > 1e-9) {
    const gain = Math.min(4, frameRms / droneRms);
    for (let i = 0; i < outLength; i++) out[i] = out[i]! * gain;
  }
  return out;
}

/**
 * Render the freeze drone, always stereo out. Drone length is
 * exact unless includeDry and the original runs longer, in
 * which case the output extends to the original's end. Fades
 * apply to the drone; the dry take (when included) sits on top
 * un-faded at 90%. Passes the -1 dB limiter.
 */
export function renderFreezeDrone(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<FreezeDroneSettings>,
): Float32Array[] {
  const clean = sanitizeFreezeDrone(settings);
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const droneLength = Math.round(clean.lengthSec * sampleRate);
  const outLength = clean.includeDry ? Math.max(droneLength, left.length) : droneLength;

  const rendered = [left, right].map((channel, channelIndex) => {
    const drone = freezeChannel(channel, sampleRate, clean, channelIndex, droneLength);
    const out = new Float32Array(outLength);
    const fadeIn = Math.min(droneLength, Math.round(clean.fadeInSec * sampleRate));
    const fadeOut = Math.min(droneLength, Math.round(clean.fadeOutSec * sampleRate));
    for (let i = 0; i < droneLength; i++) {
      let gain = 1;
      if (fadeIn > 0 && i < fadeIn) gain = Math.min(gain, 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeIn));
      if (fadeOut > 0 && i >= droneLength - fadeOut) {
        gain = Math.min(
          gain,
          0.5 + 0.5 * Math.cos((Math.PI * (i - (droneLength - fadeOut))) / fadeOut),
        );
      }
      out[i] = drone[i]! * gain;
    }
    if (clean.layer !== "none") {
      const shifted = pitchShiftChannel(
        drone,
        clean.layer === "octave-up" ? 12 : -12,
      );
      for (let i = 0; i < droneLength; i++) {
        let gain = 0.45;
        if (fadeIn > 0 && i < fadeIn) gain *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeIn);
        if (fadeOut > 0 && i >= droneLength - fadeOut) {
          gain *= 0.5 + 0.5 * Math.cos((Math.PI * (i - (droneLength - fadeOut))) / fadeOut);
        }
        out[i] = out[i]! + shifted[i]! * gain;
      }
    }
    if (clean.includeDry) {
      for (let i = 0; i < channel.length; i++) out[i] = out[i]! + channel[i]! * 0.9;
    }
    return out;
  });
  return applyLimiter(rendered, sampleRate);
}

export function freezeDroneLabel(settings: FreezeDroneSettings): string {
  const clean = sanitizeFreezeDrone(settings);
  return `Freeze drone · ${clean.lengthSec}s`;
}

export function freezeDroneFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-freeze-drone.${ext}`;
}

export function freezeDroneSummary(
  settings: FreezeDroneSettings,
  monoIn: boolean,
): string {
  const clean = sanitizeFreezeDrone(settings);
  const preset = matchingFreezeDronePreset(clean);
  const name = preset ? `${preset.name} preset` : "Custom drone";
  return `${name}: the moment at ${clean.freezeAtSec.toFixed(1)}s is frozen into a ${clean.lengthSec}s sustained pad${clean.layer !== "none" ? ` with an ${clean.layer === "octave-up" ? "octave-up shimmer" : "octave-down"} layer` : ""}${clean.includeDry ? ", original mixed on top" : ""}${monoIn ? ", stereo out from your mono recording" : ""}. It holds that instant's harmony — no new notes — so tonal moments freeze best.`;
}
