import { describe, expect, it } from "vitest";
import {
  activeLineIndex,
  buildLrc,
  buildSrt,
  buildVtt,
  distributeEvenly,
  estimateWordTimes,
  formatLrcTime,
  lrcFileName,
  lrcTimelineKey,
  lyricsToLines,
  nudgeLine,
  parseLrc,
  parseSrt,
  parseTimeInput,
  readLrcTimelineHandoff,
  stampNextLine,
  stampedCount,
  undoLastStamp,
} from "./lrc-maker";

const meta = { title: "Test Song", artist: "Jeff", album: "" };

describe("lrc-maker", () => {
  it("splits pasted lyrics, keeping inner blank breaks", () => {
    const lines = lyricsToLines("\nFirst line\n\nSecond line\n");
    expect(lines.map((l) => l.text)).toEqual(["First line", "", "Second line"]);
    expect(stampedCount(lines)).toEqual({ stamped: 0, sung: 2 });
  });

  it("formats and parses LRC times", () => {
    expect(formatLrcTime(0)).toBe("00:00.00");
    expect(formatLrcTime(65.25)).toBe("01:05.25");
    expect(formatLrcTime(3599.999)).toBe("60:00.00");
    expect(parseTimeInput("1:05.25")).toBeCloseTo(65.25);
    expect(parseTimeInput("12.5")).toBe(12.5);
    expect(parseTimeInput("junk")).toBeNull();
  });

  it("stamps in order, skipping blanks, and undoes", () => {
    let lines = lyricsToLines("One\n\nTwo\nThree");
    let result = stampNextLine(lines, 5, 60);
    expect(result.stampedIndex).toBe(0);
    lines = result.lines;
    result = stampNextLine(lines, 9, 60);
    expect(result.stampedIndex).toBe(2);
    lines = undoLastStamp(result.lines);
    expect(lines[2]?.start).toBeNull();
    expect(lines[0]?.start).toBe(5);
  });

  it("nudges clamp to the recording bounds", () => {
    const lines = lyricsToLines("One\nTwo");
    const stamped = stampNextLine(lines, 0.2, 60).lines;
    expect(nudgeLine(stamped, 0, -0.5, 60)[0]?.start).toBe(0);
    expect(nudgeLine(stamped, 0, 100, 60)[0]?.start).toBe(60);
    expect(nudgeLine(stamped, 1, 0.5, 60)[1]?.start).toBeNull();
  });

  it("distributes evenly across the window", () => {
    const lines = distributeEvenly(lyricsToLines("A\nB\nC\nD"), 0, 40);
    expect(lines.map((l) => l.start)).toEqual([0, 10, 20, 30]);
  });

  it("round-trips LRC with metadata", () => {
    let lines = lyricsToLines("Hello world\nSecond line");
    lines = stampNextLine(lines, 3.5, 60).lines;
    lines = stampNextLine(lines, 7.25, 60).lines;
    const lrc = buildLrc(lines, meta, { duration: 60 });
    expect(lrc).toContain("[ti:Test Song]");
    expect(lrc).toContain("[ar:Jeff]");
    expect(lrc).toContain("[00:03.50]Hello world");
    const parsed = parseLrc(lrc);
    expect(parsed.meta.title).toBe("Test Song");
    expect(parsed.meta.artist).toBe("Jeff");
    expect(parsed.lines.map((l) => [l.start, l.text])).toEqual([
      [3.5, "Hello world"],
      [7.25, "Second line"],
    ]);
  });

  it("parses repeated stamps and enhanced word tags", () => {
    const parsed = parseLrc("[00:01.00][00:20.00]Chorus <00:20.50>again\nplain line");
    expect(parsed.lines.filter((l) => l.text.startsWith("Chorus"))).toHaveLength(2);
    expect(parsed.lines[0]?.text).toBe("Chorus again");
  });

  it("enhanced LRC labels word timings as estimated", () => {
    const lines = stampNextLine(lyricsToLines("one two three"), 10, 60).lines;
    const lrc = buildLrc(lines, meta, { duration: 16, enhancedWords: true });
    expect(lrc).toContain("estimated");
    expect(lrc).toMatch(/\[00:10\.00\]<00:10\.00>one <00:1[12]\.\d\d>two/);
    const words = estimateWordTimes("a longerword", 0, 10);
    expect(words[0]?.start).toBe(0);
    expect(words[1]?.start).toBeGreaterThan(0);
    expect(words[1]?.start).toBeLessThan(5);
  });

  it("converts to SRT and VTT with next-line ends", () => {
    let lines = lyricsToLines("First\nSecond");
    lines = stampNextLine(lines, 1, 60).lines;
    lines = stampNextLine(lines, 4, 60).lines;
    const srt = buildSrt(lines, 60);
    expect(srt).toContain("00:00:01,000 --> 00:00:04,000");
    expect(srt).toContain("00:00:04,000 --> 00:00:08,000");
    const vtt = buildVtt(lines, 60);
    expect(vtt.startsWith("WEBVTT")).toBe(true);
    expect(vtt).toContain("00:00:01.000 --> 00:00:04.000");
    // SRT import reads it back.
    const back = parseSrt(srt);
    expect(back.map((l) => [l.start, l.text])).toEqual([
      [1, "First"],
      [4, "Second"],
    ]);
  });

  it("active line follows playback time", () => {
    let lines = lyricsToLines("A\nB\nC");
    lines = stampNextLine(lines, 2, 60).lines;
    lines = stampNextLine(lines, 5, 60).lines;
    expect(activeLineIndex(lines, 1)).toBe(-1);
    expect(activeLineIndex(lines, 2)).toBe(0);
    expect(activeLineIndex(lines, 9)).toBe(1);
  });

  it("file names and timeline handoff validation", () => {
    expect(lrcFileName(meta, "lrc")).toBe("Jeff - Test Song.lrc");
    expect(lrcFileName({ title: "", artist: "", album: "" }, "srt")).toBe("lyrics.srt");
    expect(lrcTimelineKey("u1")).toBe("vocalis:lrc-timeline:u1");
    const good = { title: "Song", captions: [{ start: 1, end: 3, text: "Hi" }] };
    expect(readLrcTimelineHandoff(JSON.stringify(good))).toEqual(good);
    expect(readLrcTimelineHandoff(JSON.stringify({ title: "x", captions: [] }))).toBeNull();
    expect(
      readLrcTimelineHandoff(
        JSON.stringify({ title: "x", captions: [{ start: 3, end: 1, text: "Hi" }] }),
      ),
    ).toBeNull();
    expect(readLrcTimelineHandoff("not json")).toBeNull();
  });
});
