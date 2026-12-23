import { applyLimiter } from "@/lib/enhance";
import { convolve, swellImpulse } from "@/lib/reverse-swell";
import { resampleChannel } from "@/lib/speed-change";

/**
 * Slowed + reverb maker (Studio Sound) — the viral genre effect:
 * varispeed slowdown (pitch drops with speed, by design — that
 * deep, woozy pitch IS the sound) washed in generated-impulse
 * convolution reverb, reusing the reverse-swell convolution and
 * impulse rather than forking a second reverb. Optional bass
 * shelf for the low-end weight the genre lives on. Speed above
 * 1x gives the sped-up + reverb twin. Output length changes
 * with speed and extends by the reverb tail; passes the -1 dB
 * limiter. Speed 1x + reverb 0 + bass 0 is exact identity.
 *
 * Honest limits: the reverb is a generated impulse, not a real
 * hall; pitch follows speed (no pitch correction — use the
 * speed changer keep-pitch mode for that). Only transform audio
 * you have the rights to. Free, browser-local.
 */

export type SlowedReverbSettings = {
  /** Varispeed factor 0.6–1.4. Below 1 slows and deepens. */
  speed: number;
  /** Reverb wet level 0–100%. 0 = dry. */
  reverb: number;
  /** Reverb tail length seconds 0.5–6. */
  decaySec: number;
  /** Bass shelf boost 0–12 dB. */
  bassDb: number;
};

export const SLOWED_REVERB_DEFAULTS: SlowedReverbSettings = {
  speed: 0.85,
  reverb: 45,
  decaySec: 3,
  bassDb: 4,
};

export type SlowedReverbPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: SlowedReverbSettings;
};

export const SLOWED_REVERB_PRESETS: SlowedReverbPreset[] = [
  {
    id: "slowed-reverb",
    name: "Slowed + reverb",
    blurb: "The classic: 0.85x, deepened pitch, long wash, warm low end.",
    settings: { speed: 0.85, reverb: 45, decaySec: 3, bassDb: 4 },
  },
  {
    id: "sped-up",
    name: "Sped up + reverb",
    blurb: "The brighter twin at 1.25x — chipmunk-adjacent, in a hall.",
    settings: { speed: 1.25, reverb: 40, decaySec: 2.5, bassDb: 0 },
  },
  {
    id: "dreamy",
    name: "Dreamy",
    blurb: "Barely slowed, mostly reverb — floating rather than woozy.",
    settings: { speed: 0.95, reverb: 65, decaySec: 4.5, bassDb: 2 },
  },
  {
    id: "underwater",
    name: "Underwater",
    blurb: "0.7x and drowned: maximum slow, maximum wash, heavy bass.",
    settings: { speed: 0.7, reverb: 80, decaySec: 5, bassDb: 8 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeSlowedReverb(
  settings: Partial<SlowedReverbSettings>,
): SlowedReverbSettings {
  return {
    speed:
      Math.round(
        clamp(
          settings.speed ?? SLOWED_REVERB_DEFAULTS.speed,
          0.6,
          1.4,
          SLOWED_REVERB_DEFAULTS.speed,
        ) * 100,
      ) / 100,
    reverb: Math.round(
      clamp(
        settings.reverb ?? SLOWED_REVERB_DEFAULTS.reverb,
        0,
        100,
        SLOWED_REVERB_DEFAULTS.reverb,
      ),
    ),
    decaySec:
      Math.round(
        clamp(
          settings.decaySec ?? SLOWED_REVERB_DEFAULTS.decaySec,
          0.5,
          6,
          SLOWED_REVERB_DEFAULTS.decaySec,
        ) * 10,
      ) / 10,
    bassDb: Math.round(
      clamp(settings.bassDb ?? SLOWED_REVERB_DEFAULTS.bassDb, 0, 12, SLOWED_REVERB_DEFAULTS.bassDb),
    ),
  };
}

export function matchingSlowedReverbPreset(
  settings: SlowedReverbSettings,
): SlowedReverbPreset | null {
  const clean = sanitizeSlowedReverb(settings);
  return (
    SLOWED_REVERB_PRESETS.find((p) => {
      const s = sanitizeSlowedReverb(p.settings);
      return (
        s.speed === clean.speed &&
        s.reverb === clean.reverb &&
        s.decaySec === clean.decaySec &&
        s.bassDb === clean.bassDb
      );
    }) ?? null
  );
}

export function slowedOutputSeconds(
  inputSeconds: number,
  settings: Partial<SlowedReverbSettings>,
): number {
  const clean = sanitizeSlowedReverb(settings);
  return inputSeconds / clean.speed + (clean.reverb > 0 ? clean.decaySec : 0);
}

function bassShelf(ch: Float32Array, sampleRate: number, bassDb: number): Float32Array {
  if (bassDb === 0) return ch;
  // One-pole lowpass ~150 Hz; add a scaled copy back for shelf boost.
  const alpha = 1 - Math.exp((-2 * Math.PI * 150) / sampleRate);
  const gain = Math.pow(10, bassDb / 20) - 1;
  const out = new Float32Array(ch.length);
  let lp = 0;
  for (let i = 0; i < ch.length; i++) {
    lp += alpha * (ch[i]! - lp);
    out[i] = ch[i]! + gain * lp;
  }
  return out;
}

/**
 * Render varispeed + convolution reverb, stereo out (mono dry
 * centre, decorrelated impulses). Identity settings return an
 * exact copy with channel count preserved, no limiter.
 */
export function renderSlowedReverb(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<SlowedReverbSettings>,
): Float32Array[] {
  const clean = sanitizeSlowedReverb(settings);
  const left = channels[0] ?? new Float32Array(0);
  if (left.length === 0) return channels.map((c) => c.slice());
  if (clean.speed === 1 && clean.reverb === 0 && clean.bassDb === 0) {
    return channels.map((c) => c.slice());
  }
  const right = channels[1] ?? left;
  const irSamples = Math.round(clean.decaySec * sampleRate);
  const rendered = [left, right].map((ch, idx) => {
    const slowed = bassShelf(resampleChannel(ch, clean.speed), sampleRate, clean.bassDb);
    if (clean.reverb === 0) return slowed;
    const wet = convolve(slowed, swellImpulse(irSamples, idx));
    const mix = (clean.reverb / 100) * 0.9;
    const out = new Float32Array(wet.length);
    for (let i = 0; i < wet.length; i++) {
      out[i] = (i < slowed.length ? slowed[i]! : 0) + mix * wet[i]!;
    }
    return out;
  });
  return applyLimiter(rendered, sampleRate);
}

export function slowedReverbLabel(settings: SlowedReverbSettings): string {
  const clean = sanitizeSlowedReverb(settings);
  return `Slowed + reverb · ${clean.speed.toFixed(2)}x`;
}

export function slowedReverbFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-slowed-reverb.${ext}`;
}

export function slowedReverbSummary(settings: SlowedReverbSettings, inputSeconds: number): string {
  const clean = sanitizeSlowedReverb(settings);
  if (clean.speed === 1 && clean.reverb === 0 && clean.bassDb === 0) {
    return "Speed 1x, no reverb, no bass — this renders the original unchanged.";
  }
  const preset = matchingSlowedReverbPreset(clean);
  const name = preset ? `${preset.name} preset` : "Custom";
  const pitch =
    clean.speed < 1
      ? "pitch drops with the speed, by design"
      : clean.speed > 1
        ? "pitch rises with the speed, by design"
        : "pitch unchanged";
  return `${name}: ${clean.speed.toFixed(2)}x varispeed (${pitch}), ${clean.reverb}% generated reverb with a ${clean.decaySec.toFixed(1)}s tail${clean.bassDb > 0 ? `, +${clean.bassDb} dB bass` : ""}. Output runs about ${slowedOutputSeconds(inputSeconds, clean).toFixed(1)}s.`;
}
