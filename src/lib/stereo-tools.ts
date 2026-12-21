import { applyLimiter } from "./enhance";

/**
 * Stereo tools (Studio Sound page) — pure logic/DSP.
 *
 * Width is mid/side: mid = (L+R)/2, side = (L−R)/2, then
 * L′ = mid + w·side, R′ = mid − w·side with w = width%. 100% is
 * identity, 0% is mono (side removed), 200% doubles the side
 * signal for an extra-wide image. Balance attenuates the opposite
 * channel only (centre is identity, full left silences the right
 * channel, no boost). Channel modes run first: keep, swap L/R,
 * left only / right only (dual mono), or mono mix.
 *
 * The render is always stereo. A mono source becomes dual mono:
 * balance can still position it, but width/swap/left/right have
 * nothing to work on (the side signal is zero) — UI/Vera say so.
 * Non-identity renders pass Studio Sound's applyLimiter -1 dB
 * ceiling. Free and browser-local; original never overwritten.
 */

export type StereoChannelMode = "keep" | "swap" | "left" | "right" | "mono";

export type StereoSettings = {
  /** Stereo width, 0 (mono) – 200 (extra wide). 100 = unchanged. */
  widthPercent: number;
  /** Balance, -100 (full left) – +100 (full right). 0 = centre. */
  balance: number;
  mode: StereoChannelMode;
};

export const MIN_WIDTH_PERCENT = 0;
export const MAX_WIDTH_PERCENT = 200;
export const MIN_BALANCE = -100;
export const MAX_BALANCE = 100;

export const DEFAULT_STEREO: StereoSettings = {
  widthPercent: 100,
  balance: 0,
  mode: "keep",
};

export const STEREO_MODES: { id: StereoChannelMode; label: string; blurb: string }[] = [
  { id: "keep", label: "Keep channels", blurb: "Left stays left, right stays right." },
  { id: "swap", label: "Swap L/R", blurb: "Mirror the image — fixes reversed headphones/wiring." },
  { id: "left", label: "Left only", blurb: "Left channel on both sides (dual mono)." },
  { id: "right", label: "Right only", blurb: "Right channel on both sides (dual mono)." },
  { id: "mono", label: "Mono mix", blurb: "Average of both channels on both sides." },
];

const clamp = (v: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

export function sanitizeStereo(settings: Partial<StereoSettings>): StereoSettings {
  const mode = STEREO_MODES.some((m) => m.id === settings.mode)
    ? (settings.mode as StereoChannelMode)
    : "keep";
  return {
    widthPercent: Math.round(
      clamp(settings.widthPercent ?? 100, MIN_WIDTH_PERCENT, MAX_WIDTH_PERCENT, 100),
    ),
    balance: Math.round(clamp(settings.balance ?? 0, MIN_BALANCE, MAX_BALANCE, 0)),
    mode,
  };
}

export function isStereoIdentity(settings: StereoSettings): boolean {
  const s = sanitizeStereo(settings);
  return s.mode === "keep" && s.widthPercent === 100 && s.balance === 0;
}

/**
 * Balance gains: centre is unity on both sides; moving left
 * attenuates only the right channel (full left = right silent),
 * moving right attenuates only the left. No boost, so balance
 * alone can never clip.
 */
export function balanceGains(balance: number): { left: number; right: number } {
  const b = clamp(balance, MIN_BALANCE, MAX_BALANCE, 0) / 100;
  return {
    left: b > 0 ? 1 - b : 1,
    right: b < 0 ? 1 + b : 1,
  };
}

/** One sample pair through mode → width → balance (pre-limiter). */
export function transformStereoSample(
  left: number,
  right: number,
  settings: StereoSettings,
): [number, number] {
  const s = sanitizeStereo(settings);
  let l = left;
  let r = right;
  switch (s.mode) {
    case "swap":
      [l, r] = [r, l];
      break;
    case "left":
      r = l;
      break;
    case "right":
      l = r;
      break;
    case "mono": {
      const m = (l + r) / 2;
      l = m;
      r = m;
      break;
    }
    case "keep":
      break;
  }
  const w = s.widthPercent / 100;
  const mid = (l + r) / 2;
  const side = (l - r) / 2;
  l = mid + w * side;
  r = mid - w * side;
  const gains = balanceGains(s.balance);
  return [l * gains.left, r * gains.right];
}

/**
 * Render stereo output. Mono input is duplicated to dual mono
 * first. Identity settings on a stereo source return exact copies
 * with no limiter; anything else passes the -1 dB limiter.
 */
export function renderStereo(
  channels: Float32Array[],
  sampleRate: number,
  settings: StereoSettings,
): Float32Array[] {
  const s = sanitizeStereo(settings);
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const n = Math.min(left.length, right.length);
  if (isStereoIdentity(s)) {
    return [Float32Array.from(left.subarray(0, n)), Float32Array.from(right.subarray(0, n))];
  }
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [l, r] = transformStereoSample(left[i]!, right[i]!, s);
    outL[i] = l;
    outR[i] = r;
  }
  return applyLimiter([outL, outR], sampleRate);
}

export type StereoStats = {
  leftPeakDb: number;
  rightPeakDb: number;
  leftRmsDb: number;
  rightRmsDb: number;
  /** Phase correlation -1..+1, or null for silence. */
  correlation: number | null;
  /** True when stride sampling skipped samples (very long clips). */
  sampled: boolean;
};

const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

/**
 * Peak/RMS per channel plus phase correlation
 * ΣLR / √(ΣL²·ΣR²): identical channels +1, opposite −1,
 * unrelated ~0. Long clips are stride-sampled to at most
 * `maxSamples` points so meters stay responsive; `sampled`
 * flags when that happened (peaks may then miss a transient).
 */
export function measureStereo(
  channels: Float32Array[],
  settings?: StereoSettings,
  maxSamples = 262_144,
): StereoStats {
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const n = Math.min(left.length, right.length);
  const stride = n > maxSamples ? Math.ceil(n / maxSamples) : 1;
  let peakL = 0;
  let peakR = 0;
  let sumL = 0;
  let sumR = 0;
  let sumLR = 0;
  let count = 0;
  for (let i = 0; i < n; i += stride) {
    let l = left[i]!;
    let r = right[i]!;
    if (settings) [l, r] = transformStereoSample(l, r, settings);
    peakL = Math.max(peakL, Math.abs(l));
    peakR = Math.max(peakR, Math.abs(r));
    sumL += l * l;
    sumR += r * r;
    sumLR += l * r;
    count++;
  }
  const denom = Math.sqrt(sumL * sumR);
  return {
    leftPeakDb: toDb(peakL),
    rightPeakDb: toDb(peakR),
    leftRmsDb: count ? toDb(Math.sqrt(sumL / count)) : -Infinity,
    rightRmsDb: count ? toDb(Math.sqrt(sumR / count)) : -Infinity,
    correlation: denom > 0 ? Math.min(1, Math.max(-1, sumLR / denom)) : null,
    sampled: stride > 1,
  };
}

/** Plain-language phase warning; negative correlation cancels in mono. */
export function correlationNote(correlation: number | null): string {
  if (correlation === null) return "Silent — no phase to measure.";
  if (correlation < -0.5)
    return "Strongly out of phase — much of this will cancel when played in mono (phone speaker, some radios). Narrow the width or check for a reversed channel.";
  if (correlation < 0) return "Partly out of phase — some content will cancel in mono playback.";
  if (correlation < 0.3) return "Very wide / unrelated sides — check it still works in mono.";
  if (correlation > 0.95) return "Nearly mono — both channels carry almost the same signal.";
  return "Healthy stereo — mono playback keeps the main content.";
}

export function balanceLabel(balance: number): string {
  const b = Math.round(clamp(balance, MIN_BALANCE, MAX_BALANCE, 0));
  if (b === 0) return "Centre";
  return b < 0 ? `L${-b}` : `R${b}`;
}

export function stereoLabel(settings: StereoSettings): string {
  const s = sanitizeStereo(settings);
  const parts: string[] = [];
  if (s.mode !== "keep") parts.push(STEREO_MODES.find((m) => m.id === s.mode)!.label.toLowerCase());
  if (s.widthPercent !== 100) parts.push(`width ${s.widthPercent}%`);
  if (s.balance !== 0) parts.push(`balance ${balanceLabel(s.balance)}`);
  return parts.length ? `Stereo · ${parts.join(" · ")}` : "Stereo · unchanged";
}

export function stereoSummary(settings: StereoSettings): string {
  const s = sanitizeStereo(settings);
  const mode = STEREO_MODES.find((m) => m.id === s.mode)!;
  return `${mode.label} (${mode.blurb}) Width ${s.widthPercent}%${
    s.widthPercent === 0 ? " (mono)" : s.widthPercent === 100 ? " (unchanged)" : ""
  }, balance ${balanceLabel(s.balance)}.`;
}

export function stereoFileName(sourceName: string, settings: StereoSettings, ext: string): string {
  const s = sanitizeStereo(settings);
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clip";
  const tags: string[] = [];
  if (s.mode !== "keep") tags.push(s.mode === "mono" ? "mono-mix" : s.mode);
  if (s.widthPercent !== 100) tags.push(`width-${s.widthPercent}`);
  if (s.balance !== 0) tags.push(`balance-${balanceLabel(s.balance).toLowerCase()}`);
  return `${base}-stereo${tags.length ? `-${tags.join("-")}` : ""}.${ext}`;
}
