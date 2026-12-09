import { expect, it } from "vitest";
import { clipWords, suggestClips } from "./social-clips";

it("suggests distinct moments with editable source ranges and titles", () => {
  const words = Array.from({ length: 90 }, (_, i) => ({ w: i % 10 === 9 ? "lesson." : "Why", s: i, e: i + 0.8 }));
  const clips = suggestClips(words);
  expect(clips).toHaveLength(3);
  expect(clips[0]?.start).toBe(0);
  for (const [i, clip] of clips.entries()) {
    expect(clip.end).toBeGreaterThan(clip.start);
    expect(clip.title).toContain("Why");
    if (i > 0) expect(clip.start).toBeGreaterThanOrEqual(clips[i - 1]?.end ?? Infinity);
  }
});
it("rebases actual word timings to the chosen clip and preserves speaker labels", () => {
  expect(clipWords([{ w: "hello", s: 5, e: 6, sp: "speaker_0" }, { w: "there", s: 6, e: 7 }, { w: "outside", s: 9, e: 10 }], 5.5, 6.5)).toEqual([
    { w: "hello", s: 0, e: 0.5, sp: "speaker_0" }, { w: "there", s: 0.5, e: 1 },
  ]);
});
it("rejects invalid ranges rather than exporting an empty clip", () => {
  expect(() => clipWords([], 4, 3)).toThrow("end time");
  expect(() => clipWords([], NaN, 3)).toThrow("end time");
});