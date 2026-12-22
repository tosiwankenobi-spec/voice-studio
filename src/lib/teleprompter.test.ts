import { describe, expect, it } from "vitest";
import {
  DEFAULT_TELEPROMPTER,
  clampWpm,
  countSpokenWords,
  elapsedSeconds,
  formatPrompterClock,
  readingSeconds,
  remainingSeconds,
  sanitizeTeleprompter,
  scrollProgress,
  scrollPxPerSecond,
  takeLabel,
  teleprompterSummary,
} from "./teleprompter";

describe("teleprompter", () => {
  it("clamps wpm to 80-220", () => {
    expect(clampWpm(10)).toBe(80);
    expect(clampWpm(999)).toBe(220);
    expect(clampWpm(141.6)).toBe(142);
    expect(clampWpm(Number.NaN)).toBe(140);
  });

  it("counts spoken words, ignoring bracketed direction", () => {
    expect(countSpokenWords("Hello world, this is Vocalis.")).toBe(5);
    expect(countSpokenWords("[whispers] Hello [pause] world")).toBe(2);
    expect(countSpokenWords("")).toBe(0);
    expect(countSpokenWords("don't stop believin'")).toBe(3);
  });

  it("reading time follows wpm exactly", () => {
    expect(readingSeconds(140, 140)).toBe(60);
    expect(readingSeconds(280, 140)).toBe(120);
    expect(readingSeconds(0, 140)).toBe(0);
    expect(readingSeconds(80, 10)).toBe(60); // clamped to 80 wpm
  });

  it("scroll speed covers the distance in the reading time", () => {
    // 140 words at 140 wpm = 60s; 3000px over 60s = 50px/s.
    expect(scrollPxPerSecond(3000, 140, 140)).toBe(50);
    // Bigger font = taller script = faster pixels, same duration.
    expect(scrollPxPerSecond(6000, 140, 140)).toBe(100);
    expect(scrollPxPerSecond(3000, 0, 140)).toBe(0);
    expect(scrollPxPerSecond(0, 140, 140)).toBe(0);
  });

  it("progress, elapsed and remaining agree", () => {
    expect(scrollProgress(0, 1000)).toBe(0);
    expect(scrollProgress(250, 1000)).toBe(0.25);
    expect(scrollProgress(5000, 1000)).toBe(1);
    expect(scrollProgress(-5, 1000)).toBe(0);
    expect(elapsedSeconds(0.25, 140, 140)).toBe(15);
    expect(remainingSeconds(0.25, 140, 140)).toBe(45);
    expect(remainingSeconds(1, 140, 140)).toBe(0);
  });

  it("sanitizes settings with safe defaults", () => {
    expect(sanitizeTeleprompter(null)).toEqual(DEFAULT_TELEPROMPTER);
    const s = sanitizeTeleprompter({
      wpm: 500,
      fontPx: 10,
      marginPct: 99,
      mirrorX: true,
      dark: false,
    });
    expect(s.wpm).toBe(220);
    expect(s.fontPx).toBe(24);
    expect(s.marginPct).toBe(30);
    expect(s.mirrorX).toBe(true);
    expect(s.mirrorY).toBe(false);
    expect(s.dark).toBe(false);
    expect(s.countdown).toBe(true);
  });

  it("formats clocks, summary and take labels", () => {
    expect(formatPrompterClock(0)).toBe("0:00");
    expect(formatPrompterClock(65)).toBe("1:05");
    expect(formatPrompterClock(600)).toBe("10:00");
    expect(teleprompterSummary(140, 140)).toContain("140 words");
    expect(teleprompterSummary(140, 140)).toContain("1:00");
    expect(teleprompterSummary(0, 140)).toContain("Paste a script");
    expect(takeLabel("  My   intro ")).toBe("Teleprompter take · My intro");
    expect(takeLabel("")).toBe("Teleprompter take");
  });
});
