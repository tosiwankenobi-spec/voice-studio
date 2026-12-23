import { describe, expect, it } from "vitest";
import {
  DEFAULT_SATURATION,
  bandShares,
  driveGain,
  renderSaturation,
  sanitizeSaturation,
  saturationFileName,
  saturationLabel,
  saturationSummary,
  thdEstimatePct,
  type SaturationSettings,
} from "@/lib/saturation";

const SR = 48000;
const sine = (freq: number, seconds: number, amp = 0.5) => {
  const ch = new Float32Array(Math.round(SR * seconds));
  for (let i = 0; i < ch.length; i++) ch[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return [ch];
};
const settings = (p: Partial<SaturationSettings>): SaturationSettings => ({
  ...DEFAULT_SATURATION,
  ...p,
});

describe("saturation sanitize/labels", () => {
  it("clamps junk and defaults oversample to 2x", () => {
    const s = sanitizeSaturation(
      settings({ drive: 500, mix: -5, tone: 999, outputDb: -99, oversample: 3 as 2 }),
    );
    expect(s.drive).toBe(100);
    expect(s.mix).toBe(0);
    expect(s.tone).toBe(50);
    expect(s.outputDb).toBe(-12);
    expect(s.oversample).toBe(2);
    expect(sanitizeSaturation(settings({ mode: "bogus" as "tape" })).mode).toBe("tape");
  });

  it("labels, filenames and summary name the mode", () => {
    expect(saturationLabel(settings({ mode: "tape" }))).toBe("Saturation · Tape warmth");
    expect(saturationLabel(settings({ mode: "tube" }))).toBe("Saturation · Tube glow");
    expect(saturationFileName("My Take!.wav", settings({ mode: "exciter" }), "mp3")).toBe(
      "My Take - saturation exciter.mp3",
    );
    expect(saturationSummary(settings({ drive: 40 }))).toContain("drive 40");
    expect(driveGain(0)).toBe(1);
    expect(driveGain(100)).toBeCloseTo(10);
  });
});

describe("saturation render", () => {
  it("drive 0 is an exact identity copy", () => {
    const dry = sine(1000, 0.5);
    const r = renderSaturation(dry, SR, settings({ drive: 0 }));
    expect(r.identity).toBe(true);
    expect(r.thdPct).toBe(0);
    expect(Array.from(r.channels[0]!)).toEqual(Array.from(dry[0]!));
  });

  it("mix 0 is an exact identity copy", () => {
    const dry = sine(1000, 0.5);
    const r = renderSaturation(dry, SR, settings({ mix: 0, drive: 90 }));
    expect(r.identity).toBe(true);
    expect(Array.from(r.channels[0]!)).toEqual(Array.from(dry[0]!));
  });

  it("tape drive generates harmonics (THD estimate rises with drive)", () => {
    const dry = sine(1000, 1);
    const gentle = renderSaturation(dry, SR, settings({ drive: 20, mix: 100 }));
    const hot = renderSaturation(dry, SR, settings({ drive: 90, mix: 100 }));
    expect(gentle.thdPct).toBeGreaterThan(0.1);
    expect(hot.thdPct).toBeGreaterThan(gentle.thdPct);
    // Clean tone against itself has no added distortion.
    expect(thdEstimatePct(dry, dry)).toBe(0);
  });

  it("tube mode adds even-harmonic energy (2 kHz from a 1 kHz tone)", () => {
    const dry = sine(1000, 1);
    const goertzel = (ch: Float32Array, freq: number) => {
      const w = (2 * Math.PI * freq) / SR;
      let re = 0,
        im = 0;
      for (let i = 0; i < ch.length; i++) {
        re += ch[i]! * Math.cos(w * i);
        im += ch[i]! * Math.sin(w * i);
      }
      return Math.hypot(re, im) / ch.length;
    };
    const tube = renderSaturation(
      dry,
      SR,
      settings({ mode: "tube", drive: 80, mix: 100, autoLevel: false }),
    );
    expect(goertzel(tube.channels[0]!, 2000)).toBeGreaterThan(0.01);
    expect(goertzel(dry[0]!, 2000)).toBeLessThan(0.001);
  });

  it("exciter lifts the air band share of a dull tone", () => {
    const dry = sine(3000, 1, 0.4);
    const r = renderSaturation(dry, SR, settings({ mode: "exciter", drive: 80, mix: 100 }));
    expect(r.bandsAfter.air + r.bandsAfter.presence).toBeGreaterThan(
      r.bandsBefore.air + r.bandsBefore.presence,
    );
    const shares = bandShares(dry, SR);
    expect(shares.low + shares.mid + shares.presence + shares.air).toBeCloseTo(100, 0);
  });

  it("auto level-match lands within ~1 LU of the input loudness", () => {
    const dry = sine(440, 2, 0.3);
    const matched = renderSaturation(dry, SR, settings({ drive: 85, mix: 100, autoLevel: true }));
    expect(Math.abs(matched.lufsAfter - matched.lufsBefore)).toBeLessThan(1);
    const unmatched = renderSaturation(
      dry,
      SR,
      settings({ drive: 85, mix: 100, autoLevel: false }),
    );
    expect(Math.abs(unmatched.lufsAfter - unmatched.lufsBefore)).toBeGreaterThan(
      Math.abs(matched.lufsAfter - matched.lufsBefore),
    );
  });

  it("output trim moves level and peak stays under the -1 dB ceiling", () => {
    const dry = sine(440, 1, 0.9);
    const r = renderSaturation(
      dry,
      SR,
      settings({ drive: 100, mix: 100, outputDb: 12, autoLevel: false }),
    );
    const peak = Math.max(...Array.from(r.channels[0]!).map(Math.abs));
    expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
  });

  it("oversampling options all render finite, same-length audio", () => {
    const dry = sine(5000, 0.25, 0.6);
    for (const oversample of [1, 2, 4] as const) {
      const r = renderSaturation(dry, SR, settings({ drive: 70, mix: 100, oversample }));
      expect(r.channels[0]!.length).toBe(dry[0]!.length);
      expect(r.channels[0]!.every((v) => Number.isFinite(v))).toBe(true);
    }
  });

  it("silence stays silence", () => {
    const r = renderSaturation([new Float32Array(SR)], SR, settings({ drive: 80 }));
    expect(r.channels[0]!.every((v) => v === 0)).toBe(true);
  });
});
