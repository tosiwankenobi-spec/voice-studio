import { applyLimiter } from "@/lib/enhance";
import { renderPlate } from "@/lib/plate-reverb";

/**
 * Gated reverb maker (Studio Sound) — dense reverb burst
 * chopped by a noise gate: the 80s snare sound. Wet comes
 * from the plate tank (dense, instant build), then an
 * envelope gate triggered by the dry signal holds it open
 * for the gate time and cuts it with a fast release, so
 * the tail ends abruptly instead of fading naturally.
 *
 * Honest limits: classic DSP approximation; "Phil-ish" is
 * a labelled flavour preset, not a claim about any artist
 * or recording. Gate triggering is level-based, so quiet
 * hits may not open it and dense material retriggers.
 * Mix 0 is exact identity. Free, browser-local.
 */

export type GatedSettings = {
  /** Total burst length before cutoff, 50–1000 ms. */
  gateMs: number;
  /** Full-open hold before release starts, 0–800 ms. */
  holdMs: number;
  /** Release fade to silence, 5–400 ms. */
  releaseMs: number;
  /** Wet tone, -50 (dark) to +50 (bright). */
  tone: number;
  /** Wet level percent, 0–100 (dry stays full). */
  mix: number;
  /** Extend render for the burst vs same length. */
  extendTail: boolean;
};

export const GATED_DEFAULTS: GatedSettings = {
  gateMs: 350,
  holdMs: 220,
  releaseMs: 70,
  tone: 20,
  mix: 45,
  extendTail: true,
};

export type GatedPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: GatedSettings;
};

export const GATED_PRESETS: GatedPreset[] = [
  {
    id: "80s-snare",
    name: "80s snare",
    blurb: "Big dense burst, hard cutoff: the classic gated drum approximation.",
    settings: { ...GATED_DEFAULTS },
  },
  {
    id: "phil-ish",
    name: "Phil-ish",
    blurb: "Longer, brighter burst with a slower chop — a labelled flavour approximation, no artist claim.",
    settings: { gateMs: 520, holdMs: 340, releaseMs: 110, tone: 28, mix: 50, extendTail: true },
  },
  {
    id: "vocal-gate",
    name: "Vocal gate",
    blurb: "Shorter burst tucked behind words so phrases end clean instead of washing on.",
    settings: { gateMs: 240, holdMs: 140, releaseMs: 55, tone: 10, mix: 30, extendTail: true },
  },
  {
    id: "short-room-gate",
    name: "Short room gate",
    blurb: "Tight little room burst for thickening without a long tail.",
    settings: { gateMs: 150, holdMs: 80, releaseMs: 40, tone: -5, mix: 32, extendTail: true },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeGated(settings: Partial<GatedSettings>): GatedSettings {
  const d = GATED_DEFAULTS;
  const gateMs = Math.round(clamp(settings.gateMs ?? d.gateMs, 50, 1000, d.gateMs));
  const releaseMs = Math.round(clamp(settings.releaseMs ?? d.releaseMs, 5, 400, d.releaseMs));
  // Hold + release cannot exceed the gate; hold gives way.
  const holdMs = Math.min(
    Math.round(clamp(settings.holdMs ?? d.holdMs, 0, 800, d.holdMs)),
    Math.max(0, gateMs - releaseMs),
  );
  return {
    gateMs,
    holdMs,
    releaseMs,
    tone: Math.round(clamp(settings.tone ?? d.tone, -50, 50, d.tone)),
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 100, d.mix)),
    extendTail: settings.extendTail ?? d.extendTail,
  };
}

export function matchingGatedPreset(settings: GatedSettings): GatedPreset | null {
  const clean = sanitizeGated(settings);
  return (
    GATED_PRESETS.find((p) => {
      const s = sanitizeGated(p.settings);
      return (
        s.gateMs === clean.gateMs &&
        s.holdMs === clean.holdMs &&
        s.releaseMs === clean.releaseMs &&
        s.tone === clean.tone &&
        s.mix === clean.mix &&
        s.extendTail === clean.extendTail
      );
    }) ?? null
  );
}

/** Tail extension: one full burst past the end, capped 1.2 s. */
export function gatedTailSeconds(settings: Partial<GatedSettings>): number {
  const s = sanitizeGated(settings);
  if (!s.extendTail || s.mix <= 0) return 0;
  return Math.min(s.gateMs / 1000, 1.2);
}

/**
 * Gate gain envelope from the dry signal: opens on a level
 * crossing, holds, releases to zero at gateMs, then can
 * retrigger. Attack is a 2 ms ramp to avoid clicks.
 */
export function gatedEnvelope(
  dry: Float32Array[],
  sampleRate: number,
  settings: Partial<GatedSettings>,
  outLength: number,
): Float32Array {
  const s = sanitizeGated(settings);
  const env = new Float32Array(outLength);
  const n = dry[0]?.length ?? 0;
  const gateSamples = Math.round((s.gateMs / 1000) * sampleRate);
  const holdSamples = Math.round((s.holdMs / 1000) * sampleRate);
  const releaseSamples = Math.max(1, Math.round((s.releaseMs / 1000) * sampleRate));
  const attackSamples = Math.max(1, Math.round(0.002 * sampleRate));
  const threshold = 0.06;
  let follower = 0;
  let triggerAt = -Infinity;
  for (let i = 0; i < outLength; i++) {
    let peak = 0;
    if (i < n) for (const ch of dry) peak = Math.max(peak, Math.abs(ch[i]!));
    follower = Math.max(peak, follower * 0.999);
    const since = i - triggerAt;
    if (follower >= threshold && since >= gateSamples) triggerAt = i;
    const t = i - triggerAt;
    if (t < 0 || t >= gateSamples) {
      env[i] = 0;
    } else if (t < attackSamples) {
      env[i] = t / attackSamples;
    } else if (t < holdSamples) {
      env[i] = 1;
    } else {
      const intoRelease = t - holdSamples;
      env[i] = Math.max(0, 1 - intoRelease / releaseSamples);
    }
  }
  return env;
}

/**
 * Render gated reverb: wet = dense plate tank (dry removed),
 * multiplied by the gate envelope; dry stays full. Mix 0 =
 * exact copy. -1 dB limiter.
 */
export function renderGated(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<GatedSettings>,
): Float32Array[] {
  const s = sanitizeGated(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0)
    return channels.map((c) => c.slice());

  const tailSamples = Math.round(gatedTailSeconds(s) * sampleRate);
  const outLength = n + tailSamples;
  // Dense wet source: long plate, full mix, extended; the
  // gate — not the tank decay — decides where it ends.
  const wetFull = renderPlate(channels, sampleRate, {
    decay: 88,
    preDelayMs: 0,
    tone: s.tone,
    mix: 100,
    extendTail: true,
  });
  const env = gatedEnvelope(channels, sampleRate, s, outLength);
  const wetGain = (s.mix / 100) * 1.15;
  const out = channels.map((ch, c) => {
    const o = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const dry = i < n ? ch[i]! : 0;
      const wetPlusDry = i < wetFull[c]!.length ? wetFull[c]![i]! : 0;
      const wet = wetPlusDry - dry;
      o[i] = dry + wet * env[i]! * wetGain;
    }
    return o;
  });
  return applyLimiter(out, sampleRate);
}

export function gatedLabel(settings: GatedSettings): string {
  const preset = matchingGatedPreset(settings);
  return `Gated · ${preset ? preset.name : "Custom"}`;
}

export function gatedFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-gated-reverb.${ext}`;
}

export function gatedSummary(settings: GatedSettings): string {
  const s = sanitizeGated(settings);
  if (s.mix <= 0) return "Mix at zero — this renders the original unchanged.";
  const preset = matchingGatedPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const tail = s.extendTail
    ? `render extends ${gatedTailSeconds(s).toFixed(2)}s past the end`
    : "same length as the original (burst cut)";
  return `${name}: gated burst ${s.gateMs} ms (hold ${s.holdMs} ms, release ${s.releaseMs} ms), tone ${s.tone > 0 ? "+" : ""}${s.tone}, mix ${s.mix}%; ${tail}. Dense burst approximation, gate is level-triggered.`;
}
