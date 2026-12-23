import { describe, expect, it } from "vitest";
import {
  CLONE_ATTESTATION_TEXT,
  cloneLimitBlock,
  cloneRateBlock,
  isCloneSlotFull,
} from "./voice-clone";

describe("voice clone fences", () => {
  it("allows the first clone and blocks a second with delete-to-replace wording", () => {
    expect(cloneLimitBlock({ existingClones: 0, grandfatheredFullAccess: false })).toBeNull();
    const block = cloneLimitBlock({ existingClones: 1, grandfatheredFullAccess: false });
    expect(block).toMatch(/1 active voice clone/);
    expect(block).toMatch(/Delete your existing clone/);
    expect(block).toMatch(/frees the slot/);
  });
  it("grandfathers full-access accounts with existing voices", () => {
    expect(cloneLimitBlock({ existingClones: 5, grandfatheredFullAccess: true })).toBeNull();
  });
  it("rate-limits creations per day", () => {
    expect(cloneRateBlock(2)).toBeNull();
    expect(cloneRateBlock(3)).toMatch(/3 creations a day/);
  });
  it("detects provider slot-full errors only", () => {
    expect(isCloneSlotFull(400, "voice_limit_reached: maximum voices")).toBe(true);
    expect(isCloneSlotFull(403, "You have reached the maximum number of voices")).toBe(true);
    expect(isCloneSlotFull(400, "audio too short")).toBe(false);
    expect(isCloneSlotFull(500, "voice limit")).toBe(false);
  });
  it("attestation covers own voice, permission, impersonation and closure", () => {
    expect(CLONE_ATTESTATION_TEXT).toMatch(/my own voice/);
    expect(CLONE_ATTESTATION_TEXT).toMatch(/documented permission/);
    expect(CLONE_ATTESTATION_TEXT).toMatch(/impersonate any real person or public figure/);
    expect(CLONE_ATTESTATION_TEXT).toMatch(/account may be closed/);
  });
});
