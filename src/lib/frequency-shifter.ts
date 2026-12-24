import { applyLimiter } from "@/lib/enhance";

/**
 * Frequency shifter maker (Studio Sound) — single-sideband
 * shift: every frequency moves by the same number of Hz
 * (not a ratio), via a Hilbert-transform FIR approximation.
 *
 * Honest limits: this is NOT pitch shifting — harmonics
 * stop being harmonics, so voices go inharmonic/alien and
 * chords smear. The Hilbert FIR is an approximation, so a
 * little of the opposite sideband leaks through, mostly at
 * very low frequencies. Mix 0 or shift 0 is exact identity.
 * Free, browser-local.
 */

export type FreqShiftSettings = {
  /** Shift in Hz, -500..+500. */
  shift: number;
  /** Wet blend 0–100. */
  mix: number;
};

export const FREQ_SHIFT_DEFAULTS: FreqShiftSettings = { shift: 120, mix: 80 };

export type FreqShiftPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: FreqShiftSettings;
};

export const FREQ_SHIFT_PRESETS: FreqShiftPreset[] = [
  {
    id: "subtle-detune-ish",
    name: "Subtle detune-ish",
    blurb: "+6 Hz at partial mix: slow beating against the dry signal, chorus-adjacent.",
    settings: { shift: 6, mix: 50 },
  },
  {
    id: "barbershop-phaser-ish",
    name: "Barbershop phaser-ish",
    blurb: "+18 Hz blended half-wet: the classic frequency-shifter phaser swirl, no LFO.",
    settings: { shift: 18, mix: 50 },
  },
  {
    id: "alien",
    name: "Alien",
    blurb: "+120 Hz mostly wet: harmonics slide off the grid, voices turn otherworldly.",
    settings: { ...FREQ_SHIFT_DEFAULTS },
  },
  {
    id: "deep-shift",
    name: "Deep shift",
    blurb: "-250 Hz: everything drops by a fixed amount, lows fold into rumble.",
    settings: { shift: -250, mix: 85 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export const FREQ_SHIFT_MIN_HZ = -500;
export const FREQ_SHIFT_MAX_HZ = 500;

export function sanitizeFreqShift(settings: Partial<FreqShiftSettings>): FreqShiftSettings {
  const d = FREQ_SHIFT_DEFAULTS;
  return {
    shift: Math.round(
      clamp(settings.shift ?? d.shift, FREQ_SHIFT_MIN_HZ, FREQ_SHIFT_MAX_HZ, d.shift),
    ),
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 100, d.mix)),
  };
}

export function matchingFreqShiftPreset(
  settings: FreqShiftSettings,
): FreqShiftPreset | null {
  const clean = sanitizeFreqShift(settings);
  return (
    FREQ_SHIFT_PRESETS.find((p) => {
      const s = sanitizeFreqShift(p.settings);
      return s.shift === clean.shift && s.mix === clean.mix;
    }) ?? null
  );
}

/**
 * Hilbert FIR taps (odd offsets only, Hann-windowed).
 * Returns [offset, coefficient] pairs relative to centre;
 * the dry path is delayed by the same centre amount.
 */
export const HILBERT_TAPS = 63;
export function hilbertCoefficients(): Array<[number, number]> {
  const half = (HILBERT_TAPS - 1) / 2;
  const out: Array<[number, number]> = [];
  for (let n = -half; n <= half; n++) {
    if (n === 0 || n % 2 === 0) continue;
    const window = 0.5 + 0.5 * Math.cos((Math.PI * n) / half);
    out.push([n, (2 / (Math.PI * n)) * window]);
  }
  return out;
}

/**
 * Render single-sideband frequency shift.
 * y = x·cos(2πft) + H{x}·sin(2πft) shifts up by f
 * (negative f shifts down). Mix 0 or shift 0 = exact copy.
 * -1 dB limiter; same length out as in.
 */
export function renderFrequencyShifter(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<FreqShiftSettings>,
): Float32Array[] {
  const s = sanitizeFreqShift(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0 || s.shift === 0)
    return channels.map((c) => c.slice());

  const coeffs = hilbertCoefficients();
  const wetGain = s.mix / 100;
  const omega = (2 * Math.PI * s.shift) / sampleRate;
  const out = channels.map((channel) => {
    const rendered = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let quad = 0;
      for (const [offset, coef] of coeffs) {
        const j = i + offset;
        if (j >= 0 && j < n) quad += coef * channel[j]!;
      }
      const phase = omega * i;
      const wet = channel[i]! * Math.cos(phase) + quad * Math.sin(phase);
      rendered[i] = channel[i]! * (1 - wetGain) + wet * wetGain;
    }
    return rendered;
  });
  return applyLimiter(out, sampleRate);
}

export function freqShiftLabel(settings: FreqShiftSettings): string {
  const preset = matchingFreqShiftPreset(settings);
  return `Freq shift · ${preset ? preset.name : "Custom"}`;
}

export function freqShiftFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-freq-shift.${ext}`;
}

export function freqShiftSummary(settings: FreqShiftSettings): string {
  const s = sanitizeFreqShift(settings);
  if (s.mix <= 0 || s.shift === 0)
    return "Shift or mix at zero — this renders the original unchanged.";
  const preset = matchingFreqShiftPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const sign = s.shift > 0 ? "+" : "";
  return `${name}: every frequency moved ${sign}${s.shift} Hz, ${s.mix}% mix. Not pitch shifting — harmonics go inharmonic, so expect alien, not higher-or-lower.`;
}
