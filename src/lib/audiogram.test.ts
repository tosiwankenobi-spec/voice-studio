import { describe, expect, it } from "vitest";
import {
  AUDIOGRAM_MAX_SECONDS,
  audiogramBlock,
  audiogramFileName,
  audiogramFormat,
  audiogramLayout,
  barGeometry,
  bucketsForStyle,
  circularBars,
  cleanHex,
  isAudiogramStyle,
  linePoints,
  peaksFromChannels,
  playedCount,
  progressAt,
  wrapTitle,
} from "./audiogram";

const tone = (n: number, amp = 0.5) =>
  Float32Array.from({ length: n }, (_, i) => Math.sin(i / 10) * amp);

describe("peaksFromChannels", () => {
  it("downsamples and normalizes to the loudest bucket", () => {
    const quiet = new Float32Array(100).fill(0.1);
    const loud = new Float32Array(100).fill(0.8);
    const ch = new Float32Array([...quiet, ...loud]);
    const peaks = peaksFromChannels([ch], 2);
    expect(peaks[1]).toBeCloseTo(1);
    expect(peaks[0]).toBeCloseTo(0.125);
  });

  it("takes the max across channels", () => {
    const peaks = peaksFromChannels([new Float32Array(10), tone(10, 0.9)], 5);
    expect(Math.max(...peaks)).toBeCloseTo(1);
  });

  it("silence stays zero, never boosted", () => {
    expect(peaksFromChannels([new Float32Array(1000)], 8)).toEqual(new Array(8).fill(0));
    expect(peaksFromChannels([], 4)).toEqual([0, 0, 0, 0]);
  });
});

describe("progress", () => {
  it("clamps and survives junk", () => {
    expect(progressAt(5, 10)).toBe(0.5);
    expect(progressAt(20, 10)).toBe(1);
    expect(progressAt(-1, 10)).toBe(0);
    expect(progressAt(Number.NaN, 10)).toBe(0);
    expect(progressAt(5, 0)).toBe(0);
  });

  it("playedCount rounds within bounds", () => {
    expect(playedCount(64, 0)).toBe(0);
    expect(playedCount(64, 0.5)).toBe(32);
    expect(playedCount(64, 1)).toBe(64);
    expect(playedCount(0, 0.5)).toBe(0);
  });
});

describe("geometry per format", () => {
  it("layout regions stay inside every format frame", () => {
    for (const f of ["9:16", "1:1", "16:9"] as const) {
      const { w, h } = audiogramFormat(f);
      const layout = audiogramLayout(w, h);
      for (const rect of [layout.title, layout.wave, layout.progress]) {
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.w).toBeLessThanOrEqual(w);
        expect(rect.y + rect.h).toBeLessThanOrEqual(h);
      }
      expect(layout.wave.y).toBeGreaterThan(layout.title.y);
      expect(layout.progress.y).toBeGreaterThan(layout.wave.y);
    }
  });

  it("bars are centred, ordered and keep a minimum height", () => {
    const rect = { x: 0, y: 0, w: 640, h: 200 };
    const bars = barGeometry([0, 0.5, 1], rect);
    expect(bars).toHaveLength(3);
    expect(bars[0]!.h).toBeGreaterThan(0);
    expect(bars[2]!.h).toBe(200);
    expect(bars[2]!.y).toBe(0);
    expect(bars[0]!.x).toBeLessThan(bars[1]!.x);
    expect(barGeometry([], rect)).toEqual([]);
  });

  it("line points span the rect and peak upward", () => {
    const rect = { x: 10, y: 0, w: 100, h: 200 };
    const pts = linePoints([0, 1, 0], rect);
    expect(pts[0]).toEqual({ x: 10, y: 100 });
    expect(pts[1]!.y).toBe(0);
    expect(pts[2]!.x).toBe(110);
  });

  it("circular bars start at the top and stay in the ring", () => {
    const rect = { x: 0, y: 0, w: 400, h: 400 };
    const ring = circularBars([1, 0, 0.5, 0], rect);
    expect(ring[0]!.angle).toBeCloseTo(-Math.PI / 2);
    expect(ring[0]!.y2).toBeCloseTo(0); // full peak reaches the outer edge
    expect(ring[1]!.x2).toBeGreaterThan(200); // second bar heads right
    for (const bar of ring) {
      expect(Math.hypot(bar.x2 - 200, bar.y2 - 200)).toBeLessThanOrEqual(200.01);
    }
  });
});

describe("wrapTitle", () => {
  it("wraps on words within limits", () => {
    expect(wrapTitle("The Mary Celeste mystery deepens", 12, 3)).toEqual([
      "The Mary",
      "Celeste",
      "mystery…",
    ]);
  });

  it("hard-splits long words and handles empty", () => {
    expect(wrapTitle("supercalifragilistic", 6, 2)[0]).toBe("superc");
    expect(wrapTitle("   ", 10, 2)).toEqual([]);
    expect(wrapTitle("Short", 20, 2)).toEqual(["Short"]);
  });
});

describe("validation and presets", () => {
  it("duration cap blocks with a trim suggestion", () => {
    expect(audiogramBlock({ seconds: 60 })).toBeNull();
    const block = audiogramBlock({ seconds: AUDIOGRAM_MAX_SECONDS + 1 });
    expect(block).toMatch(/3 minutes/);
    expect(block).toMatch(/Clip trimmer/);
    expect(audiogramBlock({ seconds: 0 })).toMatch(/no audible length/);
    expect(audiogramBlock({ seconds: 10, bytes: 60 * 1024 * 1024 })).toMatch(/50 MB/);
  });

  it("styles and buckets", () => {
    expect(isAudiogramStyle("bars")).toBe(true);
    expect(isAudiogramStyle("spiral")).toBe(false);
    expect(bucketsForStyle("line")).toBeGreaterThan(bucketsForStyle("bars"));
  });

  it("colours and filenames stay safe", () => {
    expect(cleanHex("#facc15", "#000000")).toBe("#facc15");
    expect(cleanHex("red", "#000000")).toBe("#000000");
    expect(audiogramFileName("My Episode! #4", "9:16", "mp4")).toBe(
      "My-Episode-4-audiogram-9x16.mp4",
    );
    expect(audiogramFileName("", "1:1", ".webm")).toBe("audiogram-audiogram-1x1.webm");
  });
});
