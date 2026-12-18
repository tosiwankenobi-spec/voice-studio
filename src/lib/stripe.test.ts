import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { stripeCheckoutParams, stripeStatusGrantsAccess, subscriptionRow, verifyStripeSignature } from "./stripe";

describe("Stripe Creator checkout", () => {
  it("builds a CA$39/month subscription with inline price_data", () => {
    const params = stripeCheckoutParams({ userId: "user-1", email: "a@example.com", origin: "https://vocalis.example" });
    expect(params["mode"]).toBe("subscription");
    expect(params["line_items[0][price_data][currency]"]).toBe("cad");
    expect(params["line_items[0][price_data][unit_amount]"]).toBe("3900");
    expect(params["line_items[0][price_data][recurring][interval]"]).toBe("month");
    expect(params["client_reference_id"]).toBe("user-1");
    expect(params["subscription_data[metadata][user_id]"]).toBe("user-1");
    expect(params["customer_email"]).toBe("a@example.com");
    expect(params["success_url"]).toContain("/checkout/success");
    // Stripe Tax: tax-exclusive price, automatic calculation, address required.
    expect(params["automatic_tax[enabled]"]).toBe("true");
    expect(params["billing_address_collection"]).toBe("required");
    expect(params["line_items[0][price_data][tax_behavior]"]).toBe("exclusive");
    expect(params["customer_update[address]"]).toBeUndefined();
  });
  it("reuses an existing Stripe customer instead of email", () => {
    const params = stripeCheckoutParams({ userId: "u", email: "a@example.com", customerId: "cus_1", origin: "https://x.example" });
    expect(params["customer"]).toBe("cus_1");
    expect(params["customer_email"]).toBeUndefined();
    expect(params["customer_update[address]"]).toBe("auto");
  });
});

describe("Stripe webhook signature", () => {
  it("accepts a valid signature and rejects tampering or stale timestamps", () => {
    const payload = JSON.stringify({ type: "customer.subscription.updated" });
    const secret = "whsec_test";
    const t = 1_800_000_000;
    const sig = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
    expect(verifyStripeSignature(payload, `t=${t},v1=${sig}`, secret, t)).toBe(true);
    expect(verifyStripeSignature(payload + " ", `t=${t},v1=${sig}`, secret, t)).toBe(false);
    expect(verifyStripeSignature(payload, `t=${t},v1=${sig}`, secret, t + 1000)).toBe(false);
    expect(verifyStripeSignature(payload, null, secret, t)).toBe(false);
  });
});

describe("Stripe subscription mapping", () => {
  it("maps status, period and environment", () => {
    const row = subscriptionRow(
      { id: "sub_1", customer: "cus_1", status: "active", cancel_at_period_end: true, current_period_start: 1767225600, current_period_end: 1769904000 },
      true,
    );
    expect(row.provider).toBe("stripe");
    expect(row.product_id).toBe("creator_plan");
    expect(row.environment).toBe("live");
    expect(row.cancel_at_period_end).toBe(true);
    expect(row.current_period_end).toBe(new Date(1769904000 * 1000).toISOString());
  });
  it("grants access for active/trialing/past_due only", () => {
    expect(stripeStatusGrantsAccess("active")).toBe(true);
    expect(stripeStatusGrantsAccess("past_due")).toBe(true);
    expect(stripeStatusGrantsAccess("canceled")).toBe(false);
    expect(stripeStatusGrantsAccess("unpaid")).toBe(false);
  });
});
