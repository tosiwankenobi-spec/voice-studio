import { describe, expect, it } from "vitest";
import {
  DEFAULT_DECLICK,
  analyzeClicks,
  declickFileName,
  declickLabel,
  declickPresetId,
  declickSummary,
  detectClicks,
  renderDeclick,
  sanitizeDeclick,
  sensitivitySigma,
} from "./declicker";

const SR = 48000;
const sine = (seconds = 1, freq = 220, amp = 0.4) => {
  const ch = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < ch.length; i++) ch[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return ch;
};
const withClicks = (positions: number[]) => {
  const ch = sine();
  for (const p of positions) ch[p] = ch[p]! + 0.9;
  return ch;
};

describe("declicker settings", () => {
  it("sanitizes and clamps", () => {
    expect(sanitizeDeclick(null)).toEqual(DEFAULT_DECLICK);
    expect(sanitizeDeclick({ sensitivity: 999, maxClickMs: 0 })).toMatchObject({
      sensitivity: 100,
      maxClickMs: 0.5,
    });
    expect(sanitizeDeclick({ enabled: false }).enabled).toBe(false);
  });
  it("preset ids and sigma mapping", () => {
    expect(declickPresetId(DEFAULT_DECLICK)).toBe("standard");
    expect(declickPresetId({ enabled: true, sensitivity: 35, maxClickMs: 2 })).toBe("gentle");
    expect(declickPresetId({ enabled: true, sensitivity: 50, maxClickMs: 3 })).toBe("custom");
    expect(sensitivitySigma(0)).toBe(14);
    expect(sensitivitySigma(100)).toBe(4);
  });
});

describe("declicker detection", () => {
  it("finds injected clicks, counts them, timestamps them", () => {
    const ch = withClicks([4800, 14400, 24000]);
    const a = analyzeClicks([ch], SR, DEFAULT_DECLICK);
    expect(a.clickCount).toBeGreaterThanOrEqual(3);
    expect(a.timestamps.length).toBeGreaterThanOrEqual(3);
    expect(a.timestamps[0]).toBeCloseTo(0.1, 1);
    expect(a.longestMs).toBeLessThanOrEqual(DEFAULT_DECLICK.maxClickMs);
  });
  it("clean sine and silence have no clicks", () => {
    expect(detectClicks([sine()], SR, DEFAULT_DECLICK)).toHaveLength(0);
    expect(detectClicks([new Float32Array(SR)], SR, DEFAULT_DECLICK)).toHaveLength(0);
  });
  it("long sustained events are not clicks", () => {
    const ch = sine();
    for (let i = 10000; i < 10000 + SR / 10; i++) ch[i] = 0.9; // 100ms block
    const clicks = detectClicks([ch], SR, DEFAULT_DECLICK);
    for (const c of clicks) expect(c.end - c.start).toBeLessThanOrEqual((5 / 1000) * SR);
  });
});

describe("declicker render", () => {
  it("removes injected clicks, closer to clean original", () => {
    const clean = sine();
    const dirty = withClicks([4800, 14400, 24000, 33600]);
    const { channels, residual, analysis } = renderDeclick([dirty], SR, DEFAULT_DECLICK);
    expect(analysis.clickCount).toBeGreaterThanOrEqual(4);
    let errBefore = 0;
    let errAfter = 0;
    for (let i = 0; i < clean.length; i++) {
      errBefore += (dirty[i]! - clean[i]!) ** 2;
      errAfter += (channels[0]![i]! - clean[i]!) ** 2;
    }
    expect(errAfter).toBeLessThan(errBefore * 0.05);
    // Residual carries the removed click energy.
    expect(Math.max(...Array.from(residual[0]!.slice(4700, 4900)).map(Math.abs))).toBeGreaterThan(
      0.3,
    );
  });
  it("clean audio renders an exact copy; disabled too", () => {
    const ch = sine();
    const out = renderDeclick([ch], SR, DEFAULT_DECLICK);
    expect(Array.from(out.channels[0]!)).toEqual(Array.from(ch));
    const dirty = withClicks([4800]);
    const off = renderDeclick([dirty], SR, { ...DEFAULT_DECLICK, enabled: false });
    expect(Array.from(off.channels[0]!)).toEqual(Array.from(dirty));
  });
  it("stereo channels repair independently", () => {
    const left = withClicks([4800]);
    const right = sine();
    const { channels } = renderDeclick([left, right], SR, DEFAULT_DECLICK);
    expect(Array.from(channels[1]!)).toEqual(Array.from(right));
    expect(Math.abs(channels[0]![4800]!)).toBeLessThan(0.6);
  });
});

describe("declicker labels", () => {
  it("label, summary, filename", () => {
    expect(declickLabel(DEFAULT_DECLICK)).toBe("De-clicked · standard");
    expect(declickLabel({ enabled: true, sensitivity: 80, maxClickMs: 10 })).toBe(
      "De-clicked · strong",
    );
    const a = analyzeClicks([withClicks([4800])], SR, DEFAULT_DECLICK);
    expect(declickSummary(DEFAULT_DECLICK, a)).toContain("sensitivity 55");
    expect(declickFileName("take 1.wav", "mp3")).toBe("take 1 - declicked.mp3");
    expect(declickFileName("", "wav")).toBe("recording - declicked.wav");
  });
});
