import { describe, expect, it } from "vitest";
import {
  activeSegment,
  applyTranslations,
  dubCaptionFile,
  dubSourceBlock,
  dubbingTimelineKey,
  joinedTranslation,
  nextDubStage,
  readDubbingTimelineHandoff,
  revoiceCredits,
  scaledSegments,
  segmentsFromText,
  segmentsFromWords,
  transcribeEstimate,
  translateCredits,
} from "./dubbing";

describe("dubbing estimates (costs.ts ledger)", () => {
  it("prices transcription + word timing honestly", () => {
    // 60s: transcription 1 + Scribe word timing 2 = 3 expected, +1 fallback worst.
    expect(transcribeEstimate(60)).toEqual({ base: 1, expected: 3, worst: 4 });
    expect(transcribeEstimate(8)).toEqual({ base: 1, expected: 2, worst: 3 });
    expect(transcribeEstimate(600)).toEqual({ base: 10, expected: 30, worst: 40 });
  });

  it("prices translation at 1 credit per 2,000 chars, min 1", () => {
    expect(translateCredits(100)).toBe(1);
    expect(translateCredits(2000)).toBe(1);
    expect(translateCredits(2001)).toBe(2);
  });

  it("prices revoice by voice kind and never counts emotion tags", () => {
    expect(revoiceCredits("stock", "x".repeat(100))).toBe(1);
    expect(revoiceCredits("stock", "x".repeat(1500))).toBe(6);
    expect(revoiceCredits("premium", "x".repeat(100))).toBe(2);
    expect(revoiceCredits("copied", "x".repeat(1000))).toBe(12);
    expect(revoiceCredits("stock", `[whispers] ${"x".repeat(990)}`)).toBe(4);
  });

  it("verification path stays within 3 credits: paste ~100 chars → French → stock", () => {
    const text =
      "Welcome back to the show. Today we are talking about saving money every single week.";
    expect(translateCredits(text.length) + revoiceCredits("stock", text)).toBeLessThanOrEqual(3);
  });
});

describe("pipeline state machine", () => {
  it("advances in order and refuses skips", () => {
    expect(nextDubStage("source", "transcribe")).toBe("transcribed");
    expect(nextDubStage("source", "translate")).toBe("source");
    expect(nextDubStage("transcribed", "translate")).toBe("translated");
    expect(nextDubStage("transcribed", "revoice")).toBe("transcribed");
    expect(nextDubStage("translated", "revoice")).toBe("revoiced");
  });

  it("edits invalidate only downstream stages", () => {
    expect(nextDubStage("revoiced", "edit-translation")).toBe("translated");
    expect(nextDubStage("revoiced", "edit-source")).toBe("transcribed");
    expect(nextDubStage("translated", "edit-source")).toBe("transcribed");
    expect(nextDubStage("source", "edit-source")).toBe("source");
    expect(nextDubStage("revoiced", "reset")).toBe("source");
  });
});

describe("segments", () => {
  it("groups timed words on sentences and pauses, preserving timing", () => {
    const segs = segmentsFromWords([
      { w: "Hello", s: 0, e: 0.4 },
      { w: "there.", s: 0.5, e: 0.9 },
      { w: "Welcome", s: 2.5, e: 2.9 },
      { w: "back", s: 3.0, e: 3.3 },
    ]);
    expect(segs).toHaveLength(2);
    expect(segs[0]).toMatchObject({ start: 0, end: 0.9, source: "Hello there." });
    expect(segs[1]).toMatchObject({ start: 2.5, end: 3.3, source: "Welcome back" });
  });

  it("splits pasted text into estimated-timing sentence segments", () => {
    const segs = segmentsFromText("One sentence here. Another one follows! And a third?");
    expect(segs).toHaveLength(3);
    expect(segs[0]!.start).toBe(0);
    expect(segs[1]!.start).toBeGreaterThan(segs[0]!.start);
    expect(segs.every((s) => s.end > s.start)).toBe(true);
  });

  it("translation attaches line-for-line without touching timing", () => {
    const segs = segmentsFromText("Hello there. Welcome back.", 4);
    const out = applyTranslations(segs, ["Bonjour.", "Bon retour."]);
    expect(out.map((s) => [s.start, s.end])).toEqual(segs.map((s) => [s.start, s.end]));
    expect(joinedTranslation(out)).toBe("Bonjour. Bon retour.");
  });

  it("scales segment timing onto the dubbed duration", () => {
    const segs = applyTranslations(segmentsFromText("Hello there. Welcome back.", 10), [
      "Bonjour.",
      "Bon retour.",
    ]);
    const scaled = scaledSegments(segs, 10, 5);
    expect(scaled[1]!.end).toBeCloseTo(5, 0);
    expect(activeSegment(scaled, scaled[0]!.start + 0.01)).toBe(0);
    expect(activeSegment(scaled, 99)).toBe(-1);
  });

  it("builds SRT/VTT from translated segments", () => {
    const segs = applyTranslations(segmentsFromText("Hello there. Welcome back.", 4), [
      "Bonjour.",
      "Bon retour.",
    ]);
    expect(dubCaptionFile(segs, "srt")).toContain("Bonjour.");
    expect(dubCaptionFile(segs, "srt")).toContain("-->");
    expect(dubCaptionFile(segs, "vtt")).toContain("WEBVTT");
  });
});

describe("source validation", () => {
  it("rejects wrong type, oversize and overlong plainly", () => {
    expect(dubSourceBlock({ seconds: 60, bytes: 1000, type: "audio/mpeg" })).toBeNull();
    expect(dubSourceBlock({ seconds: 60, bytes: 1000, type: "video/mp4" })).toBeNull();
    expect(dubSourceBlock({ seconds: 60, bytes: 1000, type: "image/png" })).toMatch(/isn't audio/);
    expect(dubSourceBlock({ seconds: 60, bytes: 26 * 1024 * 1024, type: "audio/mpeg" })).toMatch(
      /25 MB/,
    );
    expect(dubSourceBlock({ seconds: 16 * 60, bytes: 1000, type: "audio/mpeg" })).toMatch(
      /15 minutes/,
    );
    expect(dubSourceBlock({ seconds: 0, bytes: 1000, type: "audio/mpeg" })).toMatch(/length/);
  });
});

describe("timeline handoff validation", () => {
  const good = {
    title: "Dubbed · French · Kore (AI-generated)",
    path: "user-1/abc.mp3",
    seconds: 8,
    text: "Bonjour.",
    captions: [{ start: 0, end: 4, text: "Bonjour." }],
  };

  it("accepts own-path handoffs and keys per user", () => {
    expect(dubbingTimelineKey("user-1")).toBe("vocalis:dubbing-timeline:user-1");
    expect(readDubbingTimelineHandoff(JSON.stringify(good), "user-1")).toMatchObject(good);
  });

  it("rejects foreign paths and junk captions", () => {
    expect(
      readDubbingTimelineHandoff(JSON.stringify({ ...good, path: "other/abc.mp3" }), "user-1"),
    ).toBeNull();
    expect(
      readDubbingTimelineHandoff(
        JSON.stringify({ ...good, captions: [{ start: 5, end: 5, text: "x" }] }),
        "user-1",
      ),
    ).toBeNull();
    expect(readDubbingTimelineHandoff("not json", "user-1")).toBeNull();
    expect(readDubbingTimelineHandoff(null, "user-1")).toBeNull();
  });
});
