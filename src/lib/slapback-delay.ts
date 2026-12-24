import { applyLimiter } from "@/lib/enhance";

/**
 * Slapback delay maker (Studio Sound) — one short echo,
 * 30–250 ms, with feedback for a few decaying repeats and
 * a tone control that darkens each repeat. The classic
 * rockabilly/Elvis bounce: too short to hear as a separate
 * echo, long enough to fatten the sound.
 *
 * Honest limits: classic feedback delay line, not a
 * modelled tape machine or studio room; Elvis-ish is a
 * labelled approximation. Tail handling is explicit:
 * extend the render so repeats ring out, or keep the
 * original length and cut them. Mix 0 is exact identity.
 * Free, browser-local.
 */

export type SlapbackSettings = {
  /** Echo time in ms, 30–250. */
  delayMs: number;
  /** Feedback percent, 0–60. */
  feedback: number;
  /** Repeat tone, -50 (dark) to +50 (bright). */
  tone: number;
  /** Wet level percent, 0–100 (dry stays full). */
  mix: number;
  /** Extend render for the tail vs same length. */
  extendTail: boolean;
};

export const SLAPBACK_DEFAULTS: SlapbackSettings = {
  delayMs: 120,
  feedback: 15,
  tone: -10,
  mix: 35,
  extendTail: true,
};

export type SlapbackPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: SlapbackSettings;
};

export const SLAPBACK_PRESETS: SlapbackPreset[] = [
  {
    id: "rockabilly",
    name: "Rockabilly",
    blurb: "120 ms, light feedback, slightly dark repeats: the classic guitar/vocal bounce.",
    settings: { ...SLAPBACK_DEFAULTS },
  },
  {
    id: "elvis-ish",
    name: "Elvis-ish",
    blurb: "90 ms, bright and upfront: a Sun Studio-style slap approximation, not the room itself.",
    settings: { delayMs: 90, feedback: 10, tone: 10, mix: 30, extendTail: true },
  },
  {
    id: "thickener",
    name: "Thickener",
    blurb: "45 ms, no feedback, dark and low: fattens a thin vocal without an audible echo.",
    settings: { delayMs: 45, feedback: 0, tone: -25, mix: 25, extendTail: false },
  },
  {
    id: "dub-slap",
    name: "Dub slap",
    blurb: "210 ms, 45% feedback, dark repeats: a few trailing bounces for dub flavour.",
    settings: { delayMs: 210, feedback: 45, tone: -35, mix: 45, extendTail: true },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export const SLAPBACK_MIN_MS = 30;
export const SLAPBACK_MAX_MS = 250;
export const SLAPBACK_MAX_FEEDBACK = 60;
export const SLAPBACK_MAX_TAIL_SECONDS = 3;

export function sanitizeSlapback(
  settings: Partial<SlapbackSettings>,
): SlapbackSettings {
  const d = SLAPBACK_DEFAULTS;
  return {
    delayMs: Math.round(
      clamp(settings.delayMs ?? d.delayMs, SLAPBACK_MIN_MS, SLAPBACK_MAX_MS, d.delayMs),
    ),
    feedback: Math.round(
      clamp(settings.feedback ?? d.feedback, 0, SLAPBACK_MAX_FEEDBACK, d.feedback),
    ),
    tone: Math.round(clamp(settings.tone ?? d.tone, -50, 50, d.tone)),
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 100, d.mix)),
    extendTail: settings.extendTail ?? d.extendTail,
  };
}

export function matchingSlapbackPreset(
  settings: SlapbackSettings,
): SlapbackPreset | null {
  const clean = sanitizeSlapback(settings);
  return (
    SLAPBACK_PRESETS.find((p) => {
      const s = sanitizeSlapback(p.settings);
      return (
        s.delayMs === clean.delayMs &&
        s.feedback === clean.feedback &&
        s.tone === clean.tone &&
        s.mix === clean.mix &&
        s.extendTail === clean.extendTail
      );
    }) ?? null
  );
}

/**
 * Tail length in seconds when extending: repeats until the
 * feedback decay drops under -60 dB, at least one echo,
 * capped. Zero when same-length or mix 0.
 */
export function slapbackTailSeconds(settings: Partial<SlapbackSettings>): number {
  const s = sanitizeSlapback(settings);
  if (!s.extendTail || s.mix <= 0) return 0;
  const fb = s.feedback / 100;
  const repeats = fb <= 0 ? 1 : Math.ceil(Math.log(0.001) / Math.log(fb));
  return Math.min((s.delayMs / 1000) * repeats, SLAPBACK_MAX_TAIL_SECONDS);
}

/** One-pole lowpass coefficient for the repeat tone. */
export function slapbackToneCoeff(tone: number, sampleRate: number): number {
  // tone -50 → ~700 Hz cutoff (dark), +50 → ~14 kHz (bright).
  const cutoff = 700 * Math.pow(20, (clamp(tone, -50, 50, 0) + 50) / 100);
  return 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate);
}

/**
 * Render slapback: dry stays full, wet repeats added at
 * mix level, each repeat lowpassed by tone and fed back.
 * Mix 0 = exact copy. -1 dB limiter. Output extends by
 * slapbackTailSeconds when extendTail, else same length.
 */
export function renderSlapback(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<SlapbackSettings>,
): Float32Array[] {
  const s = sanitizeSlapback(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0)
    return channels.map((c) => c.slice());

  const delaySamples = Math.max(1, Math.round((s.delayMs / 1000) * sampleRate));
  const tailSamples = Math.round(slapbackTailSeconds(s) * sampleRate);
  const outLength = n + tailSamples;
  const fb = s.feedback / 100;
  const wetGain = s.mix / 100;
  const coeff = slapbackToneCoeff(s.tone, sampleRate);

  const out = channels.map((channel) => {
    const rendered = new Float32Array(outLength);
    const line = new Float32Array(delaySamples);
    let idx = 0;
    let lp = 0;
    for (let i = 0; i < outLength; i++) {
      const dry = i < n ? channel[i]! : 0;
      const delayed = line[idx]!;
      lp += coeff * (delayed - lp);
      const wet = lp;
      line[idx] = dry + wet * fb;
      idx = (idx + 1) % delaySamples;
      rendered[i] = dry + wet * wetGain;
    }
    return rendered;
  });
  return applyLimiter(out, sampleRate);
}

export function slapbackLabel(settings: SlapbackSettings): string {
  const preset = matchingSlapbackPreset(settings);
  return `Slapback · ${preset ? preset.name : "Custom"}`;
}

export function slapbackFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-slapback.${ext}`;
}

export function slapbackSummary(settings: SlapbackSettings): string {
  const s = sanitizeSlapback(settings);
  if (s.mix <= 0) return "Mix at zero — this renders the original unchanged.";
  const preset = matchingSlapbackPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const tail = s.extendTail
    ? `tail extends ${slapbackTailSeconds(s).toFixed(2)}s past the end`
    : "same length as the original (tail cut)";
  return `${name}: one ${s.delayMs} ms echo at ${s.mix}% with ${s.feedback}% feedback, tone ${s.tone > 0 ? "+" : ""}${s.tone}; ${tail}. Classic delay line, not a modelled tape machine.`;
}
