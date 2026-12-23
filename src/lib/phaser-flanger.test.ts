import { describe, expect, it } from "vitest";
import {
  PHASER_FLANGER_DEFAULTS,
  PHASER_FLANGER_PRESETS,
  matchingPhaserFlangerPreset,
  phaserFlangerLabel,
  phaserFlangerSummary,
  renderPhaserFlanger,
  sanitizePhaserFlanger,
} from "./phaser-flanger";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";

const SR = 44100;

function sine(freq: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

function rms(channel: Float32Array, from = 0, to = channel.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += channel[i]! * channel[i]!;
  return Math.sqrt(sum / Math.max(1, to - from));
}

describe("phaser & flanger maker", () => {
  it("mix 0 is exact identity in both modes, shape kept", () => {
    const dry = sine(440, 0.5);
    for (const mode of ["flanger", "phaser"] as const) {
      const out = renderPhaserFlanger([dry], SR, { ...PHASER_FLANGER_DEFAULTS, mode, mix: 0 });
      expect(out).toHaveLength(1);
      expect(out[0]).toEqual(dry);
      expect(out[0]).not.toBe(dry);
    }
  });

  it("flanger comb notches a tone at the fixed-delay null", () => {
    // Depth 0 pins the delay at 0.1 ms, whose first comb null
    // sits at 1 / (2 × 0.0001) = 5 kHz. At 50% mix the 5 kHz
    // tone should nearly cancel; a 1 kHz tone should not.
    const settings = {
      mode: "flanger" as const,
      rateHz: 0.25,
      depth: 0,
      feedback: 0,
      mix: 0.5,
      stages: 6,
    };
    const nulled = renderPhaserFlanger([sine(5000, 0.5)], SR, settings)[0]!;
    const passed = renderPhaserFlanger([sine(1000, 0.5)], SR, settings)[0]!;
    const settle = Math.round(0.1 * SR);
    expect(rms(nulled, settle)).toBeLessThan(rms(sine(5000, 0.5), settle) * 0.25);
    expect(rms(passed, settle)).toBeGreaterThan(rms(sine(1000, 0.5), settle) * 0.7);
  });

  it("phaser notch sweep modulates a steady tone over time", () => {
    // An allpass cascade alone keeps magnitude flat; mixed with
    // dry, the sweeping phase creates notches that pass through
    // the tone, so windowed RMS breathes instead of staying put.
    const dry = sine(800, 4);
    const [wet] = renderPhaserFlanger([dry], SR, {
      mode: "phaser",
      rateHz: 0.5,
      depth: 1,
      feedback: 0.3,
      mix: 0.5,
      stages: 6,
    });
    const window = Math.round(0.1 * SR);
    const levels: number[] = [];
    for (let start = window; start + window <= wet!.length; start += window) {
      levels.push(rms(wet!, start, start + window));
    }
    const ratio = Math.max(...levels) / Math.min(...levels);
    expect(ratio).toBeGreaterThan(1.5);
    // The dry tone's windows are all but identical by contrast.
    const dryLevels: number[] = [];
    for (let start = window; start + window <= dry.length; start += window) {
      dryLevels.push(rms(dry, start, start + window));
    }
    expect(Math.max(...dryLevels) / Math.min(...dryLevels)).toBeLessThan(1.05);
  });

  it("limiter ceiling holds at extreme settings in both modes", () => {
    const loud = sine(220, 1, 1);
    for (const mode of ["flanger", "phaser"] as const) {
      const out = renderPhaserFlanger([loud, loud], SR, {
        mode,
        rateHz: 8,
        depth: 1,
        feedback: 0.85,
        mix: 0.8,
        stages: 8,
      });
      const ceiling = Math.pow(10, -1 / 20) + 1e-4;
      for (const channel of out) {
        let peak = 0;
        for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
        expect(peak).toBeLessThanOrEqual(ceiling);
      }
    }
  });

  it("presets sanitize, clamp junk and label", () => {
    expect(PHASER_FLANGER_PRESETS.map((p) => p.name)).toEqual([
      "Jet flanger",
      "Slow phaser",
      "Funk phaser",
      "Underwater",
    ]);
    for (const preset of PHASER_FLANGER_PRESETS) {
      expect(matchingPhaserFlangerPreset(preset.settings)?.id).toBe(preset.id);
      expect(phaserFlangerLabel(preset.settings)).toBe(`Phaser/Flanger · ${preset.name}`);
    }
    const junk = sanitizePhaserFlanger({
      mode: "phaser",
      rateHz: 99,
      depth: -1,
      feedback: 2,
      mix: Number.NaN,
      stages: 5,
    });
    expect(junk).toEqual({
      mode: "phaser",
      rateHz: 8,
      depth: 0,
      feedback: 0.85,
      mix: PHASER_FLANGER_DEFAULTS.mix,
      stages: 6,
    });
    expect(sanitizePhaserFlanger({ stages: 4 }).stages).toBe(4);
    expect(sanitizePhaserFlanger({ stages: 8 }).stages).toBe(8);
    expect(phaserFlangerLabel({ ...PHASER_FLANGER_DEFAULTS, rateHz: 1.23 })).toBe(
      "Phaser/Flanger · Custom",
    );
    expect(phaserFlangerSummary({ ...PHASER_FLANGER_DEFAULTS, mix: 0 })).toMatch(/unchanged/);
    expect(phaserFlangerSummary(PHASER_FLANGER_DEFAULTS)).toMatch(/Jet flanger/);
  });

  it("is registered in the tool finder", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "phaser-flanger");
    expect(tool?.slug).toBe("phaser-flanger");
    expect(tool?.category).toBe("Effects");
    expect(searchTools("jet flanger")[0]?.id).toBe("phaser-flanger");
    expect(searchTools("funk phaser")[0]?.id).toBe("phaser-flanger");
  });
});
