import { describe, expect, it } from "vitest";
import {
  HOME_OUTCOMES,
  homePrompt,
  homeUploadBlock,
  stashHomeUpload,
  takeHomeUpload,
} from "./home-vera";
import { planFromQuestion } from "./vera-actions";
import { isVeraRoute } from "./vera";

describe("home outcomes", () => {
  it("has the five hero chips, each feeding Vera action mode with an estimate", () => {
    expect(HOME_OUTCOMES.map((o) => o.label)).toEqual([
      "Clean up recording",
      "Rough cut",
      "Create clips",
      "Translate & dub",
      "Script to episode",
    ]);
    for (const outcome of HOME_OUTCOMES) {
      const plan = planFromQuestion(outcome.prompt);
      expect(plan, outcome.label).not.toBeNull();
      expect(plan!.kind).not.toBe("custom");
      expect(plan!.estimateNote.length).toBeGreaterThan(10);
      expect(isVeraRoute(outcome.signedOutRoute)).toBe(true);
      expect(outcome.signedOutNote.length).toBeGreaterThan(5);
      expect(outcome.costNote.length).toBeGreaterThan(5);
    }
  });

  it("cleanup and clips setup are exactly free; episode prices AI polish", () => {
    const byId = Object.fromEntries(HOME_OUTCOMES.map((o) => [o.id, o]));
    expect(planFromQuestion(byId['cleanup']!.prompt)!.estimateCredits).toBe(0);
    expect(planFromQuestion(byId['cleanup']!.prompt)!.tool).toBe("/enhance");
    expect(planFromQuestion(byId["rough-cut"]!.prompt)!.tool).toBe("/editor");
    expect(planFromQuestion(byId['clips']!.prompt)!.estimateCredits).toBe(0);
    expect(planFromQuestion(byId['dub']!.prompt)!.tool).toBe("/dubbing");
    const episode = planFromQuestion(byId['episode']!.prompt)!;
    expect(episode.tool).toBe("/voice");
    expect(episode.estimateCredits).toBe(2);
    expect(episode.estimateNote).toContain("4 credits per 1,000");
  });

  it("signed-out routes are honest: free tools free, account work labelled", () => {
    const byId = Object.fromEntries(HOME_OUTCOMES.map((o) => [o.id, o]));
    expect(byId['cleanup']!.signedOutRoute).toBe("/enhance");
    expect(byId['cleanup']!.signedOutNote).toMatch(/free/i);
    expect(byId['episode']!.signedOutRoute).toBe("/auth");
    expect(byId['episode']!.signedOutNote).toMatch(/sign in/i);
    expect(byId['dub']!.signedOutNote).toMatch(/sign-in/i);
  });
});

describe("home prompt + upload", () => {
  it("normalizes the hero prompt and rejects empty input", () => {
    expect(homePrompt("  make   my intro ")).toBe("make my intro");
    expect(homePrompt("   ")).toBeNull();
    expect(homePrompt("x".repeat(2000))!.length).toBe(1000);
  });

  it("validates uploads by type, extension, emptiness and size", () => {
    expect(homeUploadBlock({ size: 10, type: "audio/mpeg", name: "a.mp3" })).toBeNull();
    expect(homeUploadBlock({ size: 10, type: "video/mp4", name: "a.mp4" })).toBeNull();
    expect(homeUploadBlock({ size: 10, type: "", name: "a.wav" })).toBeNull();
    expect(homeUploadBlock({ size: 10, type: "application/pdf", name: "a.pdf" })).toMatch(/isn't audio/);
    expect(homeUploadBlock({ size: 0, type: "audio/mpeg", name: "a.mp3" })).toMatch(/empty/);
    expect(homeUploadBlock({ size: 60 * 1024 * 1024, type: "audio/mpeg", name: "a.mp3" })).toMatch(/50 MB/);
  });

  it("upload handoff is consumed exactly once", () => {
    const file = new File(["x"], "take.mp3", { type: "audio/mpeg" });
    stashHomeUpload(file);
    expect(takeHomeUpload()).toBe(file);
    expect(takeHomeUpload()).toBeNull();
  });
});
