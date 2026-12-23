import { applyLimiter } from "@/lib/enhance";

/**
 * Vocal doubler / ADT (Studio Sound page) — classic artificial
 * double-tracking: a short-delayed, slowly modulated copy of the
 * voice mixed under the dry signal, with the left/right delays
 * offset so the double spreads across the stereo field instead of
 * sitting dead centre. Mono in renders stereo out (labelled in
 * the UI); stereo in keeps its dry image and doubles each side.
 * Output extends by the maximum delay so the double's tail isn't
 * chopped, and passes Studio Sound's -1 dB limiter.
 *
 * Honest limits: this is a fake double — one performance delayed,
 * not a second take, and a real double-track beats it. Short
 * delays comb-filter (hollow, phasey tone at some settings),
 * especially summed to mono, so check mono playback. The
 * "Slapback-ish" preset is a longer single delay with no repeats —
 * not a true slapback echo (that's the Effects rack echo).
 * Free, browser-local, nothing leaves the device until Save.
 */

export type DoublerSettings = {
  /** Base delay of the double, 8–40 ms. */
  delayMs: number;
  /** Modulation depth, 0–100% (±6 ms of slow delay wobble at 100%). */
  depth: number;
  /** Level of the double against the dry voice, 0–100%. 0 = dry. */
  mix: number;
  /** Stereo spread of the double, 0–100% (L/R delay offset + opposite wobble). */
  width: number;
};

export const DOUBLER_DEFAULTS: DoublerSettings = {
  delayMs: 18,
  depth: 45,
  mix: 40,
  width: 70,
};

export const DOUBLER_LIMITS = {
  delayMs: { min: 8, max: 40 },
  depth: { min: 0, max: 100 },
  mix: { min: 0, max: 100 },
  width: { min: 0, max: 100 },
} as const;

/** Slow wobble rate, Hz — classic ADT territory, fixed on purpose. */
export const DOUBLER_LFO_HZ = 0.35;
/** Modulation swing at 100% depth, ±ms around the base delay. */
export const DOUBLER_MAX_DEPTH_MS = 6;
/** Extra L/R delay offset at 100% width, ±ms around the base delay. */
export const DOUBLER_MAX_WIDTH_MS = 4;

export type DoublerPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: DoublerSettings;
};

export const DOUBLER_PRESETS: DoublerPreset[] = [
  {
    id: "subtle",
    name: "Subtle thicken",
    blurb: "A short, quiet double — the voice just sounds bigger, not effected.",
    settings: { delayMs: 12, depth: 20, mix: 25, width: 40 },
  },
  {
    id: "classic",
    name: "Classic ADT",
    blurb: "The Beatles-style artificial double: ~18 ms, gentle wobble, spread wide.",
    settings: { delayMs: 18, depth: 45, mix: 40, width: 70 },
  },
  {
    id: "wide",
    name: "Wide chorus-voice",
    blurb: "Longer delay and full spread — chorus-like width for backing vocals.",
    settings: { delayMs: 24, depth: 60, mix: 45, width: 100 },
  },
  {
    id: "slapback-ish",
    name: "Slapback-ish",
    blurb:
      "A longer single delay with almost no wobble. Honestly not a true slapback echo — there are no repeats; for that use the Effects rack echo.",
    settings: { delayMs: 38, depth: 10, mix: 35, width: 30 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** Clamp every control into range; junk falls back to the defaults. */
export function sanitizeDoubler(settings: Partial<DoublerSettings>): DoublerSettings {
  return {
    delayMs: clamp(
      settings.delayMs ?? DOUBLER_DEFAULTS.delayMs,
      DOUBLER_LIMITS.delayMs.min,
      DOUBLER_LIMITS.delayMs.max,
      DOUBLER_DEFAULTS.delayMs,
    ),
    depth: clamp(
      settings.depth ?? DOUBLER_DEFAULTS.depth,
      DOUBLER_LIMITS.depth.min,
      DOUBLER_LIMITS.depth.max,
      DOUBLER_DEFAULTS.depth,
    ),
    mix: clamp(
      settings.mix ?? DOUBLER_DEFAULTS.mix,
      DOUBLER_LIMITS.mix.min,
      DOUBLER_LIMITS.mix.max,
      DOUBLER_DEFAULTS.mix,
    ),
    width: clamp(
      settings.width ?? DOUBLER_DEFAULTS.width,
      DOUBLER_LIMITS.width.min,
      DOUBLER_LIMITS.width.max,
      DOUBLER_DEFAULTS.width,
    ),
  };
}

export function matchingDoublerPreset(settings: DoublerSettings): DoublerPreset | null {
  const clean = sanitizeDoubler(settings);
  return (
    DOUBLER_PRESETS.find(
      (p) =>
        p.settings.delayMs === clean.delayMs &&
        p.settings.depth === clean.depth &&
        p.settings.mix === clean.mix &&
        p.settings.width === clean.width,
    ) ?? null
  );
}

/** Longest delay either channel can reach, ms — the tail extension. */
export function doublerTailMs(settings: DoublerSettings): number {
  const clean = sanitizeDoubler(settings);
  return (
    clean.delayMs +
    (clean.depth / 100) * DOUBLER_MAX_DEPTH_MS +
    (clean.width / 100) * DOUBLER_MAX_WIDTH_MS
  );
}

/** Fractional-delay read with linear interpolation; 0 outside the clip. */
function readDelayed(input: Float32Array, pos: number): number {
  if (pos < 0 || pos > input.length - 1) return 0;
  const i = Math.floor(pos);
  const frac = pos - i;
  const a = input[i]!;
  const b = i + 1 < input.length ? input[i + 1]! : 0;
  return a + (b - a) * frac;
}

/**
 * Render the doubled voice. Always stereo out: mono input's dry
 * signal sits centre with the double spread around it; stereo
 * input keeps its dry channels and doubles each side. Mix 0 is
 * the dry signal exactly (mono duplicated to both channels), no
 * limiter, no tail. Otherwise the output extends by the maximum
 * delay and passes the -1 dB limiter.
 */
export function renderDoubler(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<DoublerSettings>,
): Float32Array[] {
  const clean = sanitizeDoubler(settings);
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const n = left.length;

  if (clean.mix === 0) return [left.slice(), right.slice()];

  const tail = Math.ceil((doublerTailMs(clean) / 1000) * sampleRate);
  const outL = new Float32Array(n + tail);
  const outR = new Float32Array(n + tail);
  const wet = clean.mix / 100;
  const depthMs = (clean.depth / 100) * DOUBLER_MAX_DEPTH_MS;
  const widthMs = (clean.width / 100) * DOUBLER_MAX_WIDTH_MS;
  // Opposite LFO phase per channel, scaled by width so width 0
  // wobbles both sides together (mono-compatible double).
  const phaseSpread = (clean.width / 100) * Math.PI;

  for (let i = 0; i < n + tail; i++) {
    const t = i / sampleRate;
    const wobbleL = depthMs * Math.sin(2 * Math.PI * DOUBLER_LFO_HZ * t);
    const wobbleR = depthMs * Math.sin(2 * Math.PI * DOUBLER_LFO_HZ * t + phaseSpread);
    const delayL = Math.max(1, ((clean.delayMs - widthMs + wobbleL) / 1000) * sampleRate);
    const delayR = Math.max(1, ((clean.delayMs + widthMs + wobbleR) / 1000) * sampleRate);
    outL[i] = (i < n ? left[i]! : 0) + wet * readDelayed(left, i - delayL);
    outR[i] = (i < n ? right[i]! : 0) + wet * readDelayed(right, i - delayR);
  }
  return applyLimiter([outL, outR], sampleRate);
}

export function doublerLabel(settings: DoublerSettings): string {
  const preset = matchingDoublerPreset(settings);
  return `Doubled · ${preset ? preset.name : "custom"}`;
}

export function doublerFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-doubled.${ext}`;
}

export function doublerSummary(settings: DoublerSettings, monoIn: boolean): string {
  const clean = sanitizeDoubler(settings);
  if (clean.mix === 0) return "Mix is 0% — this renders the dry voice unchanged.";
  const preset = matchingDoublerPreset(clean);
  const name = preset ? `${preset.name} preset` : "Custom settings";
  return `${name}: double at ${clean.delayMs} ms, ${clean.depth}% wobble, mixed ${clean.mix}% under the dry voice, ${clean.width}% stereo spread${monoIn ? " — mono in, stereo out" : ""}.`;
}
