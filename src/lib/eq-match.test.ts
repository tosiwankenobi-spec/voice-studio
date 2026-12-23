import { describe, expect, it } from "vitest";
import { AUTO_EQ_RANGES, AUTO_EQ_TARGET_DB, analyseAutoEq } from "./auto-eq";
import {
  EQ_MATCH_MAX_DB,
  analyseEqMatch,
  eqMatchLabel,
  eqMatchSummary,
  renderEqMatch,
} from "./eq-match";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 44100;
const CENTRES = [100, 300, 1000, 3500, 10000];

/** Same synthetic shaped voice as auto-eq.test: one tone per band. */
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

describe("EQ match", () => {
  it("boosts the top of a dull B toward a bright A and says so", () => {
    const a = analyseEqMatch(shapedVoice(), SR, shapedVoice([1, 1, 1, 1, 0.125]), SR);
    expect(a.ok).toBe(true);
    expect(a.gains[4]).toBeGreaterThanOrEqual(3);
    expect(a.diagnosis.join(" ")).toMatch(/High.*quieter/i);
  });

  it("identical clips need ~0 correction", () => {
    const a = analyseEqMatch(shapedVoice(), SR, shapedVoice(), SR);
    expect(a.ok).toBe(true);
    for (const g of a.gains) expect(Math.abs(g)).toBeLessThanOrEqual(0.5);
    expect(eqMatchSummary(a)).toMatch(/already sounds tonally close/i);
  });

  it("clamps extreme corrections to ±8 dB even at full strength", () => {
    const a = analyseEqMatch(shapedVoice([16, 1, 1, 1, 16]), SR, shapedVoice([0.03, 1, 1, 1, 0.03]), SR, 1);
    expect(a.ok).toBe(true);
    for (const g of a.gains) expect(Math.abs(g)).toBeLessThanOrEqual(EQ_MATCH_MAX_DB);
  });

  it("strength 0 is identity and gains scale with strength", () => {
    const dull = shapedVoice([1, 1, 1, 1, 0.125]);
    const zero = analyseEqMatch(shapedVoice(), SR, dull, SR, 0);
    expect(zero.gains.every((g) => g === 0)).toBe(true);
    const rendered = renderEqMatch(dull, SR, zero.gains);
    expect(rendered[0]).toEqual(dull[0]);
    const half = analyseEqMatch(shapedVoice(), SR, dull, SR, 0.5);
    const full = analyseEqMatch(shapedVoice(), SR, dull, SR, 1);
    expect(half.gains[4]).toBeLessThan(full.gains[4]!);
  });

  it("rendered B spectrum lands closer to A than before", () => {
    const reference = shapedVoice();
    const dull = shapedVoice([1, 1, 1, 1, 0.125]);
    const before = analyseEqMatch(reference, SR, dull, SR, 1);
    const rendered = renderEqMatch(dull, SR, before.gains);
    const after = analyseEqMatch(reference, SR, rendered, SR, 1);
    expect(Math.abs(after.differenceDb[4]!)).toBeLessThan(Math.abs(before.differenceDb[4]!));
    // Sanity: the shared measurement sees the rendered top end rise.
    expect(analyseAutoEq(rendered, SR).measuredDb[4]).toBeGreaterThan(
      analyseAutoEq(dull, SR).measuredDb[4]!,
    );
  });

  it("silence or a short clip in either slot is an honest cannot-measure", () => {
    const silentB = analyseEqMatch(shapedVoice(), SR, [new Float32Array(SR * 3)], SR);
    expect(silentB.ok).toBe(false);
    expect(silentB.reason).toMatch(/Clip B is too quiet/i);
    const shortA = analyseEqMatch(shapedVoice([1, 1, 1, 1, 1], 0.4), SR, shapedVoice(), SR);
    expect(shortA.ok).toBe(false);
    expect(shortA.reason).toMatch(/Clip A is too quiet/i);
  });

  it("labels and registration", () => {
    expect(eqMatchLabel(0.7)).toBe("EQ matched · 70%");
    expect(eqMatchLabel(2)).toBe("EQ matched · 100%");
    const tool = STUDIO_TOOLS.find((t) => t.id === "eq-match");
    expect(tool?.slug).toBe("eq-match");
    expect(TOOL_PAGES["eq-match"]).toBeDefined();
  });
});
