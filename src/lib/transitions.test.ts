// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  clampTransition,
  parseTransition,
  transitionFrame,
  transitionProgress,
} from "./transitions";

describe("transition validation", () => {
  it("parses stored transitions and rejects junk", () => {
    expect(parseTransition({ type: "crossfade", duration: 0.8 })).toEqual({
      type: "crossfade",
      duration: 0.8,
    });
    expect(parseTransition({ type: "spin", duration: 1 })).toBeUndefined();
    expect(parseTransition({ type: "zoom", duration: NaN })).toBeUndefined();
    expect(parseTransition({ type: "zoom", duration: -1 })).toBeUndefined();
    expect(parseTransition({ type: "zoom" })).toBeUndefined();
    expect(parseTransition("crossfade")).toBeUndefined();
    expect(parseTransition(null)).toBeUndefined();
    expect(parseTransition(undefined)).toBeUndefined();
  });

  it("clamps duration to 0.2–2s and to the clips it joins", () => {
    expect(clampTransition({ type: "slide", duration: 9 }, 10)).toEqual({
      type: "slide",
      duration: 2,
    });
    expect(clampTransition({ type: "slide", duration: 0.05 }, 10)?.duration).toBe(0.2);
    // Never longer than the incoming clip…
    expect(clampTransition({ type: "zoom", duration: 2 }, 0.5)?.duration).toBe(0.5);
    // …nor the previous clip when there is one.
    expect(clampTransition({ type: "zoom", duration: 2 }, 10, 0.7)?.duration).toBe(0.7);
    expect(clampTransition({ type: "zoom", duration: 1 }, 10, 4)?.duration).toBe(1);
    expect(clampTransition({ type: "nope", duration: 1 }, 10)).toBeUndefined();
    expect(clampTransition({ type: "zoom", duration: 1 }, 0)).toBeUndefined();
  });
});

describe("transition progress + frames", () => {
  it("progress eases with exact endpoints and clamps outside the window", () => {
    expect(transitionProgress(0, 1)).toBe(0);
    expect(transitionProgress(1, 1)).toBe(1);
    expect(transitionProgress(-2, 1)).toBe(0);
    expect(transitionProgress(5, 1)).toBe(1);
    expect(transitionProgress(0.5, 1)).toBeCloseTo(0.5);
    expect(transitionProgress(0.25, 1)).toBeLessThan(0.25); // eased in
  });

  it("every type starts on the outgoing visual and ends on the incoming", () => {
    for (const type of ["crossfade", "dip-black", "dip-white", "slide", "zoom"] as const) {
      const start = transitionFrame(type, 0);
      const end = transitionFrame(type, 1);
      expect(start.prevAlpha).toBe(1);
      expect(end.currentAlpha).toBe(1);
      expect(end.currentOffsetX).toBe(0);
      expect(end.currentScale).toBe(1);
      expect(end.dipAlpha).toBe(0);
    }
    expect(transitionFrame("crossfade", 0).currentAlpha).toBe(0);
    expect(transitionFrame("crossfade", 0.5).currentAlpha).toBe(0.5);
    expect(transitionFrame("slide", 0).currentOffsetX).toBe(1);
    expect(transitionFrame("zoom", 0).currentScale).toBeCloseTo(1.3);
  });

  it("dip covers the frame at the midpoint and swaps visuals there", () => {
    const before = transitionFrame("dip-black", 0.25);
    const mid = transitionFrame("dip-black", 0.5);
    const after = transitionFrame("dip-white", 0.75);
    expect(before).toMatchObject({ currentAlpha: 0, dipAlpha: 0.5, dipColor: "#000" });
    expect(mid.dipAlpha).toBe(1);
    expect(after).toMatchObject({ currentAlpha: 1, dipAlpha: 0.5, dipColor: "#fff" });
  });
});
