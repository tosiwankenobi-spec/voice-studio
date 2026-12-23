import { describe, expect, it } from "vitest";
import { costLabel, creditsFor, creditsLeft, estimateSpeechSeconds, summarizeUsage, requestCredits, speechUnits, PRICES, MONTHLY_ALLOWANCE } from "./costs";

it("rounds each batch request separately, just like the recorded usage", () => {
  expect(requestCredits("tts", Array(20).fill(20))).toBe(20); // 1-credit minimum per request
  expect(requestCredits("tts", [1001, 1])).toBe(6);
  expect(requestCredits("cloned_tts", [1001, 1])).toBe(14);
  expect(requestCredits("tts", [])).toBe(0);
  expect(requestCredits("tts_preview", [100, 100])).toBe(0);
  expect(speechUnits("Hello", "Warm")).toBe("Warm: Hello".length);
});

describe("credit costs", () => {
  it("prices by unit with a 1-credit minimum and free kinds", () => {
    expect(creditsFor("tts", 1)).toBe(1);
    expect(creditsFor("tts", 2500)).toBe(10);
    expect(creditsFor("cloned_tts", 1000)).toBe(12);
    expect(creditsFor("video", 8)).toBe(200);
    expect(creditsFor("tts_preview", 150)).toBe(0);
    expect(creditsFor("unknown", 5)).toBe(0);
    expect(creditsFor("image", 0)).toBe(0);
  });
  it("labels costs", () => {
    expect(costLabel(0)).toBe("Free");
    expect(costLabel(1)).toBe("≈ 1 credit");
    expect(costLabel(7)).toBe("≈ 7 credits");
  });
  it("summarises usage by kind and day", () => {
    const s = summarizeUsage([
      { kind: "image", units: 1, created_at: "2026-10-20T12:00:00" },
      { kind: "image", units: 1, created_at: "2026-10-20T13:00:00" },
      { kind: "tts", units: 500, created_at: "2026-10-21T09:00:00" },
    ]);
    expect(s.total).toBe(42);
    expect(s.byKind.get("image")).toEqual({ units: 2, credits: 40, count: 2 });
    expect([...s.byDay.entries()]).toEqual([
      ["2026-10-20", 40],
      ["2026-10-21", 2],
    ]);
  });
});

describe("2026-12-23 repricing (approved paid plan step 1)", () => {
  it("pins every burn rate; Creator allowance unchanged", () => {
    expect(MONTHLY_ALLOWANCE).toBe(2000);
    expect(PRICES.tts.credits).toBe(4);
    expect(PRICES.cloned_tts.credits).toBe(12);
    expect(PRICES.voice_changer.credits).toBe(20);
    expect(PRICES.voice_clone.credits).toBe(50);
    expect(PRICES.claude.credits).toBe(2);
    expect(PRICES.image.credits).toBe(20);
    expect(PRICES.video.credits).toBe(25);
    // unchanged by the plan
    expect(PRICES.transcription.credits).toBe(1);
    expect(PRICES.word_timings_elevenlabs.credits).toBe(2);
    expect(PRICES.word_timings_ai.credits).toBe(1);
    expect(PRICES.translation).toMatchObject({ per: 2000, credits: 1 });
    expect(PRICES.scene_planning.credits).toBe(2);
    expect(PRICES.ad_planning.credits).toBe(2);
    expect(creditsFor("voice_changer", 60)).toBe(20);
    expect(creditsFor("voice_clone", 1)).toBe(50);
    expect(creditsFor("claude", 1)).toBe(2);
    expect(creditsFor("image", 1)).toBe(20);
  });
});

describe("credits left", () => {
  it("subtracts usage from the monthly allowance and never goes negative", () => {
    expect(creditsLeft(150)).toBe(1850);
    expect(creditsLeft(2500)).toBe(0);
  });
  it("estimates spoken length at about 15 characters a second", () => {
    expect(estimateSpeechSeconds(150)).toBe(10);
    expect(estimateSpeechSeconds(0)).toBe(0);
  });
  it("animating an image for the default 8 seconds costs 200 credits", () => {
    expect(creditsFor("video", 8)).toBe(200);
  });
});
