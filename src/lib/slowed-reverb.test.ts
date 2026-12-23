import { describe, expect, it } from "vitest";
import {
  matchingSlowedReverbPreset,
  renderSlowedReverb,
  sanitizeSlowedReverb,
  slowedOutputSeconds,
  slowedReverbFileName,
  slowedReverbLabel,
  SLOWED_REVERB_PRESETS,
} from "./slowed-reverb";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";

const SR = 44100;

function tone(seconds: number, freq = 440, amp = 0.3): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

const crossings = (ch: Float32Array) => {
  let n = 0;
  for (let i = 1; i < ch.length; i++) if (ch[i - 1]! < 0 !== ch[i]! < 0) n++;
  return n;
};
const peak = (ch: Float32Array) => {
  let m = 0;
  for (const v of ch) m = Math.max(m, Math.abs(v));
  return m;
};

describe("slowed + reverb maker", () => {
  it("speed 1 + reverb 0 + bass 0 is exact identity, shape kept", () => {
    const mono = tone(0.5);
    const out = renderSlowedReverb([mono], SR, { speed: 1, reverb: 0, bassDb: 0 });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(mono);
    expect(out[0]).not.toBe(mono);
  });

  it("0.8x length is 1.25x input (dry)", () => {
    const src = tone(2);
    const [out] = renderSlowedReverb([src], SR, { speed: 0.8, reverb: 0, bassDb: 0 });
    expect(out!.length).toBe(Math.round(src.length / 0.8));
    expect(slowedOutputSeconds(2, { speed: 0.8, reverb: 0 })).toBeCloseTo(2.5, 5);
  });

  it("pitch drops with speed (zero crossings scale)", () => {
    const src = tone(1, 440);
    const [out] = renderSlowedReverb([src], SR, { speed: 0.7, reverb: 0, bassDb: 0 });
    // Same number of cycles spread over longer time => crossings/sec drops ~0.7x.
    const inRate = crossings(src);
    const outRate = crossings(out!) / (out!.length / SR);
    expect(outRate).toBeLessThan(inRate * 0.8);
    expect(outRate).toBeGreaterThan(inRate * 0.6);
  });

  it("reverb tail extends past an impulse and output length includes decay", () => {
    const src = new Float32Array(SR);
    src[Math.floor(SR * 0.1)] = 0.9;
    const [out] = renderSlowedReverb([src], SR, {
      speed: 1,
      reverb: 60,
      decaySec: 2,
      bassDb: 0,
    });
    expect(out!.length).toBe(src.length + 2 * SR - 1);
    let tail = 0;
    for (let i = src.length; i < out!.length; i++) tail += out![i]! * out![i]!;
    expect(tail).toBeGreaterThan(0);
    const [dry] = renderSlowedReverb([src], SR, { speed: 1, reverb: 0, bassDb: 0 });
    expect(dry!.length).toBe(src.length);
  });

  it("limiter ceiling holds on hot input at full settings", () => {
    const hot = tone(1, 110, 0.99);
    const out = renderSlowedReverb([hot, hot], SR, {
      speed: 0.7,
      reverb: 100,
      decaySec: 3,
      bassDb: 12,
    });
    for (const ch of out) expect(peak(ch)).toBeLessThanOrEqual(0.8913);
  });

  it("presets, sanitize, labels", () => {
    expect(SLOWED_REVERB_PRESETS).toHaveLength(4);
    for (const p of SLOWED_REVERB_PRESETS) {
      expect(matchingSlowedReverbPreset(p.settings)?.id).toBe(p.id);
    }
    expect(sanitizeSlowedReverb({ speed: 99 }).speed).toBe(1.4);
    expect(sanitizeSlowedReverb({ speed: Number.NaN }).speed).toBe(0.85);
    expect(slowedReverbLabel({ speed: 0.85, reverb: 45, decaySec: 3, bassDb: 4 })).toBe(
      "Slowed + reverb · 0.85x",
    );
    expect(slowedReverbFileName("song.mp3", "wav")).toBe("song-slowed-reverb.wav");
  });

  it("registered in the tool finder", () => {
    expect(STUDIO_TOOLS.some((t) => t.id === "slowed-reverb")).toBe(true);
    expect(searchTools("slowed reverb").map((t) => t.id)).toContain("slowed-reverb");
  });
});
