import { describe, expect, it, vi } from "vitest";
import {
  CHECKOUT_SUBSCRIPTION_COLUMNS,
  currentSubscription,
  formatPlanPrice,
  isMissingSubscriptionSchemaError,
  loadSubscriptions,
  monthlyCreditBlock,
  PLAN_CATALOG,
  SUBSCRIPTION_COLUMNS,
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
  it("keeps Creator at CA$39 with 2,000 monthly credits", () => {
    expect(PLAN_CATALOG.creator.amount).toBe(3900);
    expect(PLAN_CATALOG.creator.currency).toBe("CAD");
    expect(PLAN_CATALOG.creator.monthlyCredits).toBe(2000);
    expect(formatPlanPrice("creator")).toBe("CA$39");
    expect(Object.keys(PLAN_CATALOG)).toEqual(["creator"]);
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
          stripe_subscription_id: "sub_new",
          created_at: "2026-12-12T00:00:00Z",
        }),
      ],
      NOW,
    );
    expect(selected?.stripe_subscription_id).toBe("sub_new");
  });
});

describe("paid credit limits", () => {
  it("allows a Creator request within 2,000 credits", () => {
    expect(monthlyCreditBlock("creator", 1980, "image", 1)).toBeNull();
  });
  it("stops a Creator request above 2,000 credits without spending", () => {
    expect(monthlyCreditBlock("creator", 1997, "image", 1)).toMatch(/3 left of 2,000/);
  });
  it("keeps free previews available at the paid limit", () => {
    expect(monthlyCreditBlock("creator", 2000, "tts_preview", 200)).toBeNull();
  });
});

describe("missing subscriptions schema detection", () => {
  it("recognizes missing table/column and PostgREST schema-cache errors", () => {
    expect(isMissingSubscriptionSchemaError({ code: "42P01", message: 'relation "public.subscriptions" does not exist' })).toBe(true);
    expect(isMissingSubscriptionSchemaError({ code: "42703", message: "column subscriptions.provider does not exist" })).toBe(true);
    expect(isMissingSubscriptionSchemaError({ code: "PGRST204", message: "Could not find the 'provider' column of 'subscriptions' in the schema cache" })).toBe(true);
    expect(isMissingSubscriptionSchemaError({ code: "PGRST205", message: "Could not find the table 'public.subscriptions' in the schema cache" })).toBe(true);
    expect(isMissingSubscriptionSchemaError({ message: "Could not find the table 'public.subscriptions' in the schema cache" })).toBe(true);
  });
  it("does not treat permission or empty errors as missing schema", () => {
    expect(isMissingSubscriptionSchemaError({ code: "42501", message: "permission denied for table subscriptions" })).toBe(false);
    expect(isMissingSubscriptionSchemaError(null)).toBe(false);
    expect(isMissingSubscriptionSchemaError(undefined)).toBe(false);
  });
  it("keeps the minimal checkout column set free of legacy columns", () => {
    expect(CHECKOUT_SUBSCRIPTION_COLUMNS.split(",")).toEqual([
      "stripe_subscription_id",
      "stripe_customer_id",
      "product_id",
      "status",
      "current_period_end",
      "cancel_at_period_end",
      "environment",
      "created_at",
    ]);
    for (const legacy of ["provider", "paddle_subscription_id", "paddle_customer_id", "price_id", "current_period_start"]) {
      expect(CHECKOUT_SUBSCRIPTION_COLUMNS.split(",")).not.toContain(legacy);
      expect(SUBSCRIPTION_COLUMNS.split(",")).toContain(legacy);
    }
  });
});

describe("loadSubscriptions schema-drift fallback", () => {
  function mockSupabase(results: { data?: unknown; error?: unknown }[]) {
    const selects: string[] = [];
    let call = 0;
    const supabase = {
      from: vi.fn(() => ({
        select: (columns: string) => {
          selects.push(columns);
          const result = results[Math.min(call++, results.length - 1)];
          const builder: any = {
            eq: () => builder,
            order: () => builder,
            limit: async () => result,
          };
          return builder;
        },
      })),
    };
    return { supabase, selects };
  }

  it("retries with minimal columns when a legacy column is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const row = subscription({ stripe_subscription_id: "sub_1" });
    const { supabase, selects } = mockSupabase([
      { data: null, error: { code: "PGRST204", message: "Could not find the 'provider' column of 'subscriptions' in the schema cache" } },
      { data: [row], error: null },
    ]);
    const result = await loadSubscriptions(supabase, "owner");
    expect(selects).toEqual([SUBSCRIPTION_COLUMNS, CHECKOUT_SUBSCRIPTION_COLUMNS]);
    expect(result.rows).toEqual([row]);
    expect(result.error).toBeNull();
    expect(result.schemaMissing).toBe(false);
  });

  it("reports schemaMissing when the table is absent entirely", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const missing = { code: "PGRST205", message: "Could not find the table 'public.subscriptions' in the schema cache" };
    const { supabase } = mockSupabase([
      { data: null, error: missing },
      { data: null, error: missing },
    ]);
    const result = await loadSubscriptions(supabase, "owner");
    expect(result.rows).toEqual([]);
    expect(result.schemaMissing).toBe(true);
    expect(result.error).toEqual(missing);
  });

  it("does not retry or hide non-schema errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const denied = { code: "42501", message: "permission denied for table subscriptions" };
    const { supabase, selects } = mockSupabase([{ data: null, error: denied }]);
    const result = await loadSubscriptions(supabase, "owner");
    expect(selects).toHaveLength(1);
    expect(result.schemaMissing).toBe(false);
    expect(result.error).toEqual(denied);
  });
});
