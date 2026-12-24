import { describe, expect, it } from "vitest";
import {
  SPRING_DEFAULTS,
  SPRING_PRESETS,
  matchingSpringPreset,
  renderSpring,
  sanitizeSpring,
  springAllpassCoeff,
  springFeedback,
  springFileName,
  springLabel,
  springSummary,
  springTailSeconds,
} from "./spring-reverb";
import { toolById } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 48000;
const impulse = (seconds = 1, amp = 0.5) => {
  const out = new Float32Array(Math.round(SR * seconds));
  out[0] = amp;
  return out;
};
const energy = (x: Float32Array, fromSec: number, toSec: number) => {
  let e = 0;
  for (let i = Math.round(fromSec * SR); i < Math.min(x.length, Math.round(toSec * SR)); i++)
    e += x[i]! ** 2;
  return e;
};

describe("spring reverb maker", () => {
  it("mix 0 is exact identity; empty input safe", () => {
    const src = [impulse(0.2)];
    expect(renderSpring(src, SR, { mix: 0 })[0]).toEqual(src[0]);
    expect(renderSpring([], SR, SPRING_DEFAULTS)).toEqual([]);
  });

  it("tank rings after the impulse and decays over time", () => {
    const [out] = renderSpring([impulse(2)], SR, {
      decay: 70,
      tone: 20,
      drip: 70,
      mix: 100,
      extendTail: false,
    });
    const early = energy(out!, 0.05, 0.4);
    const late = energy(out!, 1.2, 1.8);
    expect(early).toBeGreaterThan(0.001);
    expect(late).toBeGreaterThan(0);
    expect(late).toBeLessThan(early);
  });

  it("higher decay rings longer (tail + late energy)", () => {
    expect(springFeedback(100)).toBeGreaterThan(springFeedback(0));
    expect(springTailSeconds({ decay: 90, mix: 50, extendTail: true })).toBeGreaterThan(
      springTailSeconds({ decay: 20, mix: 50, extendTail: true }),
    );
    const base = { tone: 20, drip: 60, mix: 100, extendTail: false };
    const [short] = renderSpring([impulse(2)], SR, { ...base, decay: 10 });
    const [long] = renderSpring([impulse(2)], SR, { ...base, decay: 90 });
    expect(energy(long!, 1.0, 1.8)).toBeGreaterThan(energy(short!, 1.0, 1.8) * 2);
  });

  it("more drip means stronger dispersion and more chirp ringing", () => {
    expect(springAllpassCoeff(100)).toBeGreaterThan(springAllpassCoeff(0));
    const base = { decay: 60, tone: 30, mix: 100, extendTail: false };
    const [flat] = renderSpring([impulse(1)], SR, { ...base, drip: 0 });
    const [drippy] = renderSpring([impulse(1)], SR, { ...base, drip: 100 });
    // Dispersion + brighter loop: high-frequency chirp energy
    // well after the direct hit is higher with full drip.
    const hf = (x: Float32Array) => {
      let e = 0;
      for (let i = Math.round(0.15 * SR) + 1; i < Math.round(0.6 * SR); i++)
        e += (x[i]! - x[i - 1]!) ** 2;
      return e;
    };
    expect(hf(drippy!)).toBeGreaterThan(hf(flat!) * 1.2);
  });

  it("tail extends when asked, cuts when same-length, and is capped", () => {
    const settings = { decay: 80, mix: 50 };
    expect(springTailSeconds({ ...settings, extendTail: true })).toBeGreaterThan(0.5);
    expect(springTailSeconds({ ...settings, extendTail: false })).toBe(0);
    const [extended] = renderSpring([impulse(0.5)], SR, { ...settings, extendTail: true });
    expect(extended!.length).toBeGreaterThan(Math.round(0.5 * SR));
    const [cut] = renderSpring([impulse(0.5)], SR, { ...settings, extendTail: false });
    expect(cut!.length).toBe(Math.round(0.5 * SR));
    expect(springTailSeconds({ decay: 100, mix: 50, extendTail: true })).toBeLessThanOrEqual(6);
    // The extended tail actually contains ringing, not silence padding.
    expect(energy(extended!, 0.55, 1.0)).toBeGreaterThan(0);
  });

  it("dark tone strips high frequency from the wet vs bright", () => {
    const src = new Float32Array(SR);
    let seed = 42;
    for (let i = 0; i < 480; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      src[i] = (seed / 2147483648 - 0.5) * 0.8;
    }
    const hf = (x: Float32Array) => {
      let e = 0;
      for (let i = Math.round(0.15 * SR) + 1; i < Math.round(0.6 * SR); i++)
        e += (x[i]! - x[i - 1]!) ** 2;
      return e;
    };
    const base = { decay: 60, drip: 60, mix: 100, extendTail: false };
    const [dark] = renderSpring([src], SR, { ...base, tone: -50 });
    const [bright] = renderSpring([src], SR, { ...base, tone: 50 });
    expect(hf(dark!)).toBeLessThan(hf(bright!) * 0.6);
  });

  it("limiter keeps peaks at or under -1 dB; stereo stays stereo", () => {
    const loud = new Float32Array(SR).fill(0.95);
    const out = renderSpring([loud, loud.slice()], SR, {
      decay: 100,
      tone: 50,
      drip: 100,
      mix: 100,
      extendTail: true,
    });
    expect(out).toHaveLength(2);
    for (const channel of out) {
      let peak = 0;
      for (const v of channel) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 0.001);
    }
  });

  it("presets, sanitize, labels and summary are honest", () => {
    expect(SPRING_PRESETS.map((p) => p.name)).toEqual([
      "Surf drip",
      "Amp tank-ish",
      "Dub spring",
      "Subtle room-spring",
    ]);
    for (const p of SPRING_PRESETS) expect(matchingSpringPreset(p.settings)?.id).toBe(p.id);
    expect(sanitizeSpring({ decay: 9999, drip: -5, mix: 500 })).toMatchObject({
      decay: 100,
      drip: 0,
      mix: 100,
    });
    expect(springLabel(SPRING_DEFAULTS)).toBe("Spring · Surf drip");
    expect(springLabel({ ...SPRING_DEFAULTS, decay: 71 })).toBe("Spring · Custom");
    expect(springFileName("take 1.wav", "mp3")).toBe("take 1-spring-reverb.mp3");
    expect(springSummary(SPRING_DEFAULTS)).toMatch(/not a modelled tank/);
    expect(springSummary({ ...SPRING_DEFAULTS, mix: 0 })).toMatch(/unchanged/);
  });

  it("registered in tool finder and landing pages", () => {
    const tool = toolById("spring-reverb");
    expect(tool?.slug).toBe("spring-reverb");
    expect(tool?.category).toBe("Effects");
    expect(TOOL_PAGES["spring-reverb"]?.heading).toMatch(/Spring/);
  });
});
