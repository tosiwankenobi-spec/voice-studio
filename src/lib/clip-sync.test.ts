import { describe, expect, it } from "vitest";
import {
  findClipSync,
  formatOffset,
  renderAlignedB,
  renderSyncMix,
  syncFileName,
  syncLabel,
} from "./clip-sync";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const RATE = 48000;

/** Deterministic pseudo-random speech-like signal: bursts of filtered noise. */
function makeSignal(seconds: number, seed = 7): Float32Array {
  const out = new Float32Array(Math.floor(seconds * RATE));
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
  };
  let lp = 0;
  // Aperiodic syllable envelope: random burst targets every ~180 ms,
  // smoothed — like speech, not a periodic tone.
  const burstCount = Math.ceil(seconds / 0.18) + 2;
  const bursts = Array.from({ length: burstCount }, () =>
    rand() + 0.5 > 0.35 ? 0.3 + Math.abs(rand()) * 1.4 : 0.02,
  );
  let env = 0;
  for (let i = 0; i < out.length; i++) {
    const target = bursts[Math.floor(i / (0.18 * RATE))] ?? 0;
    env += 0.002 * (target - env);
    lp += 0.18 * (rand() * 2 - lp);
    out[i] = lp * env * 0.9;
  }
  return out;
}

describe("clip sync finder", () => {
  it("recovers a planted +1.25 s offset (B started after A)", () => {
    const base = makeSignal(30);
    const a = base.slice(0, 20 * RATE);
    // B's zero sits 1.25 s into A's timeline: B = base[1.25s ..]
    const b = base.slice(Math.floor(1.25 * RATE), Math.floor(21.25 * RATE));
    const r = findClipSync([a], RATE, [b], RATE);
    expect(r.reliable).toBe(true);
    expect(Math.abs(r.offsetSeconds - 1.25)).toBeLessThan(0.01);
    expect(r.confidence).toBeGreaterThan(0.5);
  });

  it("recovers a planted −0.4 s offset (B started before A)", () => {
    const base = makeSignal(30);
    const a = base.slice(Math.floor(5 * RATE), Math.floor(25 * RATE));
    const b = base.slice(Math.floor(4.6 * RATE), Math.floor(24.6 * RATE));
    const r = findClipSync([a], RATE, [b], RATE);
    expect(r.reliable).toBe(true);
    expect(Math.abs(r.offsetSeconds - -0.4)).toBeLessThan(0.01);
  });

  it("identical clips give offset 0", () => {
    const a = makeSignal(15);
    const r = findClipSync([a], RATE, [a.slice()], RATE);
    expect(r.reliable).toBe(true);
    expect(Math.abs(r.offsetSeconds)).toBeLessThan(0.01);
  });

  it("unrelated clips are low confidence, not a fake offset", () => {
    const a = makeSignal(20, 7);
    const b = makeSignal(20, 99991);
    const r = findClipSync([a], RATE, [b], RATE);
    expect(r.reliable).toBe(false);
    expect(r.confidence).toBeLessThan(0.32);
  });

  it("detects clock drift between halves", () => {
    const base = makeSignal(70);
    const a = base.slice(0, 60 * RATE);
    // B runs 0.1% slow: resample base stretched by 1.001.
    const bLen = Math.floor(60 * RATE * 1.001);
    const b = new Float32Array(bLen);
    for (let i = 0; i < bLen; i++) {
      const pos = i / 1.001;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      b[i] = (base[i0] ?? 0) + ((base[i0 + 1] ?? 0) - (base[i0] ?? 0)) * frac;
    }
    const r = findClipSync([a], RATE, [b], RATE);
    expect(r.reliable).toBe(true);
    expect(r.driftMs).not.toBeNull();
    expect(Math.abs(r.driftMs!)).toBeGreaterThan(10);
  });

  it("aligned export pads and trims exactly", () => {
    const b = new Float32Array(RATE).fill(0.5);
    const padded = renderAlignedB([b], RATE, 1.25);
    expect(padded[0]!.length).toBe(RATE + Math.round(1.25 * RATE));
    expect(padded[0]![0]).toBe(0);
    expect(padded[0]![Math.round(1.25 * RATE)]).toBe(0.5);
    const trimmed = renderAlignedB([b], RATE, -0.4);
    expect(trimmed[0]!.length).toBe(RATE - Math.round(0.4 * RATE));
    expect(trimmed[0]![0]).toBe(0.5);
  });

  it("mix preview aligns and limits", () => {
    const a = makeSignal(5);
    const b = a.slice(RATE, 4 * RATE);
    const mix = renderSyncMix([a], RATE, [b], RATE, 1);
    expect(mix[0]!.length).toBe(a.length);
    let peak = 0;
    for (const v of mix[0]!) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(0.9);
  });

  it("labels, filenames and registration", () => {
    expect(formatOffset(1.25)).toBe("+1.250 s");
    expect(syncLabel(-0.4)).toBe("Synced · −0.400 s");
    expect(syncFileName("guest.wav", 1.25, "wav")).toBe("guest-synced-plus1p25s.wav");
    const tool = STUDIO_TOOLS.find((t) => t.id === "clip-sync-finder");
    expect(tool?.slug).toBe("clip-sync-finder");
    expect(TOOL_PAGES["clip-sync-finder"]).toBeDefined();
  });
});
