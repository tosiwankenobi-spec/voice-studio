import { describe, expect, it } from "vitest";
import { batchDemo, costDemo, creditExamples, demoDuration, tagPlayground } from "./home-demo";
import { creditsFor, TRIAL_CREDITS } from "./costs";
import { PLAN_CATALOG } from "./plans";

describe("tagPlayground", () => {
  it("segments direction and never charges for tags", () => {
    const r = tagPlayground(
      "[warm] Welcome back. [whispers] We missed you. [pause] [excited] Let's go!",
    );
    expect(r.problem).toBeNull();
    expect(r.segments.map((s) => s.direction)).toEqual(["Warm", "Whispers", "Excited"]);
    expect(r.segments[2]?.pauseBefore).toBeCloseTo(0.7);
    expect(r.spokenChars).toBe("Welcome back. We missed you. Let's go!".length);
    expect(r.directionChars).toBeGreaterThan(0);
    expect(r.credits).toBe(creditsFor("tts", r.spokenChars));
  });

  it("handles empty and direction-only input", () => {
    expect(tagPlayground("").segments).toEqual([]);
    expect(tagPlayground("[calm]").problem).toMatch(/all direction/);
  });
});

describe("costDemo", () => {
  it("prices stock and premium from costs.ts, tags excluded", () => {
    const text = `[calm] ${"a".repeat(1500)}`;
    const stock = costDemo(text, "stock");
    expect(stock.spokenChars).toBe(1500);
    expect(stock.credits).toBe(6);
    expect(stock.premiumChars).toBe(0);
    const premium = costDemo(text, "premium");
    expect(premium.credits).toBe(18);
    expect(premium.premiumChars).toBe(1500);
    expect(stock.estSeconds).toBe(100);
  });
});

describe("batchDemo", () => {
  it("splits chapters and totals like Batch Studio", () => {
    const r = batchDemo(
      "Chapter 1: Start\nHello there, this is the first chapter.\n\nChapter 2: Next\nAnd here is the second one, a little longer than the first.",
    );
    expect(r.chapters).toHaveLength(2);
    expect(r.chapters[0]?.title).toMatch(/Chapter 1/);
    expect(r.totalCredits).toBe(2);
    expect(r.fitsTrial).toBe(true);
    expect(r.fitsCreatorMonth).toBe(true);
  });

  it("empty input prices at zero and fits nothing", () => {
    const r = batchDemo("");
    expect(r.totalCredits).toBe(0);
    expect(r.fitsTrial).toBe(false);
  });
});

describe("creditExamples", () => {
  it("derives every number from costs.ts/plans.ts", () => {
    const ex = creditExamples();
    expect(ex.trialCredits).toBe(TRIAL_CREDITS);
    expect(ex.creatorCredits).toBe(PLAN_CATALOG.creator.monthlyCredits);
    expect(ex.creatorStockChars).toBe(ex.creatorCredits * ex.stockCharsPerCredit);
    expect(ex.creatorStockMinutes).toBeGreaterThan(1000);
  });
});

describe("demoDuration", () => {
  it("formats m:ss", () => {
    expect(demoDuration(0)).toBe("0:00");
    expect(demoDuration(65)).toBe("1:05");
    expect(demoDuration(600)).toBe("10:00");
  });
});
