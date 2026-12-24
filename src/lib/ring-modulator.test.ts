import { describe, expect, it } from "vitest";
import {
  RING_DEFAULTS,
  RING_PRESETS,
  matchingRingPreset,
  renderRingModulator,
  ringCarrier,
  ringFileName,
  ringHzToSlider,
  ringLabel,
  ringSliderToHz,
  ringSummary,
  sanitizeRing,
} from "./ring-modulator";
import { toolById } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 48000;
const sine = (hz: number, seconds = 1, amp = 0.5) => {
  const n = Math.round(SR * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
};
/** Single-bin DFT magnitude at hz. */
const binMag = (x: Float32Array, hz: number) => {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    const a = (2 * Math.PI * hz * i) / SR;
    re += x[i]! * Math.cos(a);
    im -= x[i]! * Math.sin(a);
  }
  return Math.hypot(re, im) / x.length;
};

describe("ring modulator maker", () => {
  it("mix 0 is exact identity and empty input is safe", () => {
    const src = [sine(440, 0.2)];
    const out = renderRingModulator(src, SR, { mix: 0 });
    expect(out[0]).toEqual(src[0]);
    expect(out[0]).not.toBe(src[0]);
    expect(renderRingModulator([], SR, RING_DEFAULTS)).toEqual([]);
  });

  it("creates sum/difference sidebands and removes the carrier pitch at full mix", () => {
    const [out] = renderRingModulator([sine(1000)], SR, {
      wave: "sine",
      frequency: 300,
      mix: 100,
    });
    // 1000 ± 300 = 700 and 1300; original 1000 largely gone.
    expect(binMag(out!, 700)).toBeGreaterThan(0.08);
    expect(binMag(out!, 1300)).toBeGreaterThan(0.08);
    expect(binMag(out!, 1000)).toBeLessThan(0.01);
    expect(out!.length).toBe(SR);
  });

  it("partial mix keeps some original pitch", () => {
    const [out] = renderRingModulator([sine(1000)], SR, {
      wave: "sine",
      frequency: 300,
      mix: 50,
    });
    expect(binMag(out!, 1000)).toBeGreaterThan(0.08);
    expect(binMag(out!, 700)).toBeGreaterThan(0.03);
  });

  it("triangle carrier is bounded and adds odd-harmonic sidebands", () => {
    for (let p = 0; p < 1; p += 0.01)
      expect(Math.abs(ringCarrier("triangle", p))).toBeLessThanOrEqual(1);
    const [out] = renderRingModulator([sine(1000)], SR, {
      wave: "triangle",
      frequency: 300,
      mix: 100,
    });
    // 3rd carrier harmonic: 1000 ± 900 = 100 and 1900.
    expect(binMag(out!, 1900)).toBeGreaterThan(0.01);
  });

  it("low carrier pulses the level (tremolo-ish)", () => {
    const src = sine(500, 1, 0.8);
    const [out] = renderRingModulator([src], SR, { wave: "sine", frequency: 6, mix: 100 });
    const win = Math.floor(SR / 48);
    const rms = (x: Float32Array, from: number) =>
      Math.sqrt(x.slice(from, from + win).reduce((a, v) => a + v * v, 0) / win);
    // 6 Hz carrier: windows near carrier peaks are loud,
    // windows near nulls quiet — spread proves pulsing.
    const levels = Array.from({ length: 24 }, (_, k) => rms(out!, k * win));
    expect(Math.max(...levels)).toBeGreaterThan(Math.min(...levels) + 0.1);
  });

  it("limiter keeps peaks at or below -1 dB", () => {
    const loud = [sine(440, 0.5, 1), sine(440, 0.5, 1)];
    const out = renderRingModulator(loud, SR, { wave: "triangle", frequency: 220, mix: 100 });
    for (const c of out) for (const v of c) expect(Math.abs(v)).toBeLessThanOrEqual(0.8913);
  });

  it("presets, sanitize, labels and log slider round-trip", () => {
    expect(RING_PRESETS.map((p) => p.name)).toEqual([
      "Dalek-ish",
      "Robot bell",
      "Metallic",
      "Tremolo-ish low",
    ]);
    expect(matchingRingPreset(RING_DEFAULTS)?.id).toBe("dalek-ish");
    expect(ringLabel(RING_DEFAULTS)).toBe("Ring mod · Dalek-ish");
    expect(ringLabel({ wave: "sine", frequency: 123, mix: 40 })).toBe("Ring mod · Custom");
    expect(sanitizeRing({ frequency: 99999, mix: -5 }).frequency).toBe(2000);
    expect(sanitizeRing({ frequency: 0 }).frequency).toBe(1);
    expect(sanitizeRing({ wave: "square" as never }).wave).toBe("sine");
    expect(ringSummary({ ...RING_DEFAULTS, mix: 0 })).toContain("unchanged");
    expect(ringSummary(RING_DEFAULTS)).toContain("not the BBC effect");
    expect(ringFileName("voice.wav", "mp3")).toBe("voice-ring-mod.mp3");
    expect(ringSliderToHz(0)).toBeCloseTo(1);
    expect(ringSliderToHz(100)).toBeCloseTo(2000);
    expect(ringHzToSlider(ringSliderToHz(42))).toBeCloseTo(42, 5);
  });

  it("is registered in the finder and landing pages", () => {
    const tool = toolById("ring-modulator");
    expect(tool?.slug).toBe("ring-modulator");
    expect(tool?.category).toBe("Effects");
    expect(TOOL_PAGES["ring-modulator"]?.heading).toContain("Ring modulator");
  });
});
