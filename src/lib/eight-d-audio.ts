import { applyLimiter } from "@/lib/enhance";

/**
 * 8D audio maker (Studio Sound) — rotating stereo movement:
 * an auto-pan LFO with equal-power gains, plus a slight delay
 * and low-pass shading on the far side to fake the sound
 * circling the listener. Free, browser-local, same length out.
 *
 * Honest limits: this is a stereo trick, not true binaural /
 * HRTF rendering — there is no measured head model, no
 * front/back or height cues, and it needs headphones to read
 * as movement at all. On speakers it mostly sounds like
 * slow panning.
 */

export type EightDSettings = {
  /** Orbits per second, 0.02–2 (one orbit = full left-right-left cycle). */
  speedHz: number;
  /** How far the sound swings, 0–100. 0 is the original. */
  depth: number;
  /** 1 = starts swinging right, -1 = starts swinging left. */
  direction: 1 | -1;
};

export type EightDPreset = {
  id: string;
  name: string;
  settings: Omit<EightDSettings, "direction">;
};

export const EIGHT_D_PRESETS: EightDPreset[] = [
  { id: "slow-orbit", name: "Slow orbit", settings: { speedHz: 0.08, depth: 80 } },
  { id: "classic-8d", name: "Classic 8D", settings: { speedHz: 0.15, depth: 100 } },
  { id: "fast-spin", name: "Fast spin", settings: { speedHz: 0.5, depth: 100 } },
  { id: "gentle-sway", name: "Gentle sway", settings: { speedHz: 0.05, depth: 40 } },
];

export const EIGHT_D_DEFAULTS: EightDSettings = {
  ...EIGHT_D_PRESETS[1]!.settings,
  direction: 1,
};

export function sanitizeEightD(settings: Partial<EightDSettings>): EightDSettings {
  const d = EIGHT_D_DEFAULTS;
  return {
    speedHz: Number.isFinite(settings.speedHz)
      ? Math.min(2, Math.max(0.02, settings.speedHz!))
      : d.speedHz,
    depth: Number.isFinite(settings.depth)
      ? Math.min(100, Math.max(0, settings.depth!))
      : d.depth,
    direction: settings.direction === -1 ? -1 : 1,
  };
}

export function matchingEightDPreset(settings: EightDSettings): EightDPreset | null {
  const clean = sanitizeEightD(settings);
  return (
    EIGHT_D_PRESETS.find(
      (p) => p.settings.speedHz === clean.speedHz && p.settings.depth === clean.depth,
    ) ?? null
  );
}

/** Seconds for one full orbit at this speed. */
export function eightDOrbitSeconds(settings: Partial<EightDSettings>): number {
  return 1 / sanitizeEightD(settings).speedHz;
}

const MAX_DELAY_SEC = 0.0006; // 0.6 ms interaural-style delay on the far side

/**
 * Render the rotating clip. Depth 0 is an exact copy (input
 * shape kept). Otherwise always stereo out — mono in becomes
 * a moving stereo image, stereo in keeps its content with
 * each side modulated — same length, -1 dB limiter.
 */
export function renderEightD(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<EightDSettings>,
): Float32Array[] {
  const clean = sanitizeEightD(settings);
  const left = channels[0] ?? new Float32Array(0);
  if (left.length === 0 || clean.depth === 0) {
    return channels.map((ch) => new Float32Array(ch));
  }
  const right = channels[1] ?? left;
  const depth = clean.depth / 100;
  const maxDelay = MAX_DELAY_SEC * sampleRate * depth;
  const outL = new Float32Array(left.length);
  const outR = new Float32Array(left.length);
  let lpL = 0;
  let lpR = 0;
  const sampleAt = (src: Float32Array, pos: number) => {
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = idx >= 0 && idx < src.length ? src[idx]! : 0;
    const b = idx + 1 >= 0 && idx + 1 < src.length ? src[idx + 1]! : 0;
    return a + (b - a) * frac;
  };
  for (let i = 0; i < left.length; i++) {
    const t = i / sampleRate;
    // Pan position -1 (hard left) .. +1 (hard right).
    const pan = depth * Math.sin(2 * Math.PI * clean.speedHz * t) * clean.direction;
    // Equal-power gains, normalized to 1 at centre.
    const angle = ((pan + 1) * Math.PI) / 4;
    const gainL = Math.cos(angle) * Math.SQRT2;
    const gainR = Math.sin(angle) * Math.SQRT2;
    // Far side arrives later and darker, like a head shadow.
    const delayL = maxDelay * Math.max(0, pan);
    const delayR = maxDelay * Math.max(0, -pan);
    const rawL = sampleAt(left, i - delayL);
    const rawR = sampleAt(right, i - delayR);
    // One-pole low-pass: coefficient 1 (open) near side, ~0.35 far side.
    const coeffL = 1 - 0.65 * Math.max(0, pan);
    const coeffR = 1 - 0.65 * Math.max(0, -pan);
    lpL += coeffL * (rawL - lpL);
    lpR += coeffR * (rawR - lpR);
    outL[i] = lpL * gainL;
    outR[i] = lpR * gainR;
  }
  return applyLimiter([outL, outR], sampleRate);
}

export function eightDLabel(settings: EightDSettings): string {
  const preset = matchingEightDPreset(settings);
  return `8D audio · ${preset ? preset.name : "Custom"}`;
}

export function eightDFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-8d-audio.${ext}`;
}

export function eightDSummary(settings: EightDSettings): string {
  const clean = sanitizeEightD(settings);
  const preset = matchingEightDPreset(clean);
  const orbit = eightDOrbitSeconds(clean);
  return `${preset ? preset.name : "Custom"}: one orbit every ${orbit.toFixed(1)}s (${clean.speedHz} Hz), depth ${clean.depth}%, starting ${clean.direction === 1 ? "right" : "left"}. Stereo rotation trick with far-side delay and shading — not true binaural/HRTF; headphones recommended.`;
}
