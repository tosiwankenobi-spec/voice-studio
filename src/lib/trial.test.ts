import { describe, expect, it } from "vitest";
import { TRIAL_CREDITS, trialBlock } from "./costs";

describe("free trial", () => {
  it("allows spending within the trial allowance", () => {
    expect(trialBlock(0, "tts", 5000)).toBeNull();
    expect(trialBlock(TRIAL_CREDITS - 20, "image", 1)).toBeNull();
  });
  it("blocks spending past the allowance", () => {
    expect(trialBlock(TRIAL_CREDITS - 3, "image", 1)).toMatch(/3 left of 150/);
  });
  it("keeps free previews free when the allowance is used up", () => {
    expect(trialBlock(TRIAL_CREDITS, "tts_preview", 200)).toBeNull();
  });
  it("blocks voice copying and motion clips", () => {
    expect(trialBlock(0, "voice_clone", 1)).not.toBeNull();
    expect(trialBlock(0, "video", 4)).not.toBeNull();
  });
});
