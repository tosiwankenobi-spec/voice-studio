import { describe, expect, it } from "vitest";
import { matchLabel, matchLoudness, matchSummary, measureClip } from "./loudness-match";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const RATE = 48000;

function tone(seconds: number, amp: number, freq = 440): Float32Array {
  const out = new Float32Array(Math.floor(seconds * RATE));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / RATE);
  return out;
}

describe("loudness match", () => {
  it("gains a 6 dB quieter clip B up to clip A within 0.5 LU", () => {
    const a = tone(5, 0.5);
    const b = tone(5, 0.5 / Math.pow(10, 6 / 20));
    const r = matchLoudness([a], RATE, [b], RATE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.gainDb).toBeCloseTo(6, 0);
    expect(Math.abs(r.after.lufs - r.targetLufs)).toBeLessThanOrEqual(0.5);
    expect(r.matched).toBe(true);
    expect(r.after.peakDb).toBeLessThanOrEqual(-0.99);
  });

  it("already-matched clips get ~0 gain and an exact copy", () => {
    const a = tone(5, 0.4);
    const b = tone(5, 0.4, 330);
    const r = matchLoudness([a], RATE, [b], RATE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Math.abs(r.gainDb)).toBeLessThan(0.5);
    expect(r.matched).toBe(true);
  });

  it("direction toggle adjusts A to B instead", () => {
    const a = tone(5, 0.125);
    const b = tone(5, 0.5);
    const r = matchLoudness([a], RATE, [b], RATE, "adjust-a");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.direction).toBe("adjust-a");
    expect(r.gainDb).toBeCloseTo(12, 0);
    expect(Math.abs(r.after.lufs - measureClip([b], RATE).lufs)).toBeLessThanOrEqual(0.5);
  });

  it("limiter ceiling is respected and the shortfall is reported", () => {
    // B: quiet body but frequent full-scale clicks — gaining the body
    // up to A slams the clicks into the limiter, which ducks the
    // audio around each one, so the match lands short.
    const a = tone(5, 0.4);
    const b = tone(5, 0.1);
    for (let t = 0.1; t < 5; t += 0.2) b[Math.floor(t * RATE)] = 0.99;
    const r = matchLoudness([a], RATE, [b], RATE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.after.peakDb).toBeLessThanOrEqual(-0.99);
    expect(r.shortfallLu).toBeGreaterThan(0.5);
    expect(r.matched).toBe(false);
    expect(matchSummary(r)).toMatch(/limiter ceiling/);
  });

  it("silent clip is an honest cannot-measure state", () => {
    const a = tone(5, 0.4);
    const silent = new Float32Array(5 * RATE);
    const r = matchLoudness([a], RATE, [silent], RATE);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("b-unmeasurable");
    expect(matchSummary(r)).toMatch(/too quiet to measure/);
  });

  it("labels and registration", () => {
    expect(matchLabel(-16.04)).toBe("Loudness matched · -16.0 LUFS");
    const tool = STUDIO_TOOLS.find((t) => t.id === "loudness-match");
    expect(tool?.slug).toBe("loudness-match");
    expect(TOOL_PAGES["loudness-match"]).toBeDefined();
  });
});
