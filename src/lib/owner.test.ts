import { describe, expect, it } from "vitest";
import { isOwnerEmail, ownerCostEstimate } from "./owner.server";

describe("owner cost estimate gating", () => {
  it("shows the estimate and rate only to the owner", () => {
    expect(ownerCostEstimate("jeff@verolane.ca", 10_000)).toEqual({
      estCostUsd: 3,
      ratePer1000Usd: 0.3,
    });
    expect(ownerCostEstimate("tosiwankenobi@gmail.com", 0)?.estCostUsd).toBe(0);
    expect(isOwnerEmail(" Jeff@Verolane.ca ")).toBe(true);
  });

  it("returns null (no rate leak) for customers and anonymous callers", () => {
    expect(ownerCostEstimate("customer@example.com", 10_000)).toBeNull();
    expect(ownerCostEstimate("jeff@verolane.ca.evil.example", 10_000)).toBeNull();
    expect(ownerCostEstimate(undefined, 10_000)).toBeNull();
    expect(ownerCostEstimate(null, 10_000)).toBeNull();
    expect(isOwnerEmail(42)).toBe(false);
  });
});
