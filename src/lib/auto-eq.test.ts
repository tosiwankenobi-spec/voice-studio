import { describe, expect, it } from "vitest";
import {
  AUTO_EQ_MAX_DB,
  AUTO_EQ_RANGES,
  AUTO_EQ_TARGET_DB,
  analyseAutoEq,
  renderAutoEq,
} from "./auto-eq";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 44100;
const CENTRES = [100, 300, 1000, 3500, 10000];

/**
 * Synthetic "voice": one tone per band, amplitude set so each
 * band's power density matches the target curve (tone power ∝
 * bandwidth × 10^(target/10)), optionally scaled per band.
 */
function shapedVoice(scales: number[] = [1, 1, 1, 1, 1], seconds = 3): Float32Array[] {
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n);
  CENTRES.forEach((freq, i) => {
    const [lo, hi] = AUTO_EQ_RANGES[i]!;
    const amp = 0.02 * Math.sqrt(hi - lo) * Math.pow(10, AUTO_EQ_TARGET_DB[i]! / 20) * scales[i]!;
    for (let s = 0; s < n; s++) out[s]! += amp * Math.sin((2 * Math.PI * freq * s) / SR);
  });
  return [out];
}

describe("auto EQ for voice", () => {
  it("proposes near-zero corrections for a balanced signal", () => {
    const a = analyseAutoEq(shapedVoice(), SR);
    expect(a.ok).toBe(true);
    for (const g of a.proposed) expect(Math.abs(g)).toBeLessThanOrEqual(1);
    expect(a.diagnosis.join(" ")).toMatch(/balanced/i);
  });

  it("cuts the low band for a boomy signal and says so", () => {
    const a = analyseAutoEq(shapedVoice([4, 1, 1, 1, 1]), SR);
    expect(a.ok).toBe(true);
    expect(a.proposed[0]).toBeLessThanOrEqual(-3);
    expect(a.diagnosis.join(" ")).toMatch(/boomy/i);
  });

  it("boosts the top for a dull signal and says so", () => {
    const a = analyseAutoEq(shapedVoice([1, 1, 1, 1, 0.125]), SR);
    expect(a.ok).toBe(true);
    expect(a.proposed[4]).toBeGreaterThanOrEqual(3);
    expect(a.diagnosis.join(" ")).toMatch(/dull/i);
  });

  it("clamps extreme corrections to the auto maximum", () => {
    const a = analyseAutoEq(shapedVoice([16, 1, 1, 1, 0.03]), SR);
    for (const g of a.proposed) expect(Math.abs(g)).toBeLessThanOrEqual(AUTO_EQ_MAX_DB);
  });

  it("reports insufficient signal for silence and short clips", () => {
    const silence = analyseAutoEq([new Float32Array(SR * 3)], SR);
    expect(silence.ok).toBe(false);
    expect(silence.reason).toMatch(/not enough signal/i);
    expect(silence.diagnosis).toHaveLength(0);
    const short = analyseAutoEq(shapedVoice([1, 1, 1, 1, 1], 0.4), SR);
    expect(short.ok).toBe(false);
  });

  it("render moves the spectrum toward the target", () => {
    const boomy = shapedVoice([4, 1, 1, 1, 1]);
    const before = analyseAutoEq(boomy, SR);
    const rendered = renderAutoEq(boomy, SR, before.proposed);
    const after = analyseAutoEq(rendered, SR);
    expect(Math.abs(after.deviationDb[0]!)).toBeLessThan(Math.abs(before.deviationDb[0]!));
  });

  it("is registered in the tool finder with a landing page", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "auto-eq-voice");
    expect(tool?.slug).toBe("auto-eq-voice");
    expect(TOOL_PAGES["auto-eq-voice"]).toBeDefined();
  });
});
