import { describe, expect, it } from "vitest";
import {
  ELEVENLABS_MONTHLY_CHAR_CAPS,
  elevenLabsBlock,
  elevenLabsChars,
  elevenLabsRemaining,
} from "./costs";
import { estimateElevenLabsCostUsd } from "./owner.server";

describe("ElevenLabs monthly character caps", () => {
  it("gives trial a small cap and full a higher one", () => {
    expect(ELEVENLABS_MONTHLY_CHAR_CAPS.trial).toBe(5_000);
    expect(ELEVENLABS_MONTHLY_CHAR_CAPS.full).toBe(100_000);
  });
  it("allows generation that fits, including exactly at the cap", () => {
    expect(elevenLabsBlock("trial", 4_900, 100)).toBeNull();
    expect(elevenLabsBlock("full", 0, 100_000)).toBeNull();
    expect(elevenLabsBlock("trial", 5_000, 0)).toBeNull();
  });
  it("hard-stops generation that would exceed the cap", () => {
    expect(elevenLabsBlock("trial", 4_900, 101)).toMatch(/100 left/);
    expect(elevenLabsBlock("trial", 5_000, 1)).toMatch(/upgrade/);
    expect(elevenLabsBlock("full", 99_999, 2)).toMatch(/resets on the 1st/);
  });
  it("counts cloned/library speech and premium previews, not stock voices", () => {
    expect(
      elevenLabsChars([
        { kind: "cloned_tts", units: 1200 },
        { kind: "elevenlabs_preview", units: 200 },
        { kind: "tts", units: 5000 },
        { kind: "tts_preview", units: 200 },
      ]),
    ).toBe(1400);
  });
  it("reports remaining and estimates provider cost", () => {
    expect(elevenLabsRemaining("trial", 1400)).toBe(3600);
    expect(elevenLabsRemaining("trial", 9999)).toBe(0);
    expect(estimateElevenLabsCostUsd(10_000)).toBeCloseTo(3);
    expect(estimateElevenLabsCostUsd(0)).toBe(0);
  });
});
