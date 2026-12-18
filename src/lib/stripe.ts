import { createHmac, timingSafeEqual } from "node:crypto";
import { PLAN_CATALOG } from "./plans";

/** Pure Stripe helpers (no secrets read here) so they stay unit-testable. */

export function stripeCheckoutParams(input: {
  userId: string;
  email?: string | null;
  customerId?: string | null;
  origin: string;
}): Record<string, string> {
  const plan = PLAN_CATALOG.creator;
  const params: Record<string, string> = {
    mode: "subscription",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": plan.currency.toLowerCase(),
    "line_items[0][price_data][unit_amount]": String(plan.amount),
    "line_items[0][price_data][recurring][interval]": "month",
    // Prices are tax-exclusive; Stripe Tax adds GST/HST + SK PST at checkout.
    "line_items[0][price_data][tax_behavior]": "exclusive",
    "automatic_tax[enabled]": "true",
    billing_address_collection: "required",
    "line_items[0][price_data][product_data][name]": `Vocalis ${plan.name}`,
    "line_items[0][price_data][product_data][description]": plan.description,
    "line_items[0][price_data][product_data][metadata][product_id]": plan.productId,
    client_reference_id: input.userId,
    "metadata[user_id]": input.userId,
    "metadata[product_id]": plan.productId,
    "subscription_data[metadata][user_id]": input.userId,
    "subscription_data[metadata][product_id]": plan.productId,
    success_url: `${input.origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${input.origin}/pricing`,
    allow_promotion_codes: "true",
  };
  if (input.customerId) {
    params["customer"] = input.customerId;
    // Let Checkout save the collected billing address back to the customer
    // so automatic tax (and renewals) use the right location.
    params["customer_update[address]"] = "auto";
  } else if (input.email) params["customer_email"] = input.email;
  return params;
}

/** Verify a Stripe-Signature header (t=...,v1=...) against the raw body. */
export function verifyStripeSignature(
  payload: string,
  header: string | null,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const timestamp = Number(parts["t"]);
  const signature = parts["v1"];
  if (!Number.isFinite(timestamp) || !signature) return false;
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type StripeSubscriptionLike = {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end?: boolean;
  current_period_start?: number;
  current_period_end?: number;
  items?: { data?: { current_period_start?: number; current_period_end?: number }[] };
  metadata?: Record<string, string> | null;
};

/** Map a Stripe subscription object to our subscriptions row fields. */
export function subscriptionRow(sub: StripeSubscriptionLike, livemode: boolean) {
  const item = sub.items?.data?.[0];
  const start = sub.current_period_start ?? item?.current_period_start;
  const end = sub.current_period_end ?? item?.current_period_end;
  return {
    provider: "stripe",
    stripe_subscription_id: sub.id,
    stripe_customer_id: sub.customer,
    product_id: PLAN_CATALOG.creator.productId,
    price_id: PLAN_CATALOG.creator.priceId,
    status: sub.status,
    current_period_start: start ? new Date(start * 1000).toISOString() : null,
    current_period_end: end ? new Date(end * 1000).toISOString() : null,
    cancel_at_period_end: Boolean(sub.cancel_at_period_end),
    environment: livemode ? "live" : "sandbox",
    updated_at: new Date().toISOString(),
  };
}

/** Statuses that grant full access right now. */
export function stripeStatusGrantsAccess(status: string): boolean {
  return ["active", "trialing", "past_due"].includes(status);
}
