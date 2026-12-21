import { describe, expect, it } from "vitest";
import {
  MAX_FADE_SECONDS,
  MIN_SELECTION_SECONDS,
  clampSelection,
  clipTrimFileName,
  clipTrimLabel,
  fadeGainAt,
  formatClock,
  nudgeSelection,
  parseClockInput,
  renderClipTrim,
  selectionSummary,
} from "./clip-trim";

describe("clampSelection", () => {
  it("keeps a valid selection untouched", () => {
    expect(clampSelection({ start: 1, end: 4, fadeIn: 0.5, fadeOut: 1 }, 10)).toEqual({
      start: 1,
      end: 4,
      fadeIn: 0.5,
      fadeOut: 1,
    });
  });

  it("clamps out-of-range and reversed selections to a minimum length", () => {
    const s = clampSelection({ start: -3, end: 99, fadeIn: 0, fadeOut: 0 }, 10);
    expect(s.start).toBe(0);
    expect(s.end).toBe(10);
    const reversed = clampSelection({ start: 8, end: 2, fadeIn: 0, fadeOut: 0 }, 10);
    expect(reversed.end - reversed.start).toBeCloseTo(MIN_SELECTION_SECONDS, 6);
    expect(reversed.start).toBeGreaterThanOrEqual(0);
    expect(reversed.end).toBeLessThanOrEqual(10);
  });

  it("enforces the 0.1s minimum at the clip edge", () => {
    const s = clampSelection({ start: 9.99, end: 10, fadeIn: 0, fadeOut: 0 }, 10);
    expect(s.end).toBe(10);
    expect(s.end - s.start).toBeCloseTo(MIN_SELECTION_SECONDS, 6);
  });

  it("caps fades at 5s and at the selection length", () => {
    const s = clampSelection({ start: 0, end: 2, fadeIn: 99, fadeOut: -1 }, 10);
    expect(s.fadeIn).toBe(2);
    expect(s.fadeOut).toBe(0);
    const long = clampSelection({ start: 0, end: 30, fadeIn: 99, fadeOut: 99 }, 30);
    expect(long.fadeIn).toBe(MAX_FADE_SECONDS);
    expect(long.fadeOut).toBe(MAX_FADE_SECONDS);
  });

  it("sanitizes junk and zero duration", () => {
    expect(clampSelection({ start: NaN, end: NaN, fadeIn: NaN, fadeOut: NaN }, 10)).toEqual({
      start: 0,
      end: 10,
      fadeIn: 0,
      fadeOut: 0,
    });
    expect(clampSelection({ start: 1, end: 2, fadeIn: 1, fadeOut: 1 }, 0)).toEqual({
      start: 0,
      end: 0,
      fadeIn: 0,
      fadeOut: 0,
    });
  });

  it("allows the whole clip when it is shorter than the minimum", () => {
    const s = clampSelection({ start: 0, end: 0.05, fadeIn: 0, fadeOut: 0 }, 0.05);
    expect(s).toEqual({ start: 0, end: 0.05, fadeIn: 0, fadeOut: 0 });
  });
});

describe("nudgeSelection", () => {
  it("moves one edge and clamps at the other", () => {
    const sel = { start: 2, end: 5, fadeIn: 0, fadeOut: 0 };
    expect(nudgeSelection(sel, "start", 0.1, 10).start).toBeCloseTo(2.1);
    expect(nudgeSelection(sel, "end", -1, 10).end).toBe(4);
    const squeezed = nudgeSelection(sel, "start", 99, 10);
    expect(squeezed.end - squeezed.start).toBeCloseTo(MIN_SELECTION_SECONDS, 6);
    expect(nudgeSelection(sel, "end", -99, 10).start).toBeGreaterThanOrEqual(0);
  });
});

describe("fadeGainAt", () => {
  it("is 0 at faded edges and 1 after the fade", () => {
    expect(fadeGainAt(0, 10, 2, 2)).toBe(0);
    expect(fadeGainAt(10, 10, 2, 2)).toBe(0);
    expect(fadeGainAt(2, 10, 2, 2)).toBe(1);
    expect(fadeGainAt(5, 10, 2, 2)).toBe(1);
    expect(fadeGainAt(8, 10, 2, 2)).toBe(1);
  });

  it("hits the equal-power midpoint sqrt(1/2)", () => {
    expect(fadeGainAt(1, 10, 2, 0)).toBeCloseTo(Math.SQRT1_2, 6);
    expect(fadeGainAt(9, 10, 0, 2)).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it("zero fades are identity everywhere, including edges", () => {
    expect(fadeGainAt(0, 10, 0, 0)).toBe(1);
    expect(fadeGainAt(10, 10, 0, 0)).toBe(1);
  });

  it("overlapping fades take the quieter gain", () => {
    // 2s clip, 2s fades both ways: centre is the midpoint of both.
    expect(fadeGainAt(1, 2, 2, 2)).toBeCloseTo(Math.SQRT1_2, 6);
    expect(fadeGainAt(0.5, 2, 2, 2)).toBeLessThan(Math.SQRT1_2);
  });
});

describe("renderClipTrim", () => {
  const sr = 1000;
  const ramp = () => Float32Array.from({ length: 10_000 }, (_, i) => i / 10_000);

  it("slices exactly the selection in samples", () => {
    const out = renderClipTrim([ramp()], sr, { start: 2, end: 5, fadeIn: 0, fadeOut: 0 });
    expect(out[0]).toHaveLength(3000);
    expect(out[0]?.[0]).toBeCloseTo(0.2, 6);
    expect(out[0]?.[2999]).toBeCloseTo(0.4999, 6);
  });

  it("full clip with no fades is an exact copy, original untouched", () => {
    const ch = ramp();
    const out = renderClipTrim([ch], sr, { start: 0, end: 10, fadeIn: 0, fadeOut: 0 });
    expect(out[0]).toHaveLength(10_000);
    expect(out[0]?.[5000]).toBe(ch[5000]);
    out[0]![5000] = 9;
    expect(ch[5000]).not.toBe(9);
  });

  it("applies fades: silent edges, full level in the middle", () => {
    const ones = new Float32Array(10_000).fill(1);
    const out = renderClipTrim([ones], sr, { start: 0, end: 10, fadeIn: 2, fadeOut: 2 });
    expect(out[0]?.[0]).toBe(0);
    expect(out[0]?.[1000]).toBeCloseTo(Math.SQRT1_2, 4);
    expect(out[0]?.[5000]).toBe(1);
    expect(out[0]?.[9000]).toBeCloseTo(Math.SQRT1_2, 4);
    expect(out[0]?.[9999]).toBeLessThan(0.01);
  });

  it("keeps stereo channels aligned", () => {
    const left = new Float32Array(4000).fill(0.5);
    const right = new Float32Array(4000).fill(-0.5);
    const out = renderClipTrim([left, right], sr, { start: 1, end: 3, fadeIn: 0, fadeOut: 0 });
    expect(out).toHaveLength(2);
    expect(out[0]).toHaveLength(2000);
    expect(out[1]).toHaveLength(2000);
    expect(out[0]?.[0]).toBe(0.5);
    expect(out[1]?.[0]).toBe(-0.5);
  });
});

describe("selectionSummary", () => {
  it("reports selection and removed head/tail", () => {
    expect(selectionSummary({ start: 2, end: 7, fadeIn: 0, fadeOut: 0 }, 10)).toEqual({
      originalSeconds: 10,
      selectionSeconds: 5,
      removedHead: 2,
      removedTail: 3,
    });
  });
});

describe("formatClock / parseClockInput", () => {
  it("formats m:ss.t", () => {
    expect(formatClock(0)).toBe("0:00.0");
    expect(formatClock(4.5)).toBe("0:04.5");
    expect(formatClock(526.3)).toBe("8:46.3");
    expect(formatClock(-2)).toBe("0:00.0");
    expect(formatClock(NaN)).toBe("0:00.0");
  });

  it("parses seconds and m:ss, rejects junk", () => {
    expect(parseClockInput("90")).toBe(90);
    expect(parseClockInput("12.5")).toBe(12.5);
    expect(parseClockInput("1:30")).toBe(90);
    expect(parseClockInput("1:30.5")).toBe(90.5);
    expect(parseClockInput(" 0:04.5 ")).toBe(4.5);
    expect(parseClockInput("")).toBeNull();
    expect(parseClockInput("abc")).toBeNull();
    expect(parseClockInput("1:75")).toBeNull();
    expect(parseClockInput("-5")).toBeNull();
  });

  it("round-trips through formatClock", () => {
    expect(parseClockInput(formatClock(83.4))).toBeCloseTo(83.4, 6);
  });
});

describe("labels", () => {
  it("builds the Library label and filename", () => {
    const sel = { start: 4.5, end: 65.2, fadeIn: 0, fadeOut: 0 };
    expect(clipTrimLabel(sel)).toBe("Trimmed · 0:04.5–1:05.2");
    expect(clipTrimFileName("My take.mp3", sel, "wav")).toBe("My take - trimmed 0m04s5-1m05s2.wav");
    expect(clipTrimFileName("", sel, "mp3")).toContain("recording - trimmed");
  });
});
