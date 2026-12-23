import { applyLimiter } from "@/lib/enhance";

/**
 * Robot voice maker (Studio Sound) — classic sci-fi robot
 * voice from ring modulation (voice multiplied by a low
 * carrier tone, producing metallic sidebands), a bandpass
 * "tin can" filter, bitcrush-lite (quantize + sample hold)
 * and tanh drive. Each ingredient has its own amount; mix
 * blends dry/wet. Mix 0 is exact identity.
 *
 * Honest limits: this is a free DSP effect, not a vocoder and
 * not the AI voice changer — it does not flatten your pitch
 * to a monotone or change who you sound like, and ring
 * modulation at high mix destroys intelligibility fast.
 * Free, browser-local.
 */

export type RobotVoiceSettings = {
  /** Dry/wet blend 0–100%. 0 = original unchanged. */
  mix: number;
  /** Ring-mod carrier frequency Hz 30–200. */
  carrierHz: number;
  /** Ring modulation amount 0–100% of the wet path. */
  ring: number;
  /** Bandpass amount 0–100% (tin-can narrowing). */
  bandpass: number;
  /** Bandpass centre Hz 400–3000. */
  bandpassHz: number;
  /** Bitcrush amount 0–100%. */
  crush: number;
  /** Drive amount 0–100%. */
  drive: number;
};

export const ROBOT_VOICE_DEFAULTS: RobotVoiceSettings = {
  mix: 80,
  carrierHz: 60,
  ring: 100,
  bandpass: 40,
  bandpassHz: 1200,
  crush: 15,
  drive: 20,
};

export type RobotVoicePreset = {
  id: string;
  name: string;
  blurb: string;
  settings: RobotVoiceSettings;
};

export const ROBOT_VOICE_PRESETS: RobotVoicePreset[] = [
  {
    id: "classic-robot",
    name: "Classic robot",
    blurb: "Full ring modulation at 60 Hz — the textbook metallic robot.",
    settings: { ...ROBOT_VOICE_DEFAULTS },
  },
  {
    id: "sci-fi-villain",
    name: "Sci-fi villain",
    blurb: "Low 40 Hz carrier, heavy crush and drive — menacing and harsh.",
    settings: { mix: 100, carrierHz: 40, ring: 100, bandpass: 55, bandpassHz: 900, crush: 45, drive: 55 },
  },
  {
    id: "cyborg",
    name: "Cyborg",
    blurb: "Half-human: dry voice still present under a 90 Hz metallic edge.",
    settings: { mix: 45, carrierHz: 90, ring: 80, bandpass: 15, bandpassHz: 1600, crush: 10, drive: 10 },
  },
  {
    id: "retro-sci-fi",
    name: "Retro sci-fi",
    blurb: "Narrow bandpass and crush, light ring — vintage movie machine.",
    settings: { mix: 90, carrierHz: 120, ring: 45, bandpass: 85, bandpassHz: 1000, crush: 35, drive: 25 },
  },
  {
    id: "intercom",
    name: "Intercom",
    blurb: "Barely any ring, strong tin-can bandpass — door-speaker voice.",
    settings: { mix: 100, carrierHz: 60, ring: 10, bandpass: 95, bandpassHz: 1400, crush: 20, drive: 30 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeRobotVoice(
  settings: Partial<RobotVoiceSettings>,
): RobotVoiceSettings {
  const d = ROBOT_VOICE_DEFAULTS;
  const pct = (v: number | undefined, fb: number) => Math.round(clamp(v ?? fb, 0, 100, fb));
  return {
    mix: pct(settings.mix, d.mix),
    carrierHz: Math.round(clamp(settings.carrierHz ?? d.carrierHz, 30, 200, d.carrierHz)),
    ring: pct(settings.ring, d.ring),
    bandpass: pct(settings.bandpass, d.bandpass),
    bandpassHz: Math.round(clamp(settings.bandpassHz ?? d.bandpassHz, 400, 3000, d.bandpassHz)),
    crush: pct(settings.crush, d.crush),
    drive: pct(settings.drive, d.drive),
  };
}

export function matchingRobotVoicePreset(
  settings: RobotVoiceSettings,
): RobotVoicePreset | null {
  const clean = sanitizeRobotVoice(settings);
  return (
    ROBOT_VOICE_PRESETS.find((p) => {
      const s = sanitizeRobotVoice(p.settings);
      return (Object.keys(clean) as (keyof RobotVoiceSettings)[]).every(
        (k) => s[k] === clean[k],
      );
    }) ?? null
  );
}

/** RBJ bandpass (constant 0 dB peak gain). */
function bandpassCoeffs(freq: number, q: number, sampleRate: number) {
  const w = (2 * Math.PI * freq) / sampleRate;
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * Math.cos(w)) / a0,
    a2: (1 - alpha) / a0,
  };
}

function renderChannel(
  ch: Float32Array,
  sampleRate: number,
  s: RobotVoiceSettings,
): Float32Array {
  const out = new Float32Array(ch.length);
  const bp = bandpassCoeffs(s.bandpassHz, 0.9, sampleRate);
  const ringAmt = s.ring / 100;
  const bpAmt = s.bandpass / 100;
  // Crush: bits 16 -> 4 and hold 1 -> 24 samples as amount rises.
  const levels = Math.pow(2, 16 - (s.crush / 100) * 12);
  const hold = 1 + Math.round((s.crush / 100) * 23);
  const driveGain = 1 + (s.drive / 100) * 7;
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  let held = 0;
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i]!;
    // Ring modulation: multiply by carrier sine, blended by amount.
    const carrier = Math.sin((2 * Math.PI * s.carrierHz * i) / sampleRate);
    let wet = x * (1 - ringAmt + ringAmt * carrier * 1.6);
    // Bandpass blend.
    const filtered = bp.b0 * wet + bp.b1 * x1 + bp.b2 * x2 - bp.a1 * y1 - bp.a2 * y2;
    x2 = x1;
    x1 = wet;
    y2 = y1;
    y1 = filtered;
    wet = wet * (1 - bpAmt) + filtered * bpAmt * 1.8;
    // Bitcrush-lite: quantize + sample-and-hold.
    if (s.crush > 0) {
      if (i % hold === 0) held = Math.round(wet * levels) / levels;
      wet = held;
    }
    // Drive.
    if (s.drive > 0) wet = Math.tanh(wet * driveGain) / Math.tanh(driveGain * 0.7);
    const mix = s.mix / 100;
    out[i] = x * (1 - mix) + wet * mix;
  }
  return out;
}

/**
 * Render robot voice. Channel count preserved; mix 0 returns
 * an exact copy, no limiter. Otherwise -1 dB limiter.
 */
export function renderRobotVoice(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<RobotVoiceSettings>,
): Float32Array[] {
  const clean = sanitizeRobotVoice(settings);
  const left = channels[0] ?? new Float32Array(0);
  if (left.length === 0 || clean.mix === 0) return channels.map((c) => c.slice());
  return applyLimiter(
    channels.map((ch) => renderChannel(ch, sampleRate, clean)),
    sampleRate,
  );
}

export function robotVoiceLabel(settings: RobotVoiceSettings): string {
  const preset = matchingRobotVoicePreset(settings);
  return `Robot voice · ${preset ? preset.name : "Custom"}`;
}

export function robotVoiceFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-robot-voice.${ext}`;
}

export function robotVoiceSummary(settings: RobotVoiceSettings): string {
  const clean = sanitizeRobotVoice(settings);
  if (clean.mix === 0) return "Mix 0% — this renders the original unchanged.";
  const preset = matchingRobotVoicePreset(clean);
  const name = preset ? `${preset.name} preset` : "Custom";
  return `${name}: ${clean.mix}% wet, ${clean.ring}% ring modulation at ${clean.carrierHz} Hz, ${clean.bandpass}% bandpass around ${clean.bandpassHz} Hz, ${clean.crush}% crush, ${clean.drive}% drive. High ring mix eats intelligibility — back it off if words disappear.`;
}
