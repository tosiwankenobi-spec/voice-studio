import { describe, expect, it } from "vitest";
import {
  DISTORTION_DEFAULTS,
  DISTORTION_PRESETS,
  distortionLabel,
  distortionShape,
  distortionSummary,
  matchingDistortionPreset,
  renderDistortion,
  sanitizeDistortion,
} from "./distortion-maker";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";

const SR = 44100;

function sine(freq: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

/** Goertzel energy at one frequency. */
function energyAt(channel: Float32Array, freq: number): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < channel.length; i++) {
    const phase = (2 * Math.PI * freq * i) / SR;
    re += channel[i]! * Math.cos(phase);
    im += channel[i]! * Math.sin(phase);
  }
  return Math.sqrt(re * re + im * im) / channel.length;
}

describe("distortion & overdrive maker", () => {
  it("drive 0 is exact identity, shape kept", () => {
    const dry = sine(440, 0.5);
    const out = renderDistortion([dry], SR, { ...DISTORTION_DEFAULTS, drive: 0 });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(dry);
    expect(out[0]).not.toBe(dry);
    const stereo = renderDistortion([dry, dry], SR, {
      ...DISTORTION_DEFAULTS,
      mix: 0,
    });
    expect(stereo[0]).toEqual(dry);
    expect(stereo[1]).toEqual(dry);
  });

  it("drive adds harmonics that were not in the dry sine", () => {
    const dry = sine(220, 1);
    const [wet] = renderDistortion([dry], SR, {
      ...DISTORTION_DEFAULTS,
      drive: 70,
      mix: 100,
      tone: 0,
    });
    // Third harmonic (660 Hz) is essentially absent dry, clear wet.
    expect(energyAt(dry, 660)).toBeLessThan(0.001);
    expect(energyAt(wet!, 660)).toBeGreaterThan(0.01);
    // Fundamental survives.
    expect(energyAt(wet!, 220)).toBeGreaterThan(0.1);
  });

  it("fuzz hard-clips toward a square wave", () => {
    const dry = sine(220, 0.5, 0.9);
    const [wet] = renderDistortion([dry], SR, {
      character: "fuzz",
      drive: 100,
      tone: 0,
      mix: 100,
      bits: 16,
      downsample: 1,
    });
    // Square-ish: most samples near the ceiling magnitude.
    let near = 0;
    for (const v of wet!) if (Math.abs(v) > 0.7) near++;
    expect(near / wet!.length).toBeGreaterThan(0.5);
  });

  it("bit-crush quantizes to few levels and holds samples", () => {
    const dry = sine(220, 0.5);
    const preset = DISTORTION_PRESETS.find((p) => p.id === "bit-crush-ish")!;
    const [wet] = renderDistortion([dry], SR, { ...preset.settings, mix: 100 });
    const levels = new Set([...wet!].map((v) => v.toFixed(4)));
    expect(levels.size).toBeLessThan(200);
    // Downsample hold: runs of equal neighbours exist.
    let held = 0;
    for (let i = 1; i < wet!.length; i++) if (wet![i] === wet![i - 1]) held++;
    expect(held).toBeGreaterThan(wet!.length * 0.3);
  });

  it("limiter ceiling holds at extreme drive", () => {
    const dry = sine(110, 0.5, 1);
    for (const preset of DISTORTION_PRESETS) {
      const [wet] = renderDistortion([dry], SR, {
        ...preset.settings,
        drive: 100,
        mix: 100,
        tone: 50,
      });
      let peak = 0;
      for (const v of wet!) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-4);
    }
  });

  it("shape is monotonic and bounded", () => {
    for (const character of ["overdrive", "tube", "fuzz", "crush"] as const) {
      let prev = -Infinity;
      for (let x = -1; x <= 1; x += 0.05) {
        const y = distortionShape(character, x, 0.8);
        expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
        expect(Math.abs(y)).toBeLessThanOrEqual(1.2);
        prev = y;
      }
    }
  });

  it("presets, sanitize and labels", () => {
    expect(DISTORTION_PRESETS.map((p) => p.name)).toEqual([
      "Warm overdrive",
      "Tube-ish",
      "Fuzz",
      "Bit-crush-ish",
    ]);
    for (const preset of DISTORTION_PRESETS) {
      expect(matchingDistortionPreset(preset.settings)?.id).toBe(preset.id);
      expect(distortionLabel(preset.settings)).toBe(
        `Distortion · ${preset.name}`,
      );
    }
    expect(distortionLabel({ ...DISTORTION_DEFAULTS, drive: 41 })).toBe(
      "Distortion · Custom",
    );
    const clean = sanitizeDistortion({
      drive: 999,
      tone: -999,
      bits: 1,
      downsample: 999,
    });
    expect(clean.drive).toBe(100);
    expect(clean.tone).toBe(-50);
    expect(clean.bits).toBe(2);
    expect(clean.downsample).toBe(32);
    expect(distortionSummary({ ...DISTORTION_DEFAULTS, drive: 0 })).toContain(
      "unchanged",
    );
    expect(distortionSummary(DISTORTION_DEFAULTS)).toContain("not a modelled amp");
  });

  it("registered as the 67th Studio Sound tool", () => {
    expect(STUDIO_TOOLS).toHaveLength(73);
    const tool = STUDIO_TOOLS.find((t) => t.id === "distortion-maker");
    expect(tool?.slug).toBe("distortion-maker");
    expect(tool?.category).toBe("Effects");
    expect(searchTools("fuzz")[0]?.id).toBe("distortion-maker");
    expect(searchTools("bit crush")[0]?.id).toBe("distortion-maker");
  });
});
