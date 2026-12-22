import { describe, expect, it } from "vitest";
import {
  DEFAULT_DECLIP,
  analyzeClipping,
  declipFileName,
  declipLabel,
  declipPresetId,
  declipSummary,
  detectClipRuns,
  isDeclipIdentity,
  renderDeclip,
  sanitizeDeclip,
} from "./declipper";

const SR = 44100;
const sine = (amp: number, freq = 200, seconds = 0.25) => {
  const n = Math.floor(SR * seconds);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return ch;
};
const clipped = (amp: number, ceil = 1) => {
  const ch = sine(amp);
  for (let i = 0; i < ch.length; i++) ch[i] = Math.max(-ceil, Math.min(ceil, ch[i]!));
  return ch;
};
const peak = (ch: Float32Array) => Math.max(...Array.from(ch, Math.abs));
const rmse = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2;
  return Math.sqrt(s / a.length);
};

describe("declipper", () => {
  it("sanitizes junk and clamps settings", () => {
    expect(sanitizeDeclip(null)).toEqual(DEFAULT_DECLIP);
    const s = sanitizeDeclip({ strength: 999, thresholdDb: -99, headroomDb: 99 });
    expect(s.strength).toBe(100);
    expect(s.thresholdDb).toBe(-6);
    expect(s.headroomDb).toBe(12);
    expect(declipPresetId(DEFAULT_DECLIP)).toBe("standard");
    expect(declipPresetId({ ...DEFAULT_DECLIP, strength: 71 })).toBe("custom");
  });

  it("detects flat-top runs, count and duration", () => {
    const ch = clipped(1.4);
    const a = analyzeClipping([ch], SR, -0.5);
    expect(a.runCount).toBeGreaterThan(50);
    expect(a.clippedSamples).toBeGreaterThan(0);
    expect(a.clippedPercent).toBeGreaterThan(1);
    expect(a.longestRunMs).toBeGreaterThan(0.5);
    expect(a.severity).toBe("severe");
    expect(a.spans.length).toBeGreaterThan(0);
    expect(a.peakDb).toBeCloseTo(0, 1);
  });

  it("clean audio has no runs and renders an exact copy", () => {
    const ch = sine(0.5);
    const a = analyzeClipping([ch], SR, -0.5);
    expect(a.runCount).toBe(0);
    expect(a.severity).toBe("none");
    const out = renderDeclip([ch], SR, { ...DEFAULT_DECLIP, headroom: false });
    expect(Array.from(out.channels[0]!)).toEqual(Array.from(ch));
    expect(peak(out.residual[0]!)).toBe(0);
  });

  it("lone full-scale peaks are not clipping", () => {
    const ch = new Float32Array([0, 0.5, 1, 0.5, 0, -0.5, -1, -0.5, 0]);
    expect(detectClipRuns([ch], -0.5)).toEqual([]);
  });

  it("restores a clipped sine peak closer to the original", () => {
    const original = sine(1.4);
    const ch = clipped(1.4);
    const out = renderDeclip([ch], SR, {
      enabled: true,
      strength: 100,
      thresholdDb: -0.5,
      headroom: false,
      headroomDb: 0,
    });
    const p = peak(out.channels[0]!);
    // Limiter ceiling is -1 dB, so compare shape error, and check the
    // pre-limiter rebuild via headroom render scaled back up.
    expect(p).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 0.01);
    const head = renderDeclip([ch], SR, {
      enabled: true,
      strength: 100,
      thresholdDb: -0.5,
      headroom: true,
      headroomDb: 6,
    });
    const restored = peak(head.channels[0]!) / Math.pow(10, -6 / 20);
    expect(restored).toBeGreaterThan(1.1);
    expect(Math.abs(restored - 1.4)).toBeLessThan(Math.abs(1 - 1.4));
    const scaled = Float32Array.from(head.channels[0]!, (v) => v / Math.pow(10, -6 / 20));
    expect(rmse(scaled, original)).toBeLessThan(rmse(ch, original));
  });

  it("strength scales the repair and zero strength is identity", () => {
    const ch = clipped(1.4);
    const zero = renderDeclip([ch], SR, {
      ...DEFAULT_DECLIP,
      strength: 0,
      headroom: false,
    });
    expect(Array.from(zero.channels[0]!)).toEqual(Array.from(ch));
    expect(isDeclipIdentity({ ...DEFAULT_DECLIP, strength: 0, headroom: false })).toBe(true);
    expect(isDeclipIdentity({ ...DEFAULT_DECLIP, enabled: false })).toBe(true);
    const half = renderDeclip([ch], SR, { ...DEFAULT_DECLIP, strength: 50, headroomDb: 6 });
    const full = renderDeclip([ch], SR, { ...DEFAULT_DECLIP, strength: 100, headroomDb: 6 });
    expect(peak(full.channels[0]!)).toBeGreaterThan(peak(half.channels[0]!));
  });

  it("headroom turns the render down and residual shows the change", () => {
    const ch = clipped(1.2);
    const out = renderDeclip([ch], SR, DEFAULT_DECLIP);
    expect(out.peakAfterDb).toBeLessThan(-1);
    expect(peak(out.residual[0]!)).toBeGreaterThan(0);
    expect(out.channels[0]!.length).toBe(ch.length);
    for (const v of out.channels[0]!) expect(Number.isFinite(v)).toBe(true);
  });

  it("stereo channels repair independently; silence is safe", () => {
    const hot = clipped(1.3);
    const quiet = sine(0.4);
    const out = renderDeclip([hot, quiet], SR, { ...DEFAULT_DECLIP, headroomDb: 6 });
    expect(out.analysis.runs.every((r) => r.channel === 0)).toBe(true);
    const silence = renderDeclip([new Float32Array(1000)], SR, DEFAULT_DECLIP);
    expect(peak(silence.channels[0]!)).toBe(0);
    expect(silence.analysis.severity).toBe("none");
  });

  it("labels, summary and filename", () => {
    expect(declipLabel(DEFAULT_DECLIP)).toBe("De-clipped · standard");
    expect(declipLabel({ ...DEFAULT_DECLIP, strength: 33 })).toBe("De-clipped · custom");
    const a = analyzeClipping([clipped(1.4)], SR, -0.5);
    expect(declipSummary(DEFAULT_DECLIP, a)).toContain("clipped runs");
    expect(declipSummary(DEFAULT_DECLIP)).toContain("3 dB headroom");
    expect(declipFileName("take 1.wav", "mp3")).toBe("take 1 - declipped.mp3");
    expect(declipFileName("", "wav")).toBe("recording - declipped.wav");
  });
});
