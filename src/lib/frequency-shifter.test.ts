import { describe, expect, it } from "vitest";
import {
  FREQ_SHIFT_DEFAULTS,
  FREQ_SHIFT_PRESETS,
  freqShiftFileName,
  freqShiftLabel,
  freqShiftSummary,
  matchingFreqShiftPreset,
  renderFrequencyShifter,
  sanitizeFreqShift,
} from "./frequency-shifter";
import { toolById } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 48000;
const sine = (hz: number, seconds = 1, amp = 0.5) => {
  const n = Math.round(SR * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
};
const binMag = (x: Float32Array, hz: number) => {
  let re = 0;
  let im = 0;
  const a = Math.floor(x.length * 0.25);
  const b = Math.floor(x.length * 0.75);
  for (let i = a; i < b; i++) {
    const p = (2 * Math.PI * hz * i) / SR;
    re += x[i]! * Math.cos(p);
    im -= x[i]! * Math.sin(p);
  }
  return Math.hypot(re, im) / (b - a);
};

describe("frequency shifter maker", () => {
  it("mix 0 and shift 0 are exact identity; empty input safe", () => {
    const src = [sine(440, 0.2)];
    expect(renderFrequencyShifter(src, SR, { mix: 0 })[0]).toEqual(src[0]);
    expect(renderFrequencyShifter(src, SR, { shift: 0, mix: 100 })[0]).toEqual(src[0]);
    expect(renderFrequencyShifter([], SR, FREQ_SHIFT_DEFAULTS)).toEqual([]);
  });

  it("positive shift moves a tone up by exactly the shift Hz", () => {
    const [out] = renderFrequencyShifter([sine(1000)], SR, { shift: 200, mix: 100 });
    expect(binMag(out!, 1200)).toBeGreaterThan(0.15);
    expect(binMag(out!, 1200)).toBeGreaterThan(binMag(out!, 800) * 5);
    expect(binMag(out!, 1000)).toBeLessThan(0.02);
    expect(out!.length).toBe(SR);
  });

  it("negative shift moves a tone down", () => {
    const [out] = renderFrequencyShifter([sine(1000)], SR, { shift: -200, mix: 100 });
    expect(binMag(out!, 800)).toBeGreaterThan(0.15);
    expect(binMag(out!, 800)).toBeGreaterThan(binMag(out!, 1200) * 5);
  });

  it("shifts every harmonic by the same Hz, not a ratio (inharmonic)", () => {
    const src = sine(500);
    const harm = sine(1000);
    for (let i = 0; i < src.length; i++) src[i] = src[i]! + harm[i]!;
    const [out] = renderFrequencyShifter([src], SR, { shift: 100, mix: 100 });
    // 500->600 and 1000->1100 (pitch shift would give 600/1200).
    expect(binMag(out!, 600)).toBeGreaterThan(0.1);
    expect(binMag(out!, 1100)).toBeGreaterThan(0.1);
    expect(binMag(out!, 1200)).toBeLessThan(0.03);
  });

  it("partial mix keeps dry signal", () => {
    const [out] = renderFrequencyShifter([sine(1000)], SR, { shift: 200, mix: 50 });
    expect(binMag(out!, 1000)).toBeGreaterThan(0.08);
    expect(binMag(out!, 1200)).toBeGreaterThan(0.08);
  });

  it("limiter keeps peak at or under -1 dB", () => {
    const [out] = renderFrequencyShifter([sine(440, 0.5, 1)], SR, {
      shift: 300,
      mix: 100,
    });
    const peak = Math.max(...Array.from(out!, Math.abs));
    expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
  });

  it("presets, sanitize, labels, summary", () => {
    expect(FREQ_SHIFT_PRESETS.map((p) => p.name)).toEqual([
      "Subtle detune-ish",
      "Barbershop phaser-ish",
      "Alien",
      "Deep shift",
    ]);
    expect(sanitizeFreqShift({ shift: 9999, mix: -5 })).toEqual({ shift: 500, mix: 0 });
    expect(sanitizeFreqShift({ shift: Number.NaN })).toEqual(FREQ_SHIFT_DEFAULTS);
    expect(matchingFreqShiftPreset(FREQ_SHIFT_DEFAULTS)?.id).toBe("alien");
    expect(freqShiftLabel(FREQ_SHIFT_DEFAULTS)).toBe("Freq shift · Alien");
    expect(freqShiftLabel({ shift: 42, mix: 42 })).toBe("Freq shift · Custom");
    expect(freqShiftFileName("take 1.wav", "mp3")).toBe("take 1-freq-shift.mp3");
    expect(freqShiftSummary(FREQ_SHIFT_DEFAULTS)).toContain("Not pitch shifting");
    expect(freqShiftSummary({ shift: 0, mix: 80 })).toContain("unchanged");
  });

  it("registered in tool finder and tool pages", () => {
    const tool = toolById("frequency-shifter");
    expect(tool?.slug).toBe("frequency-shifter");
    expect(tool?.category).toBe("Effects");
    expect(TOOL_PAGES["frequency-shifter"]?.heading).toBe("Frequency shifter maker");
  });
});
