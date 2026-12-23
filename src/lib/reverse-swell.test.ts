import { describe, expect, it } from "vitest";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";
import {
  REVERSE_SWELL_PRESETS,
  convolve,
  matchingReverseSwellPreset,
  renderReverseSwell,
  reverseSwellLabel,
  sanitizeReverseSwell,
  swellExtensionSamples,
  swellImpulse,
} from "./reverse-swell";

const SR = 44100;

function energy(ch: Float32Array, fromSec: number, toSec: number): number {
  let sum = 0;
  const from = Math.floor(fromSec * SR);
  const to = Math.min(ch.length, Math.floor(toSec * SR));
  for (let i = from; i < to; i++) sum += ch[i]! * ch[i]!;
  return sum;
}

/** A short clap-like burst at 2s in an otherwise silent 4s clip. */
function clapClip(): Float32Array {
  const out = new Float32Array(4 * SR);
  const start = 2 * SR;
  for (let i = 0; i < SR * 0.05; i++) {
    out[start + i] = 0.8 * Math.sin((2 * Math.PI * 800 * i) / SR) * Math.exp(-i / (SR * 0.01));
  }
  return out;
}

describe("reverse swell", () => {
  it("swell energy lands BEFORE the clap, not after it", () => {
    const dry = clapClip();
    const [l] = renderReverseSwell([dry], SR, { lengthSec: 2, mix: 60, trimLead: false });
    // Dry clap sits at 2s swell + 2s = 4s in the output.
    const before = energy(l!, 2.2, 3.95);
    const after = energy(l!, 4.3, 5.9);
    expect(before).toBeGreaterThan(0.001);
    expect(before).toBeGreaterThan(after * 20);
    // And it rises toward the clap: later swell beats earlier swell.
    expect(energy(l!, 3.4, 3.95)).toBeGreaterThan(energy(l!, 2.2, 2.75));
  });

  it("mix 0 is the dry signal exactly, unextended", () => {
    const dry = clapClip();
    const [l, r] = renderReverseSwell([dry], SR, { lengthSec: 3, mix: 0, trimLead: true });
    expect(l).toEqual(dry);
    expect(r).toEqual(dry);
    expect(swellExtensionSamples({ lengthSec: 3, mix: 0, trimLead: false }, SR)).toBe(0);
  });

  it("output length is input + swell length; trimLead cuts lead silence", () => {
    const dry = clapClip();
    const [l] = renderReverseSwell([dry], SR, { lengthSec: 2, mix: 50, trimLead: false });
    expect(l!.length).toBe(dry.length + 2 * SR);
    const [trimmed] = renderReverseSwell([dry], SR, { lengthSec: 2, mix: 50, trimLead: true });
    expect(trimmed!.length).toBeLessThan(l!.length);
    expect(trimmed!.length).toBeGreaterThan(dry.length);
  });

  it("limiter ceiling holds on a hot clip at full mix", () => {
    const hot = new Float32Array(2 * SR).fill(0.95);
    const [l, r] = renderReverseSwell([hot, hot], SR, {
      lengthSec: 2,
      mix: 100,
      trimLead: false,
    });
    const ceiling = Math.pow(10, -1 / 20) + 1e-4;
    for (const ch of [l!, r!]) {
      let peak = 0;
      for (const v of ch) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeLessThanOrEqual(ceiling);
    }
  });

  it("convolution and impulse behave; channels decorrelate", () => {
    const delta = new Float32Array([0, 0, 1, 0]);
    const ir = new Float32Array([0.5, 0.25]);
    const conv = convolve(delta, ir);
    expect(conv.length).toBe(5);
    [0, 0, 0.5, 0.25, 0].forEach((v, i) => expect(conv[i]).toBeCloseTo(v, 6));
    const a = swellImpulse(SR, 0);
    const b = swellImpulse(SR, 1);
    expect(a).not.toEqual(b);
    let e = 0;
    for (const v of a) e += v * v;
    expect(e).toBeCloseTo(1, 5);
  });

  it("presets sanitize, clamp and label", () => {
    expect(sanitizeReverseSwell({ lengthSec: 99, mix: -5, trimLead: true })).toEqual({
      lengthSec: 6,
      mix: 0,
      trimLead: true,
    });
    expect(sanitizeReverseSwell({ lengthSec: Number.NaN, mix: Number.NaN })).toEqual({
      lengthSec: 2.5,
      mix: 45,
      trimLead: false,
    });
    for (const preset of REVERSE_SWELL_PRESETS) {
      expect(matchingReverseSwellPreset(preset.settings)?.id).toBe(preset.id);
      expect(reverseSwellLabel(preset.settings)).toBe(`Reverse swell · ${preset.name}`);
    }
    expect(reverseSwellLabel({ lengthSec: 3.3, mix: 33, trimLead: false })).toBe(
      "Reverse swell · custom",
    );
  });

  it("registration: tool finder + landing page", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "reverse-swell");
    expect(tool?.slug).toBe("reverse-swell");
    expect(TOOL_PAGES["reverse-swell"]).toBeDefined();
  });
});
