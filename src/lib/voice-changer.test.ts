import { describe, expect, it } from "vitest";
import { elevenLabsCharEquivalent, elevenLabsChars } from "./costs";
import {
  changeBlock,
  changeCharEquiv,
  changeCredits,
  convertedFileName,
  convertedLabel,
  convertedText,
  formatChangeDuration,
  nextChangeState,
} from "./voice-changer";

describe("voice changer estimate", () => {
  it("prices 20 credits per minute, minimum 1", () => {
    expect(changeCredits(0)).toBe(0);
    expect(changeCredits(5)).toBe(2); // verification-size clip
    expect(changeCredits(30)).toBe(10);
    expect(changeCredits(31)).toBe(11);
    expect(changeCredits(60)).toBe(20);
    expect(changeCredits(300)).toBe(100);
  });

  it("counts 1,000 premium character-equivalents per minute", () => {
    expect(changeCharEquiv(60)).toBe(1000);
    expect(changeCharEquiv(30)).toBe(500);
    expect(changeCharEquiv(5)).toBe(84);
    expect(elevenLabsCharEquivalent("voice_changer", 120)).toBe(2000);
    expect(elevenLabsCharEquivalent("cloned_tts", 250)).toBe(250);
    expect(elevenLabsCharEquivalent("tts", 250)).toBe(0);
  });

  it("shares the premium cap pool with premium TTS rows", () => {
    expect(
      elevenLabsChars([
        { kind: "cloned_tts", units: 4000 },
        { kind: "voice_changer", units: 60 },
        { kind: "tts", units: 9999 },
      ]),
    ).toBe(5000);
  });
});

describe("voice changer validation", () => {
  const ok = { seconds: 12, bytes: 100_000, type: "audio/mpeg" };
  it("accepts a normal clip", () => expect(changeBlock(ok)).toBeNull());
  it("rejects over 5 minutes", () =>
    expect(changeBlock({ ...ok, seconds: 301 })).toMatch(/5 minutes/));
  it("rejects oversize and non-audio", () => {
    expect(changeBlock({ ...ok, bytes: 26 * 1024 * 1024 })).toMatch(/25 MB/);
    expect(changeBlock({ ...ok, type: "image/png" })).toMatch(/isn't audio/);
    expect(changeBlock({ ...ok, seconds: 0 })).toMatch(/length/);
  });
});

describe("voice changer state", () => {
  it("walks idle → ready → converting → done", () => {
    expect(nextChangeState("idle", "source")).toBe("ready");
    expect(nextChangeState("ready", "convert")).toBe("converting");
    expect(nextChangeState("converting", "done")).toBe("done");
    expect(nextChangeState("converting", "fail")).toBe("failed");
    expect(nextChangeState("failed", "convert")).toBe("converting");
  });
  it("a new source invalidates a result but not an in-flight conversion", () => {
    expect(nextChangeState("done", "source")).toBe("ready");
    expect(nextChangeState("converting", "source")).toBe("converting");
    expect(nextChangeState("idle", "convert")).toBe("idle");
  });
});

describe("voice changer labelling", () => {
  it("always labels converted audio AI-generated", () => {
    expect(convertedLabel("Rachel")).toContain("AI-generated");
    expect(convertedText("take1.wav", "Rachel")).toContain("AI-generated");
  });
  it("builds a safe download name", () => {
    expect(convertedFileName("My Take!.wav", "Rachel (Narrator)")).toBe(
      "my-take-as-rachel-narrator.mp3",
    );
  });
  it("formats durations", () => {
    expect(formatChangeDuration(7)).toBe("0:07");
    expect(formatChangeDuration(155)).toBe("2:35");
  });
});
