import { applyLimiter } from "@/lib/enhance";

/**
 * Spring reverb maker (Studio Sound) — chirpy, splashy
 * spring-tank flavour from a dispersive allpass chain in a
 * feedback loop: each pass smears transients into the
 * descending "drip" chirp springs are known for.
 *
 * Honest limits: classic DSP approximation, not a modelled
 * spring tank, amp, or surf rig — presets are labelled
 * approximations. It will not drip like a real tank kicked
 * on stage, and heavy settings splash over speech. For
 * natural rooms/halls use the Reverb maker. Tail handling
 * is explicit: extend the render so the tank rings out, or
 * keep the original length and cut it. Mix 0 is exact
 * identity. Free, browser-local.
 */

export type SpringSettings = {
  /** Tank decay percent, 0–100 (feedback amount). */
  decay: number;
  /** Wet tone, -50 (dark) to +50 (bright). */
  tone: number;
  /** Drip/chirp amount percent, 0–100. */
  drip: number;
  /** Wet level percent, 0–100 (dry stays full). */
  mix: number;
  /** Extend render for the tail vs same length. */
  extendTail: boolean;
};

export const SPRING_DEFAULTS: SpringSettings = {
  decay: 70,
  tone: 10,
  drip: 70,
  mix: 35,
  extendTail: true,
};

export type SpringPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: SpringSettings;
};

export const SPRING_PRESETS: SpringPreset[] = [
  {
    id: "surf-drip",
    name: "Surf drip",
    blurb: "Long, bright and drippy: the surf-guitar splash approximation, not a real tank.",
    settings: { ...SPRING_DEFAULTS },
  },
  {
    id: "amp-tank-ish",
    name: "Amp tank-ish",
    blurb: "Shorter and darker, tucked under the dry signal like a combo-amp spring approximation.",
    settings: { decay: 50, tone: -10, drip: 40, mix: 25, extendTail: true },
  },
  {
    id: "dub-spring",
    name: "Dub spring",
    blurb: "Long dark tank with heavy drip: splashes and crashes for dub throws.",
    settings: { decay: 88, tone: -25, drip: 90, mix: 45, extendTail: true },
  },
  {
    id: "subtle-room-spring",
    name: "Subtle room-spring",
    blurb: "Short, gentle spring sheen that hints at a small reflective room.",
    settings: { decay: 32, tone: 0, drip: 20, mix: 18, extendTail: false },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export const SPRING_MAX_TAIL_SECONDS = 6;
/** Allpass section delays (ms) — one dispersive pass. */
export const SPRING_ALLPASS_MS = [29.7, 24.1, 19.3, 15.7, 11.9, 7.3];
export const SPRING_LOOP_SECONDS =
  SPRING_ALLPASS_MS.reduce((a, b) => a + b, 0) / 1000;

export function sanitizeSpring(settings: Partial<SpringSettings>): SpringSettings {
  const d = SPRING_DEFAULTS;
  return {
    decay: Math.round(clamp(settings.decay ?? d.decay, 0, 100, d.decay)),
    tone: Math.round(clamp(settings.tone ?? d.tone, -50, 50, d.tone)),
    drip: Math.round(clamp(settings.drip ?? d.drip, 0, 100, d.drip)),
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 100, d.mix)),
    extendTail: settings.extendTail ?? d.extendTail,
  };
}

export function matchingSpringPreset(settings: SpringSettings): SpringPreset | null {
  const clean = sanitizeSpring(settings);
  return (
    SPRING_PRESETS.find((p) => {
      const s = sanitizeSpring(p.settings);
      return (
        s.decay === clean.decay &&
        s.tone === clean.tone &&
        s.drip === clean.drip &&
        s.mix === clean.mix &&
        s.extendTail === clean.extendTail
      );
    }) ?? null
  );
}

/** Tank feedback gain from the decay slider: 0.25–0.93. */
export function springFeedback(decay: number): number {
  return 0.25 + (clamp(decay, 0, 100, SPRING_DEFAULTS.decay) / 100) * 0.68;
}

/** Allpass coefficient from drip: more drip, stronger dispersion. */
export function springAllpassCoeff(drip: number): number {
  return 0.3 + (clamp(drip, 0, 100, SPRING_DEFAULTS.drip) / 100) * 0.6;
}

/**
 * Tail length in seconds when extending: tank passes until
 * feedback decay drops under -60 dB, at least one pass,
 * capped. Zero when same-length or mix 0.
 */
export function springTailSeconds(settings: Partial<SpringSettings>): number {
  const s = sanitizeSpring(settings);
  if (!s.extendTail || s.mix <= 0) return 0;
  const fb = springFeedback(s.decay);
  const passes = Math.max(1, Math.ceil(Math.log(0.001) / Math.log(fb)));
  return Math.min(SPRING_LOOP_SECONDS * passes, SPRING_MAX_TAIL_SECONDS);
}

/** One-pole lowpass coefficient for the wet tone. */
export function springToneCoeff(tone: number, sampleRate: number): number {
  // tone -50 → ~800 Hz cutoff (dark), +50 → ~12 kHz (bright).
  const cutoff = 800 * Math.pow(15, (clamp(tone, -50, 50, 0) + 50) / 100);
  return 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate);
}

type Allpass = { buf: Float32Array; idx: number };

/**
 * Render spring reverb: dry stays full; wet is the tank —
 * input plus damped feedback through a cascade of allpass
 * sections (stereo sides slightly detuned), tone lowpass on
 * the way out. Mix 0 = exact copy. -1 dB limiter. Output
 * extends by springTailSeconds when extendTail.
 */
export function renderSpring(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<SpringSettings>,
): Float32Array[] {
  const s = sanitizeSpring(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0)
    return channels.map((c) => c.slice());

  const tailSamples = Math.round(springTailSeconds(s) * sampleRate);
  const outLength = n + tailSamples;
  const fb = springFeedback(s.decay);
  const g = springAllpassCoeff(s.drip);
  const wetGain = (s.mix / 100) * 0.9;
  const coeff = springToneCoeff(s.tone, sampleRate);
  // Damping inside the loop is always a touch darker than the
  // output tone so repeats mellow instead of building harshness.
  const dampCoeff = springToneCoeff(s.tone - 15 + s.drip * 0.35, sampleRate);

  const out = channels.map((channel, ch) => {
    const scale = ch === 0 ? 1 : 1.031;
    const sections: Allpass[] = SPRING_ALLPASS_MS.map((ms) => ({
      buf: new Float32Array(Math.max(1, Math.round((ms / 1000) * sampleRate * scale))),
      idx: 0,
    }));
    const rendered = new Float32Array(outLength);
    let feedback = 0;
    let damp = 0;
    let lp = 0;
    for (let i = 0; i < outLength; i++) {
      const dry = i < n ? channel[i]! : 0;
      let x = dry + feedback * fb;
      for (const section of sections) {
        const delayed = section.buf[section.idx]!;
        const y = -g * x + delayed;
        section.buf[section.idx] = x + g * y;
        section.idx = (section.idx + 1) % section.buf.length;
        x = y;
      }
      damp += dampCoeff * (x - damp);
      feedback = damp;
      lp += coeff * (x - lp);
      rendered[i] = dry + lp * wetGain;
    }
    return rendered;
  });
  return applyLimiter(out, sampleRate);
}

export function springLabel(settings: SpringSettings): string {
  const preset = matchingSpringPreset(settings);
  return `Spring · ${preset ? preset.name : "Custom"}`;
}

export function springFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-spring-reverb.${ext}`;
}

export function springSummary(settings: SpringSettings): string {
  const s = sanitizeSpring(settings);
  if (s.mix <= 0) return "Mix at zero — this renders the original unchanged.";
  const preset = matchingSpringPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const tail = s.extendTail
    ? `tail extends ${springTailSeconds(s).toFixed(2)}s past the end`
    : "same length as the original (tail cut)";
  return `${name}: spring tank at ${s.mix}% mix, decay ${s.decay}%, drip ${s.drip}%, tone ${s.tone > 0 ? "+" : ""}${s.tone}; ${tail}. Classic allpass approximation, not a modelled tank.`;
}
