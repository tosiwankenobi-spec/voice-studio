import { describe, expect, it } from "vitest";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";
import {
  STUTTER_PRESETS,
  matchingStutterPreset,
  planStutterSlices,
  renderStutterGlitch,
  sanitizeStutter,
  stutterLabel,
  stutterSliceSeconds,
} from "./stutter-glitch";

const SR = 44100;

function noisy(seconds: number, amp = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  let a = 1234567;
  for (let i = 0; i < out.length; i++) {
    a = (a * 1103515245 + 12345) % 2147483648;
    out[i] = amp * (a / 1073741824 - 1);
  }
  return out;
}

describe("stutter & glitch maker", () => {
  it("density 0 and wet 0 are exact identity", () => {
    const dry = noisy(2);
    for (const settings of [{ density: 0 }, { wet: 0 }]) {
      const [l] = renderStutterGlitch([dry], SR, settings);
      expect(l!.length).toBe(dry.length);
      expect(Array.from(l!)).toEqual(Array.from(dry));
    }
  });

  it("same seed renders identical, different seed differs", () => {
    const dry = noisy(3);
    const a = renderStutterGlitch([dry], SR, { seed: 42, density: 60 });
    const b = renderStutterGlitch([dry], SR, { seed: 42, density: 60 });
    const c = renderStutterGlitch([dry], SR, { seed: 43, density: 60 });
    expect(Array.from(a[0]!)).toEqual(Array.from(b[0]!));
    expect(Array.from(a[0]!)).not.toEqual(Array.from(c[0]!));
  });

  it("slice timing math at BPM and ms", () => {
    expect(stutterSliceSeconds({ mode: "bpm", bpm: 120, division: 16 })).toBeCloseTo(0.125, 6);
    expect(stutterSliceSeconds({ mode: "bpm", bpm: 60, division: 4 })).toBeCloseTo(1, 6);
    expect(stutterSliceSeconds({ mode: "bpm", bpm: 180, division: 32 })).toBeCloseTo(1 / 24, 6);
    expect(stutterSliceSeconds({ mode: "ms", sliceMs: 250 })).toBeCloseTo(0.25, 6);
  });

  it("plan repeats captured slices 1-3 times at full density", () => {
    const plan = planStutterSlices(40, { density: 100, seed: 7 });
    expect(plan[0]).toEqual({ sourceSlice: 0, repeatIndex: 0 });
    expect(plan[1]!.sourceSlice).toBe(0);
    expect(plan[1]!.repeatIndex).toBe(1);
    const repeats = plan.filter((p) => p.repeatIndex > 0);
    expect(repeats.length).toBeGreaterThan(10);
    for (const p of repeats) expect(p.repeatIndex).toBeLessThanOrEqual(3);
    const none = planStutterSlices(10, { density: 0, seed: 7 });
    expect(none.every((p, i) => p.sourceSlice === i && p.repeatIndex === 0)).toBe(true);
  });

  it("limiter ceiling respected on hot input, stereo out, same length", () => {
    const hot = noisy(2, 0.99);
    const [l, r] = renderStutterGlitch([hot, hot], SR, {
      density: 90,
      wet: 100,
      pitchDrop: 7,
      reverseRepeats: true,
      pingPong: true,
      seed: 9,
    });
    expect(l!.length).toBe(hot.length);
    let peak = 0;
    for (const ch of [l!, r!]) for (const v of ch) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-4);
  });

  it("gate silences the tail of each slice", () => {
    const dry = new Float32Array(SR).fill(0.4);
    const [l] = renderStutterGlitch([dry], SR, {
      mode: "ms",
      sliceMs: 100,
      density: 50,
      gate: 50,
      wet: 100,
      seed: 3,
    });
    // Second half of the first 100 ms slice is gated off.
    const sliceLen = Math.round(0.1 * SR);
    expect(Math.abs(l![Math.floor(sliceLen * 0.75)]!)).toBeLessThan(0.01);
    expect(Math.abs(l![Math.floor(sliceLen * 0.25)]!)).toBeGreaterThan(0.1);
  });

  it("sanitize clamps junk, presets match ignoring seed, label", () => {
    expect(
      sanitizeStutter({ bpm: 999, division: 7 as never, density: -5, seed: Number.NaN }),
    ).toMatchObject({ bpm: 180, division: 16, density: 0, seed: 1 });
    for (const preset of STUTTER_PRESETS) {
      expect(matchingStutterPreset({ ...preset.settings, seed: 123 })?.id).toBe(preset.id);
    }
    expect(stutterLabel({ ...STUTTER_PRESETS[0]!.settings, seed: 5 })).toBe(
      "Stutter · Vocal chop",
    );
  });

  it("registration: tool finder + landing page", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "stutter-glitch");
    expect(tool?.slug).toBe("stutter-glitch");
    expect(TOOL_PAGES["stutter-glitch"]).toBeDefined();
  });
});
