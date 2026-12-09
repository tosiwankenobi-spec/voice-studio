import { describe, expect, it } from "vitest";
import { DEFAULT_PERFORMANCE, normalizePerformance, parsePerformance, performanceAt } from "./avatar-performance";

describe("talking-face performance", () => {
  it("keeps valid expressions and clamps saved controls", () => {
    expect(normalizePerformance({ expression: "friendly", intensity: 200, movement: -1, blinkEvery: 20 }))
      .toMatchObject({ expression: "friendly", intensity: 100, movement: 0, blinkEvery: 8 });
    expect(parsePerformance("broken")).toEqual(DEFAULT_PERFORMANCE);
  });
  it("sorts valid cues and discards malformed or duplicate cues", () => {
    const p = normalizePerformance({ cues: [{ id: "a", time: 3, gesture: "nod" }, { id: "b", time: 1, gesture: "tilt" },
      { id: "a", time: 4, gesture: "nod" }, { id: "c", time: -1, gesture: "shake" }] });
    expect(p.cues.map((c) => c.time)).toEqual([1, 3]);
    expect(parsePerformance(JSON.stringify(p))).toEqual(p);
  });
  it("blinks at the chosen interval and stays open when blinking is off", () => {
    const p = { ...DEFAULT_PERFORMANCE, blinkEvery: 4 };
    expect(performanceAt(p, 3.89).blink).toBeCloseTo(0.05);
    expect(performanceAt(p, 3).blink).toBe(1);
    expect(performanceAt({ ...p, blinking: false }, 3.89).blink).toBe(1);
  });
  it("plays each gesture only within its timed window with motion disabled", () => {
    for (const gesture of ["nod", "shake", "tilt"] as const) {
      const p = { ...DEFAULT_PERFORMANCE, movement: 0, cues: [{ id: "a", time: 2, gesture }] };
      const key = gesture === "nod" ? "y" : gesture === "shake" ? "x" : "rotation";
      expect(performanceAt(p, 1.9)[key]).toBe(0);
      expect(Math.abs(performanceAt(p, 2.2)[key])).toBeGreaterThan(0);
      expect(performanceAt(p, 3.3)[key]).toBe(0);
      expect(performanceAt(p, 2.2)).toEqual(performanceAt(p, 2.2));
    }
  });
  it("changes expressions without adding motion or changing speech shapes", () => {
    const friendly = performanceAt({ ...DEFAULT_PERFORMANCE, expression: "friendly", intensity: 100 }, 0);
    expect(friendly.smile).toBe(1);
    expect(friendly.browLift).toBe(5);
    expect(performanceAt({ ...DEFAULT_PERFORMANCE, expression: "serious", intensity: 100 }, 0).eyeScale).toBe(0.8);
  });
  it("respects reduced motion while retaining the chosen expression", () => {
    const p = { ...DEFAULT_PERFORMANCE, expression: "curious" as const, cues: [{ id: "a", time: 2, gesture: "tilt" as const }] };
    expect(performanceAt(p, 2.6, true)).toMatchObject({ x: 0, y: 0, rotation: 0, blink: 1 });
    expect(performanceAt(p, 2.6, true).browLift).toBeGreaterThan(0);
  });
});