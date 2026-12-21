import { describe, expect, it } from "vitest";
import {
  BUILT_IN_SOUNDS,
  SOUND_CATEGORIES,
  encodeWavSamples,
  loopCrossfade,
  normalizePeak,
  renderSound,
  searchSounds,
  soundById,
  tileLoop,
} from "./sounds";

const SR = 11025; // faster renders in tests; synthesis is sample-rate agnostic
const peak = (b: Float32Array) => {
  let m = 0;
  for (const v of b) m = Math.max(m, Math.abs(v));
  return m;
};

describe("built-in sounds catalog", () => {
  it("covers music beds and every SFX category", () => {
    expect(BUILT_IN_SOUNDS.filter((s) => s.kind === "music").length).toBeGreaterThanOrEqual(5);
    for (const category of SOUND_CATEGORIES)
      expect(BUILT_IN_SOUNDS.some((s) => s.category === category)).toBe(true);
    const ids = BUILT_IN_SOUNDS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("searches by name, tag and category", () => {
    expect(searchSounds("whoosh").map((s) => s.id)).toContain("sfx-whoosh");
    expect(searchSounds("", "Music beds").every((s) => s.kind === "music")).toBe(true);
    expect(searchSounds("podcast").length).toBeGreaterThan(0);
    expect(searchSounds("zzzz-nothing")).toEqual([]);
  });
});

describe("procedural rendering", () => {
  it("renders every sound at its natural length, audible and unclipped", { timeout: 30000 }, () => {
    for (const sound of BUILT_IN_SOUNDS) {
      const samples = renderSound(sound.id, undefined, SR);
      expect(Math.abs(samples.length / SR - sound.seconds)).toBeLessThan(0.05);
      expect(peak(samples)).toBeGreaterThan(sound.id === "sfx-room-tone" ? 0.08 : 0.3);
      expect(peak(samples)).toBeLessThanOrEqual(0.86);
    }
  });

  it("is deterministic — same sound, same samples", { timeout: 30000 }, () => {
    const a = renderSound("sfx-applause", undefined, SR);
    const b = renderSound("sfx-applause", undefined, SR);
    expect(Array.from(a.slice(0, 500))).toEqual(Array.from(b.slice(0, 500)));
    const m1 = renderSound("music-lofi", undefined, SR);
    const m2 = renderSound("music-lofi", undefined, SR);
    expect(peak(m1)).toBe(peak(m2));
  });

  it("tiles music beds and loopable ambience to a requested length", { timeout: 30000 }, () => {
    const bed = renderSound("music-calm-piano", 30, SR);
    expect(Math.abs(bed.length / SR - 30)).toBeLessThan(0.05);
    const rain = renderSound("sfx-rain", 20, SR);
    expect(Math.abs(rain.length / SR - 20)).toBeLessThan(0.05);
    // One-shot SFX ignore the length request.
    const ding = renderSound("sfx-ding", 30, SR);
    expect(Math.abs(ding.length / SR - soundById("sfx-ding")!.seconds)).toBeLessThan(0.05);
  });

  it("loops join without a click (head matches tail level)", { timeout: 30000 }, () => {
    for (const id of ["music-cinematic-pad", "music-upbeat", "sfx-rain", "sfx-room-tone"]) {
      const loop = renderSound(id, undefined, SR);
      const head = Math.abs(loop[10]!);
      const tail = Math.abs(loop[loop.length - 10]!);
      expect(Math.abs(head - tail)).toBeLessThan(0.25);
    }
  });

  it("rejects unknown sounds instead of faking one", () => {
    expect(() => renderSound("ai-generated-jazz")).toThrow(/Unknown built-in sound/);
  });
});

describe("synthesis helpers", () => {
  it("normalizePeak caps level without boosting silence", () => {
    expect(peak(normalizePeak(new Float32Array([2, -1, 0.5]), 0.8))).toBeCloseTo(0.8);
    expect(peak(normalizePeak(new Float32Array([0, 0]), 0.8))).toBe(0);
  });

  it("loopCrossfade truncates the fade tail and blends the head", () => {
    const buf = new Float32Array(1000).fill(0.5);
    const out = loopCrossfade(buf, 1000, 0.2);
    expect(out.length).toBe(800);
    expect(out[0]).toBeCloseTo(0.5);
  });

  it("tileLoop reaches exact length and fades the end", () => {
    const out = tileLoop(new Float32Array([0.5, -0.5]), 1000, 1);
    expect(out.length).toBe(1000);
    expect(Math.abs(out[out.length - 1]!)).toBeLessThan(0.01);
  });

  it("encodes a WAV blob of the right size and type", () => {
    const blob = encodeWavSamples(new Float32Array([0, 0.5, -0.5]), SR);
    expect(blob.type).toBe("audio/wav");
    expect(blob.size).toBe(44 + 3 * 2);
  });
});
