import { describe, expect, it } from "vitest";
import {
  currentSubscription,
  formatPlanPrice,
  monthlyCreditBlock,
  PLAN_CATALOG,
  subscriptionIsActive,
  type SubscriptionSummary,
} from "./plans";

const NOW = Date.parse("2026-12-13T18:00:00Z");
function subscription(overrides: Partial<SubscriptionSummary> = {}): SubscriptionSummary {
  return {
    paddle_subscription_id: "sub_123",
    paddle_customer_id: "ctm_123",
    product_id: "creator_plan",
    price_id: "creator_monthly",
    status: "active",
    current_period_start: "2026-12-01T00:00:00Z",
    current_period_end: "2027-01-01T00:00:00Z",
    cancel_at_period_end: false,
    environment: "live",
    created_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

describe("paid plan catalog", () => {
  it("keeps Creator at CA$19 with 2,000 monthly credits", () => {
    expect(PLAN_CATALOG.creator.amount).toBe(1900);
    expect(PLAN_CATALOG.creator.currency).toBe("CAD");
    expect(PLAN_CATALOG.creator.monthlyCredits).toBe(2000);
    expect(formatPlanPrice("creator")).toBe("CA$19");
  });
  it("keeps Studio at CA$39 with 6,000 monthly credits", () => {
    expect(PLAN_CATALOG.studio.amount).toBe(3900);
    expect(PLAN_CATALOG.studio.currency).toBe("CAD");
    expect(PLAN_CATALOG.studio.monthlyCredits).toBe(6000);
    expect(formatPlanPrice("studio")).toBe("CA$39");
  });
});

describe("subscription access", () => {
  it("keeps a canceled plan active until its paid period ends", () => {
    expect(
      subscriptionIsActive(
        subscription({ status: "canceled", current_period_end: "2026-12-14T00:00:00Z" }),
        NOW,
      ),
    ).toBe(true);
    expect(
      subscriptionIsActive(
        subscription({ status: "canceled", current_period_end: "2026-12-13T17:00:00Z" }),
        NOW,
      ),
    ).toBe(false);
  });
  it("keeps access during a payment retry but not after an active period expires", () => {
    expect(subscriptionIsActive(subscription({ status: "past_due" }), NOW)).toBe(true);
    expect(
      subscriptionIsActive(
        subscription({ status: "active", current_period_end: "2026-12-13T17:00:00Z" }),
        NOW,
      ),
    ).toBe(false);
  });
  it("uses the newest active subscription and maps its product to the plan", () => {
    const selected = currentSubscription(
      [
        subscription({ created_at: "2026-12-01T00:00:00Z" }),
        subscription({
          product_id: "studio_plan",
          price_id: "studio_monthly",
          created_at: "2026-12-12T00:00:00Z",
        }),
      ],
      NOW,
    );
    expect(selected?.product_id).toBe("studio_plan");
  });
});

describe("paid credit limits", () => {
  it("allows a Creator request within 2,000 credits", () => {
    expect(monthlyCreditBlock("creator", 1996, "image", 1)).toBeNull();
  });
  it("stops a Creator request above 2,000 credits without spending", () => {
    expect(monthlyCreditBlock("creator", 1997, "image", 1)).toMatch(/3 left of 2,000/);
  });
  it("gives Studio the larger 6,000-credit allowance", () => {
    expect(monthlyCreditBlock("studio", 2000, "image", 1)).toBeNull();
  });
  it("keeps free previews available at the paid limit", () => {
    expect(monthlyCreditBlock("creator", 2000, "tts_preview", 200)).toBeNull();
  });
});
