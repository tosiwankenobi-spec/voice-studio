import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHAPTER_SETTINGS,
  chapterFileNames,
  chaptersZipName,
  defaultChapterTitle,
  detectChapters,
  formatChapterTime,
  formatYoutubeTime,
  readPublishChaptersHandoff,
  sanitizeChapterSettings,
  sliceChapter,
  youtubeChapterWarnings,
  youtubeChaptersText,
} from "./chapters";

/** Synthetic mono audio at 100 Hz: 1 sample = 1 analysis window. */
const SR = 100;
function audio(segments: Array<{ seconds: number; level: number }>): Float32Array[] {
  const total = segments.reduce((a, s) => a + Math.round(s.seconds * SR), 0);
  const ch = new Float32Array(total);
  let at = 0;
  for (const seg of segments) {
    const n = Math.round(seg.seconds * SR);
    ch.fill(seg.level, at, at + n);
    at += n;
  }
  return [ch];
}
const tone = (seconds: number) => ({ seconds, level: 0.5 });
const quiet = (seconds: number) => ({ seconds, level: 0 });

describe("detectChapters", () => {
  it("splits at a long interior pause, break at the pause midpoint", () => {
    const plan = detectChapters(
      audio([tone(30), quiet(4), tone(30)]),
      SR,
      DEFAULT_CHAPTER_SETTINGS,
    );
    expect(plan.chapters).toHaveLength(2);
    expect(plan.chapters[0]).toMatchObject({ start: 0, end: 32, seconds: 32, pauseSeconds: null });
    expect(plan.chapters[1]!.start).toBeCloseTo(32);
    expect(plan.chapters[1]!.pauseSeconds).toBeCloseTo(4);
    expect(plan.allSilent).toBe(false);
  });

  it("ignores pauses shorter than the minimum", () => {
    const plan = detectChapters(audio([tone(30), quiet(1), tone(30)]), SR, {
      ...DEFAULT_CHAPTER_SETTINGS,
      minPause: 2,
    });
    expect(plan.chapters).toHaveLength(1);
  });

  it("merges a short opening segment instead of making a tiny chapter", () => {
    const plan = detectChapters(audio([tone(5), quiet(4), tone(40)]), SR, {
      ...DEFAULT_CHAPTER_SETTINGS,
      minChapter: 20,
    });
    expect(plan.chapters).toHaveLength(1);
  });

  it("merges a short tail into the previous chapter", () => {
    const plan = detectChapters(audio([tone(40), quiet(4), tone(5)]), SR, {
      ...DEFAULT_CHAPTER_SETTINGS,
      minChapter: 20,
    });
    expect(plan.chapters).toHaveLength(1);
  });

  it("skips a break that would leave a short middle chapter", () => {
    // 30s, pause, 10s, pause, 30s with minChapter 20: first break ends a
    // 32s chapter and leaves 42s, so it is accepted; the second break
    // would end a 12s chapter, so it merges.
    const plan = detectChapters(
      audio([tone(30), quiet(4), tone(10), quiet(4), tone(30)]),
      SR,
      DEFAULT_CHAPTER_SETTINGS,
    );
    expect(plan.chapters).toHaveLength(2);
    expect(plan.chapters[1]!.seconds).toBeCloseTo(46);
  });

  it("leading/trailing silence never creates a chapter", () => {
    const plan = detectChapters(audio([quiet(5), tone(40), quiet(5)]), SR, {
      ...DEFAULT_CHAPTER_SETTINGS,
      minChapter: 5,
    });
    expect(plan.chapters).toHaveLength(1);
  });

  it("all-silent clip is one chapter flagged allSilent", () => {
    const plan = detectChapters(audio([quiet(60)]), SR, DEFAULT_CHAPTER_SETTINGS);
    expect(plan.allSilent).toBe(true);
    expect(plan.chapters).toHaveLength(1);
  });

  it("empty audio yields no chapters", () => {
    expect(detectChapters([new Float32Array(0)], SR, DEFAULT_CHAPTER_SETTINGS).chapters).toEqual(
      [],
    );
  });

  it("threshold decides what counts as a pause", () => {
    // Room tone at -40 dBFS: silent at -35 threshold, speech at -45.
    const roomTone = { seconds: 4, level: 0.01 };
    const strict = detectChapters(audio([tone(30), roomTone, tone(30)]), SR, {
      ...DEFAULT_CHAPTER_SETTINGS,
      thresholdDb: -35,
    });
    const loose = detectChapters(audio([tone(30), roomTone, tone(30)]), SR, {
      ...DEFAULT_CHAPTER_SETTINGS,
      thresholdDb: -45,
    });
    expect(strict.chapters).toHaveLength(2);
    expect(loose.chapters).toHaveLength(1);
  });

  it("caps chapters and reports dropped breaks", () => {
    const segments: Array<{ seconds: number; level: number }> = [];
    for (let i = 0; i < 60; i++) segments.push(tone(2), quiet(2));
    segments.push(tone(2));
    const plan = detectChapters(audio(segments), SR, {
      thresholdDb: -45,
      minPause: 1,
      minChapter: 1,
    });
    expect(plan.chapters).toHaveLength(50);
    expect(plan.droppedBreaks).toBeGreaterThan(0);
  });
});

describe("sliceChapter", () => {
  it("slices exactly the chapter samples, as a copy", () => {
    const channels = audio([tone(10), quiet(2), tone(10)]);
    const plan = detectChapters(channels, SR, { ...DEFAULT_CHAPTER_SETTINGS, minChapter: 5 });
    const second = sliceChapter(channels, SR, plan.chapters[1]!);
    expect(second[0]!.length).toBe(Math.round(plan.chapters[1]!.seconds * SR));
    second[0]![0] = 9;
    expect(channels[0]![Math.round(plan.chapters[1]!.start * SR)]).not.toBe(9);
  });
});

describe("timestamps and chapters.txt", () => {
  it("formats m:ss and h:mm:ss", () => {
    expect(formatChapterTime(0)).toBe("0:00");
    expect(formatChapterTime(65)).toBe("1:05");
    expect(formatChapterTime(3723)).toBe("1:02:03");
    expect(formatYoutubeTime(0)).toBe("00:00");
    expect(formatYoutubeTime(275)).toBe("04:35");
    expect(formatYoutubeTime(3723)).toBe("1:02:03");
  });

  it("forces the first chapter to 00:00 and cleans titles", () => {
    const text = youtubeChaptersText(
      [{ start: 3 }, { start: 95 }, { start: 400 }],
      ["  Intro  ", "", "Deep\n dive"],
    );
    expect(text).toBe("00:00 Intro\n01:35 Chapter 2\n06:40 Deep dive\n");
  });

  it("warns under 3 chapters and under 10 seconds", () => {
    expect(youtubeChapterWarnings([{ seconds: 60 }, { seconds: 60 }])).toHaveLength(1);
    expect(youtubeChapterWarnings([{ seconds: 60 }, { seconds: 5 }, { seconds: 60 }])).toHaveLength(
      1,
    );
    expect(
      youtubeChapterWarnings([{ seconds: 60 }, { seconds: 60 }, { seconds: 60 }]),
    ).toHaveLength(0);
  });
});

describe("filenames and handoff", () => {
  it("numbers and slugifies split filenames, deduped", () => {
    expect(chapterFileNames(["Intro", "Intro", ""], "mp3")).toEqual([
      "01-intro.mp3",
      "02-intro.mp3",
      "03-chapter-3.mp3",
    ]);
    expect(chaptersZipName("Mary Celeste.wav")).toBe("Mary Celeste - chapters.zip");
    expect(defaultChapterTitle(0)).toBe("Chapter 1");
  });

  it("validates the Publish Kit handoff", () => {
    expect(readPublishChaptersHandoff("00:00 Intro\n04:35 Main\n")).toBe(
      "00:00 Intro\n04:35 Main\n",
    );
    expect(readPublishChaptersHandoff("hello world")).toBeNull();
    expect(readPublishChaptersHandoff(null)).toBeNull();
    expect(readPublishChaptersHandoff("x".repeat(20001))).toBeNull();
  });

  it("sanitizes junk settings", () => {
    expect(sanitizeChapterSettings({ thresholdDb: NaN, minPause: 99, minChapter: -5 })).toEqual({
      thresholdDb: -45,
      minPause: 10,
      minChapter: 1,
    });
  });
});
