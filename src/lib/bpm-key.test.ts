import { describe, expect, it } from "vitest";
import {
  analyseBpmKey,
  bpmKeySummary,
  chromagram,
  detectKey,
  detectTempo,
  keyCandidates,
  tapTempo,
} from "./bpm-key";

const SR = 44100;

function clickTrack(bpm: number, seconds: number, offset = 0.25): Float32Array {
  const out = new Float32Array(Math.floor(seconds * SR));
  const period = 60 / bpm;
  for (let t = offset; t < seconds; t += period) {
    const start = Math.floor(t * SR);
    for (let i = 0; i < 600 && start + i < out.length; i++) {
      // Short decaying burst, like a click / drum hit.
      out[start + i] =
        (out[start + i] ?? 0) + Math.sin((2 * Math.PI * 1800 * i) / SR) * Math.exp(-i / 90) * 0.9;
    }
  }
  return out;
}

function chord(freqs: number[], seconds: number): Float32Array {
  const out = new Float32Array(Math.floor(seconds * SR));
  for (let i = 0; i < out.length; i++) {
    let v = 0;
    for (const f of freqs) v += Math.sin((2 * Math.PI * f * i) / SR);
    // Gentle amplitude wobble so frames vary a little.
    out[i] = (v / freqs.length) * 0.7 * (0.85 + 0.15 * Math.sin((2 * Math.PI * 0.5 * i) / SR));
  }
  return out;
}

describe("detectTempo", () => {
  it("finds 120 BPM in a click track", () => {
    const t = detectTempo(clickTrack(120, 12), SR);
    expect(t).not.toBeNull();
    expect(Math.abs(t!.bpm - 120)).toBeLessThan(3);
    expect(t!.confidence).toBeGreaterThan(0.3);
    expect(t!.confidence).toBeLessThanOrEqual(1);
    expect(t!.periodSeconds).toBeCloseTo(0.5, 1);
    expect(t!.halfBpm).toBeCloseTo(60, 0);
    expect(t!.doubleBpm).toBeCloseTo(240, 0);
  });

  it("finds 90 BPM and the first-beat offset", () => {
    const t = detectTempo(clickTrack(90, 14, 0.4), SR);
    expect(t).not.toBeNull();
    expect(Math.abs(t!.bpm - 90)).toBeLessThan(3);
    // Offset is modulo the period (0.667s): 0.4s from the start.
    const err = Math.min(
      Math.abs(t!.firstBeatOffsetSeconds - 0.4),
      Math.abs(t!.firstBeatOffsetSeconds - 0.4 + t!.periodSeconds),
    );
    expect(err).toBeLessThan(0.08);
  });

  it("returns null for silence and junk", () => {
    expect(detectTempo(new Float32Array(SR * 4), SR)).toBeNull();
    expect(detectTempo(new Float32Array(100), SR)).toBeNull();
    expect(detectTempo(clickTrack(120, 4), 0)).toBeNull();
  });
});

describe("detectKey", () => {
  it("reads a C major chord as C major", () => {
    // C4 E4 G4 C5
    const k = detectKey(chord([261.63, 329.63, 392.0, 523.25], 6), SR);
    expect(k).not.toBeNull();
    expect(k!.top[0]?.name).toBe("C major");
    expect(k!.top[0]?.relative).toBe("A minor");
    expect(k!.top).toHaveLength(3);
    expect(k!.top[0]?.score ?? 0).toBeGreaterThan(k!.top[1]?.score ?? 0);
  });

  it("reads an A minor chord as A minor or its relative C major in top 3", () => {
    // A3 C4 E4 A4
    const k = detectKey(chord([220.0, 261.63, 329.63, 440.0], 6), SR);
    expect(k).not.toBeNull();
    const names = k!.top.map((c) => c.name);
    expect(names).toContain("A minor");
    expect(["A minor", "C major"]).toContain(names[0]);
  });

  it("returns null for silence; chroma sums to 1", () => {
    expect(detectKey(new Float32Array(SR * 2), SR)).toBeNull();
    const chroma = chromagram(chord([261.63, 329.63, 392.0], 4), SR);
    expect(chroma).not.toBeNull();
    expect(chroma!.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    // C (0), E (4), G (7) carry the most energy.
    const sorted = [...chroma!].sort((a, b) => b - a);
    expect(sorted[0]).toBeGreaterThan(0.15);
  });

  it("keyCandidates covers all 24 keys with bounded scores", () => {
    const all = keyCandidates(new Array(12).fill(1 / 12));
    expect(all).toHaveLength(24);
    for (const c of all) {
      expect(c.score).toBeGreaterThanOrEqual(-1);
      expect(c.score).toBeLessThanOrEqual(1);
    }
  });
});

describe("tapTempo + summary", () => {
  it("computes BPM from taps and resets after a gap", () => {
    expect(tapTempo([0, 500, 1000, 1500])).toBeCloseTo(120, 0);
    expect(tapTempo([0])).toBeNull();
    expect(tapTempo([])).toBeNull();
    // Old taps at 60 BPM, then a fresh run at 120.
    expect(tapTempo([0, 1000, 5000, 5500, 6000])).toBeCloseTo(120, 0);
  });

  it("analyseBpmKey + summary are honest on silence", () => {
    const r = analyseBpmKey([new Float32Array(SR * 3)], SR);
    expect(r.tempo).toBeNull();
    expect(r.key).toBeNull();
    const s = bpmKeySummary(r, "quiet.wav");
    expect(s).toContain("no steady beat");
    expect(s).toContain("Estimates");
  });

  it("summary includes tempo and key when found", () => {
    const mix = clickTrack(120, 10);
    const pad = chord([261.63, 329.63, 392.0], 10);
    for (let i = 0; i < mix.length; i++) mix[i] = (mix[i] ?? 0) * 0.7 + (pad[i] ?? 0) * 0.5;
    const r = analyseBpmKey([mix, mix], SR);
    expect(r.tempo).not.toBeNull();
    expect(Math.abs(r.tempo!.bpm - 120)).toBeLessThan(4);
    const s = bpmKeySummary(r, "song.wav");
    expect(s).toMatch(/BPM/);
    expect(s).toMatch(/Key:/);
  });
});
