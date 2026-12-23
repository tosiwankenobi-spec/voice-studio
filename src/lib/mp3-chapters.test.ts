import { describe, expect, it } from "vitest";
import {
  chapteredFileName,
  chaptersToText,
  mp3ChaptersSummary,
  parseChapterText,
  parseChapterTime,
  parseMp3Chapters,
  sanitizeMp3Chapters,
  stripMp3Chapters,
  validateMp3Chapters,
  writeMp3Chapters,
} from "./mp3-chapters";
import { mp3AudioBytes, parseMp3Tags, writeMp3Tags } from "./tag-editor";

// Minimal fake MP3 audio: frame-sync-ish bytes the tag code preserves.
const AUDIO = new Uint8Array([
  0xff,
  0xfb,
  0x90,
  0x00,
  ...Array.from({ length: 200 }, (_, i) => i % 251),
]);

const CHAPTERS = [
  { start: 0, title: "Intro" },
  { start: 65, title: "Main topic — café ☕" },
  { start: 3723, title: "Finale" },
];

describe("mp3 chapters", () => {
  it("writes and reads back CHAP/CTOC chapters round-trip", () => {
    const out = writeMp3Chapters(AUDIO, CHAPTERS, 3900);
    expect(out).not.toBeNull();
    const back = parseMp3Chapters(out!);
    expect(back).toEqual([
      { start: 0, end: 65, title: "Intro" },
      { start: 65, end: 3723, title: "Main topic — café ☕" },
      { start: 3723, end: 3900, title: "Finale" },
    ]);
    // CTOC + CHAP frame ids are really in the tag.
    const text = new TextDecoder("latin1").decode(out!);
    expect(text).toContain("CTOC");
    expect(text).toContain("CHAP");
  });

  it("preserves audio bytes exactly and existing tags", () => {
    const tagged = writeMp3Tags(AUDIO, {
      title: "Episode 12",
      artist: "Verolane",
      album: "",
      track: "",
      year: "2026",
      genre: "Podcast",
      comment: "",
      cover: null,
    });
    const out = writeMp3Chapters(tagged, CHAPTERS, 3900)!;
    expect(mp3AudioBytes(out)).toEqual(AUDIO);
    const tags = parseMp3Tags(out);
    expect(tags.title).toBe("Episode 12");
    expect(tags.artist).toBe("Verolane");
    expect(tags.genre).toBe("Podcast");
    expect(parseMp3Chapters(out)).toHaveLength(3);
  });

  it("replacing chapters drops the old set, stripping removes them", () => {
    const once = writeMp3Chapters(AUDIO, CHAPTERS, 3900)!;
    const twice = writeMp3Chapters(once, [{ start: 0, title: "Only" }], 3900)!;
    expect(parseMp3Chapters(twice)).toEqual([{ start: 0, end: 3900, title: "Only" }]);
    const stripped = stripMp3Chapters(twice)!;
    expect(parseMp3Chapters(stripped)).toEqual([]);
    expect(mp3AudioBytes(stripped)).toEqual(AUDIO);
  });

  it("rejects non-MP3 bytes and invalid chapter lists", () => {
    expect(writeMp3Chapters(new Uint8Array([1, 2, 3]), CHAPTERS)).toBeNull();
    expect(writeMp3Chapters(AUDIO, [{ start: 30, title: "Late start" }])).toBeNull();
    expect(
      writeMp3Chapters(AUDIO, [
        { start: 0, title: "A" },
        { start: 0, title: "B" },
      ]),
    ).toBeNull();
    expect(writeMp3Chapters(AUDIO, CHAPTERS, 100)).toBeNull(); // past the end
  });

  it("parses YouTube / chapters.txt timestamp lines and reports junk", () => {
    const parsed = parseChapterText(
      "00:00 Intro\n04:35 - Main topic\n[1:02:03] Finale\n\n# comment\nnot a chapter\n",
    );
    expect(parsed.chapters).toEqual([
      { start: 0, title: "Intro" },
      { start: 275, title: "Main topic" },
      { start: 3723, title: "Finale" },
    ]);
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]).toContain("Line 6");
    expect(chaptersToText(parsed.chapters)).toBe("00:00 Intro\n04:35 Main topic\n1:02:03 Finale\n");
  });

  it("parses chapter times in every accepted shape", () => {
    expect(parseChapterTime("00:00")).toBe(0);
    expect(parseChapterTime("04:35")).toBe(275);
    expect(parseChapterTime("1:02:03")).toBe(3723);
    expect(parseChapterTime("00:10.5")).toBe(10.5);
    expect(parseChapterTime("90")).toBe(90);
    expect(parseChapterTime("[02:00]")).toBe(120);
    expect(parseChapterTime("soon")).toBeNull();
    expect(parseChapterTime("99:99")).toBeNull();
    expect(parseChapterTime("")).toBeNull();
  });

  it("validates first-at-zero, increasing starts and duration bounds", () => {
    expect(validateMp3Chapters(CHAPTERS, 3900)).toEqual([]);
    expect(validateMp3Chapters([])[0]).toContain("at least one");
    expect(validateMp3Chapters([{ start: 12, title: "Late" }])[0]).toContain("00:00");
    expect(
      validateMp3Chapters([
        { start: 0, title: "A" },
        { start: 60, title: "B" },
        { start: 30, title: "C" },
      ]).some((e) => e.includes("must start after")),
    ).toBe(true);
    expect(validateMp3Chapters(CHAPTERS, 100).some((e) => e.includes("past the end"))).toBe(true);
    // Unknown duration skips the bounds check.
    expect(validateMp3Chapters(CHAPTERS, null)).toEqual([]);
  });

  it("sanitizes titles and labels summaries/filenames", () => {
    expect(sanitizeMp3Chapters([{ start: -5, title: "  " }, null as never])).toEqual([
      { start: 0, title: "Chapter 1" },
      { start: 0, title: "Chapter 2" },
    ]);
    expect(mp3ChaptersSummary(CHAPTERS)).toContain("3 chapters");
    expect(mp3ChaptersSummary([])).toBe("No chapters");
    expect(chapteredFileName("episode.mp3")).toBe("episode - chapters.mp3");
    expect(chapteredFileName("C:\\shows\\ep 1.wav")).toBe("ep 1 - chapters.mp3");
  });

  it("reads chapters written by other tools (CTOC order honoured)", () => {
    // Hand-build a tag with CHAP frames out of order + CTOC ordering them.
    const chap = (id: string, startMs: number, endMs: number, title: string) => {
      const body: number[] = [...id].map((c) => c.charCodeAt(0));
      body.push(0);
      for (const v of [startMs, endMs, 0xffffffff, 0xffffffff])
        body.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
      const tit2: number[] = [0x54, 0x49, 0x54, 0x32, 0, 0, 0, title.length + 1, 0, 0, 3];
      tit2.push(...[...title].map((c) => c.charCodeAt(0)));
      body.push(...tit2);
      const out = [
        0x43,
        0x48,
        0x41,
        0x50,
        0,
        0,
        (body.length >> 8) & 0xff,
        body.length & 0xff,
        0,
        0,
      ];
      return [...out, ...body];
    };
    const ctocBody = [
      ...[..."toc"].map((c) => c.charCodeAt(0)),
      0,
      3,
      2,
      ...[..."b"].map((c) => c.charCodeAt(0)),
      0,
      ...[..."a"].map((c) => c.charCodeAt(0)),
      0,
    ];
    const ctoc = [0x43, 0x54, 0x4f, 0x43, 0, 0, 0, ctocBody.length, 0, 0, ...ctocBody];
    const frames = [
      ...ctoc,
      ...chap("a", 60000, 120000, "Second"),
      ...chap("b", 0, 60000, "First"),
    ];
    const tag = new Uint8Array(10 + frames.length + AUDIO.length);
    tag.set([0x49, 0x44, 0x33, 3, 0, 0], 0);
    tag[6] = (frames.length >> 21) & 0x7f;
    tag[7] = (frames.length >> 14) & 0x7f;
    tag[8] = (frames.length >> 7) & 0x7f;
    tag[9] = frames.length & 0x7f;
    tag.set(frames, 10);
    tag.set(AUDIO, 10 + frames.length);
    expect(parseMp3Chapters(tag)).toEqual([
      { start: 0, end: 60, title: "First" },
      { start: 60, end: 120, title: "Second" },
    ]);
  });
});
