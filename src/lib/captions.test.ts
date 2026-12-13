import { describe, expect, it } from "vitest";
import { alignmentToWords, buildCues, captionFile, captionWords, cueAt, estimateWordTimes, normalizeAlignment, toSrt, toVtt, wrapLines } from "./captions";

describe("captions", () => {
  it("spreads estimated word times across the clip in order", () => {
    const w = estimateWordTimes("Hello there, friend. How are you?", 3, 10);
    expect(w).toHaveLength(6);
    expect(w[0]!.s).toBeGreaterThanOrEqual(10);
    expect(w[5]!.e).toBeLessThanOrEqual(13);
    for (let i = 1; i < w.length; i++) expect(w[i]!.s).toBeGreaterThanOrEqual(w[i - 1]!.e - 1e-9);
    expect(estimateWordTimes("", 3)).toEqual([]);
  });
  it("breaks cues at sentence ends and style limits", () => {
    const words = estimateWordTimes("One two three four five six. Seven eight.", 4);
    const karaoke = buildCues(words, "karaoke");
    expect(karaoke.map((c) => c.text)).toEqual(["One two three four", "five six.", "Seven eight."]);
    expect(buildCues(words, "bold").every((c) => c.words.length <= 3)).toBe(true);
    expect(buildCues(words, "subtitle").map((c) => c.text)).toEqual([
      "One two three four five six.",
      "Seven eight.",
    ]);
    expect(buildCues(words, "none")).toEqual([]);
  });
  it("holds a cue briefly so captions don't flicker between words", () => {
    const cues = buildCues(estimateWordTimes("Hi. There.", 2), "karaoke");
    expect(cues[0]!.e).toBeGreaterThan(cues[0]!.words[0]!.e);
    expect(cueAt(cues, cues[1]!.s + 0.01)?.text).toBe("There.");
  });
  it("wraps lines and writes valid SRT", () => {
    expect(wrapLines("a b c d e f g h", 5)).toEqual(["a b c", "d e f g h"]);
    expect(
      toSrt([
        { text: "Hello world", s: 0, e: 1.5 },
        { text: "Again", s: 61.25, e: 62 },
      ]),
    ).toBe(
      "1\n00:00:00,000 --> 00:00:01,500\nHello world\n\n2\n00:01:01,250 --> 00:01:02,000\nAgain\n",
    );
  });
  it("groups ElevenLabs character alignment into real word timings", () => {
    const text = "Hello, world!";
    const alignment = {
      characters: [...text],
      character_start_times_seconds: [...text].map((_, i) => i * 0.1),
      character_end_times_seconds: [...text].map((_, i) => i * 0.1 + 0.1),
    };
    const words = alignmentToWords(alignment);
    expect(words.map((w) => w.w)).toEqual(["Hello,", "world!"]);
    expect(words[0]!.e).toBeCloseTo(0.6);
    expect(words[1]!.s).toBeCloseTo(0.7);
    expect(words[1]!.e).toBeCloseTo(1.3);
    expect(alignmentToWords(alignment, 10)[0]!.s).toBe(10);
    expect(normalizeAlignment({ characters: ["a"] })).toBeNull();
    expect(alignmentToWords(null)).toEqual([]);
  });
  it("strips break tags from alignment caption text", () => {
    const text = 'Hi<break time="0.5s"/>there';
    const alignment = {
      characters: [...text],
      character_start_times_seconds: [...text].map((_, i) => i * 0.1),
      character_end_times_seconds: [...text].map((_, i) => i * 0.1 + 0.1),
    };
    expect(alignmentToWords(alignment).map((w) => w.w)).toEqual(["Hi", "there"]);
  });
  it("writes WebVTT and prefers real timings over estimates", () => {
    const words = [{ w: "Real", s: 0.25, e: 0.75 }, { w: "timing.", s: 0.8, e: 1.4 }];
    expect(toVtt([{ text: "Real timing.", s: 0.25, e: 1.4 }])).toBe(
      "WEBVTT\n\n00:00:00.250 --> 00:00:01.400\nReal timing.\n",
    );
    expect(captionWords({ text: "Real timing.", seconds: 99, words })).toEqual(words);
    expect(captionFile({ text: "Real timing.", words, format: "srt" })).toContain("00:00:00,250");
    // Gemini fallback: no words/alignment, so timings are estimated from duration.
    const estimated = captionWords({ text: "Hello there.", seconds: 2 });
    expect(estimated).toHaveLength(2);
    expect(estimated[1]!.e).toBeLessThanOrEqual(2);
  });
});
