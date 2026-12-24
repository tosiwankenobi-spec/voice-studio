import { describe, expect, it } from "vitest";
import {
  SLAPBACK_DEFAULTS,
  SLAPBACK_PRESETS,
  matchingSlapbackPreset,
  renderSlapback,
  sanitizeSlapback,
  slapbackFileName,
  slapbackLabel,
  slapbackSummary,
  slapbackTailSeconds,
} from "./slapback-delay";
import { toolById } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 48000;
const impulse = (seconds = 1, amp = 0.5) => {
  const out = new Float32Array(Math.round(SR * seconds));
  out[0] = amp;
  return out;
};
const peakNear = (x: Float32Array, centre: number, window = 200) => {
  let peak = 0;
  for (let i = Math.max(0, centre - window); i < Math.min(x.length, centre + window); i++)
    peak = Math.max(peak, Math.abs(x[i]!));
  return peak;
};

describe("slapback delay maker", () => {
  it("mix 0 is exact identity; empty input safe", () => {
    const src = [impulse(0.2)];
    expect(renderSlapback(src, SR, { mix: 0 })[0]).toEqual(src[0]);
    expect(renderSlapback([], SR, SLAPBACK_DEFAULTS)).toEqual([]);
  });

  it("echo lands at the delay time, not before", () => {
    const [out] = renderSlapback([impulse(1)], SR, {
      delayMs: 120,
      feedback: 0,
      tone: 50,
      mix: 50,
      extendTail: false,
    });
    const at = Math.round(0.12 * SR);
    expect(peakNear(out!, at)).toBeGreaterThan(0.1);
    expect(peakNear(out!, Math.round(0.06 * SR))).toBeLessThan(0.01);
    expect(out!.length).toBe(SR);
  });

  it("feedback repeats decay by roughly the feedback ratio", () => {
    const [out] = renderSlapback([impulse(1)], SR, {
      delayMs: 100,
      feedback: 50,
      tone: 50,
      mix: 100,
      extendTail: false,
    });
    const first = peakNear(out!, Math.round(0.1 * SR));
    const second = peakNear(out!, Math.round(0.2 * SR));
    const third = peakNear(out!, Math.round(0.3 * SR));
    expect(second).toBeLessThan(first * 0.75);
    expect(third).toBeLessThan(second * 0.75);
    expect(third).toBeGreaterThan(0.01);
  });

  it("dark tone strips high frequency from repeats vs bright", () => {
    // Short noise burst; measure HF energy in the echo window.
    const src = new Float32Array(SR);
    let seed = 42;
    for (let i = 0; i < 480; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      src[i] = (seed / 2147483648 - 0.5) * 0.8;
    }
    const hf = (x: Float32Array) => {
      let e = 0;
      const start = Math.round(0.12 * SR);
      for (let i = start + 1; i < start + 480; i++) e += (x[i]! - x[i - 1]!) ** 2;
      return e;
    };
    const base = { delayMs: 120, feedback: 0, mix: 100, extendTail: false };
    const [dark] = renderSlapback([src], SR, { ...base, tone: -50 });
    const [bright] = renderSlapback([src], SR, { ...base, tone: 50 });
    expect(hf(dark!)).toBeLessThan(hf(bright!) * 0.5);
  });

  it("tail extends when asked and cuts when same-length", () => {
    const settings = { delayMs: 200, feedback: 50, mix: 50 };
    expect(slapbackTailSeconds({ ...settings, extendTail: true })).toBeGreaterThan(0.5);
    expect(slapbackTailSeconds({ ...settings, extendTail: false })).toBe(0);
    const [extended] = renderSlapback([impulse(0.5)], SR, {
      ...settings,
      extendTail: true,
    });
    expect(extended!.length).toBeGreaterThan(Math.round(0.5 * SR));
    const [cut] = renderSlapback([impulse(0.5)], SR, { ...settings, extendTail: false });
    expect(cut!.length).toBe(Math.round(0.5 * SR));
    // Tail is capped.
    expect(
      slapbackTailSeconds({ delayMs: 250, feedback: 60, mix: 50, extendTail: true }),
    ).toBeLessThanOrEqual(3);
  });

  it("limiter keeps peaks at or under -1 dB", () => {
    const loud = new Float32Array(SR).fill(0.95);
    const [out] = renderSlapback([loud], SR, {
      delayMs: 30,
      feedback: 60,
      tone: 50,
      mix: 100,
      extendTail: true,
    });
    const peak = Math.max(...Array.from(out!, Math.abs));
    expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 0.001);
  });

  it("presets, sanitize, labels and summary are honest", () => {
    expect(SLAPBACK_PRESETS.map((p) => p.name)).toEqual([
      "Rockabilly",
      "Elvis-ish",
      "Thickener",
      "Dub slap",
    ]);
    for (const p of SLAPBACK_PRESETS)
      expect(matchingSlapbackPreset(p.settings)?.id).toBe(p.id);
    expect(sanitizeSlapback({ delayMs: 9999, feedback: -5, mix: 500 })).toMatchObject({
      delayMs: 250,
      feedback: 0,
      mix: 100,
    });
    expect(slapbackLabel(SLAPBACK_DEFAULTS)).toBe("Slapback · Rockabilly");
    expect(slapbackLabel({ ...SLAPBACK_DEFAULTS, delayMs: 111 })).toBe("Slapback · Custom");
    expect(slapbackFileName("take 1.wav", "mp3")).toBe("take 1-slapback.mp3");
    expect(slapbackSummary(SLAPBACK_DEFAULTS)).toMatch(/not a modelled tape/);
    expect(slapbackSummary({ ...SLAPBACK_DEFAULTS, mix: 0 })).toMatch(/unchanged/);
  });

  it("registered in tool finder and landing pages", () => {
    const tool = toolById("slapback-delay");
    expect(tool?.slug).toBe("slapback-delay");
    expect(tool?.category).toBe("Effects");
    expect(TOOL_PAGES["slapback-delay"]?.heading).toMatch(/Slapback/);
  });
});
