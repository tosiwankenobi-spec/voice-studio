import { describe, expect, it } from "vitest";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";
import {
  DOUBLER_PRESETS,
  doublerLabel,
  doublerSummary,
  doublerTailMs,
  matchingDoublerPreset,
  renderDoubler,
  sanitizeDoubler,
} from "./vocal-doubler";

const SR = 44100;

/** Aperiodic speech-like bursts (deterministic LCG noise, gated). */
function voiceLike(seconds = 2, seed = 1234567): Float32Array {
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const noise = s / 1073741824 - 1;
    const t = i / SR;
    const gate = Math.sin(2 * Math.PI * 2.7 * t) > -0.2 ? 1 : 0.05;
    out[i] = 0.3 * gate * noise * Math.sin(2 * Math.PI * 180 * t);
  }
  return out;
}

/** Correlation of a against b shifted by lag samples. */
function corrAtLag(a: Float32Array, b: Float32Array, lag: number): number {
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i + lag < a.length && i < b.length; i++) {
    num += a[i + lag]! * b[i]!;
    da += a[i + lag]! ** 2;
    db += b[i]! ** 2;
  }
  return num / Math.sqrt(da * db || 1);
}

describe("vocal doubler", () => {
  it("mix 0 is the dry signal exactly", () => {
    const dry = voiceLike();
    const [l, r] = renderDoubler([dry], SR, { mix: 0 });
    expect(l).toEqual(dry);
    expect(r).toEqual(dry);
    const stereo = renderDoubler([dry, voiceLike(2, 99)], SR, { mix: 0 });
    expect(stereo[0]).toEqual(dry);
    expect(stereo[1]).toEqual(voiceLike(2, 99));
  });

  it("the delayed copy lands at the expected lag", () => {
    const dry = voiceLike();
    // No wobble, no width: the double is a clean 20 ms delay.
    const [l] = renderDoubler([dry], SR, { delayMs: 20, depth: 0, mix: 60, width: 0 });
    const lag = Math.round(0.02 * SR);
    const atLag = corrAtLag(l!, dry, lag);
    const atZero = corrAtLag(l!, dry, 0);
    const offLag = corrAtLag(l!, dry, lag + Math.round(0.03 * SR));
    expect(atLag).toBeGreaterThan(0.3);
    expect(atLag).toBeGreaterThan(offLag + 0.2);
    expect(atZero).toBeGreaterThan(atLag); // dry still dominates
    // Tail extension carries the double past the dry end.
    expect(l!.length).toBeGreaterThan(dry.length);
    expect(l!.length - dry.length).toBe(Math.ceil((doublerTailMs({ delayMs: 20, depth: 0, mix: 60, width: 0 }) / 1000) * SR));
  });

  it("width decorrelates the channels of a mono input", () => {
    const dry = voiceLike();
    const narrow = renderDoubler([dry], SR, { delayMs: 18, depth: 45, mix: 50, width: 0 });
    const wide = renderDoubler([dry], SR, { delayMs: 18, depth: 45, mix: 50, width: 100 });
    const corr = (ch: Float32Array[]) => corrAtLag(ch[0]!, ch[1]!, 0);
    expect(corr(narrow)).toBeGreaterThan(0.999);
    expect(corr(wide)).toBeLessThan(corr(narrow) - 0.02);
    // Mono in still renders two channels out.
    expect(wide).toHaveLength(2);
  });

  it("the -1 dB limiter ceiling holds at full mix", () => {
    const hot = voiceLike(0.5).map((v) => v * 3);
    const out = renderDoubler([hot, hot], SR, { delayMs: 12, depth: 80, mix: 100, width: 100 });
    const ceiling = Math.pow(10, -1 / 20);
    for (const ch of out) for (const v of ch) expect(Math.abs(v)).toBeLessThanOrEqual(ceiling + 1e-6);
  });

  it("presets sanitize and clamp; junk falls back to defaults", () => {
    for (const p of DOUBLER_PRESETS) {
      expect(matchingDoublerPreset(p.settings)?.id).toBe(p.id);
      expect(sanitizeDoubler(p.settings)).toEqual(p.settings);
    }
    expect(sanitizeDoubler({ delayMs: 500, depth: -5, mix: 900, width: Number.NaN })).toEqual({
      delayMs: 40,
      depth: 0,
      mix: 100,
      width: 70,
    });
    expect(sanitizeDoubler({})).toEqual({ delayMs: 18, depth: 45, mix: 40, width: 70 });
    expect(matchingDoublerPreset({ delayMs: 19, depth: 45, mix: 40, width: 70 })).toBeNull();
  });

  it("labels, summary and registration", () => {
    expect(doublerLabel(DOUBLER_PRESETS[1]!.settings)).toBe("Doubled · Classic ADT");
    expect(doublerLabel({ delayMs: 19, depth: 45, mix: 40, width: 70 })).toBe("Doubled · custom");
    expect(doublerSummary({ delayMs: 18, depth: 45, mix: 0, width: 70 }, true)).toMatch(/dry voice unchanged/i);
    expect(doublerSummary(DOUBLER_PRESETS[1]!.settings, true)).toMatch(/mono in, stereo out/i);
    const tool = STUDIO_TOOLS.find((t) => t.id === "vocal-doubler");
    expect(tool?.slug).toBe("vocal-doubler");
    expect(TOOL_PAGES["vocal-doubler"]).toBeDefined();
  });
});
