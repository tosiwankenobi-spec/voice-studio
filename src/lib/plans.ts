import { creditsFor, creditsLeft } from "./costs";
import type { UsageKind } from "./usage";

/** The sellable catalog: one paid plan, approved by Jeff 2026-12-13. */
export const PLAN_CATALOG = {
  creator: {
    name: "Creator",
    productId: "creator_plan",
    priceId: "creator_monthly",
    amount: 3900,
    currency: "CAD",
    monthlyCredits: 2000,
    description: "Full Vocalis studio for solo creators: voices, dialogue, video and export.",
  },
} as const;

export type PaidPlanId = keyof typeof PLAN_CATALOG;
export type PaymentEnvironment = "sandbox" | "live";

export type SubscriptionSummary = {
  provider?: string | null;
  paddle_subscription_id: string | null;
  paddle_customer_id: string | null;
  stripe_subscription_id?: string | null;
  stripe_customer_id?: string | null;
  product_id: string;
  price_id: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  environment: string;
  created_at: string;
};

export const SUBSCRIPTION_COLUMNS =
  "provider,paddle_subscription_id,paddle_customer_id,stripe_subscription_id,stripe_customer_id,product_id,price_id,status,current_period_start,current_period_end,cancel_at_period_end,environment,created_at";

export function paidPlanForProduct(productId: string): PaidPlanId | null {
  return productId === PLAN_CATALOG.creator.productId ? "creator" : null;
}

export function subscriptionIsActive(subscription: SubscriptionSummary, now = Date.now()) {
  const end = subscription.current_period_end ? Date.parse(subscription.current_period_end) : null;
  const withinPaidPeriod = end === null || end > now;
  if (["active", "trialing", "past_due"].includes(subscription.status)) return withinPaidPeriod;
  return subscription.status === "canceled" && end !== null && end > now;
}

export function currentSubscription<T extends SubscriptionSummary>(rows: readonly T[], now = Date.now()): T | null {
  return [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at)).find((row) => subscriptionIsActive(row, now)) ?? null;
}

export function monthlyCreditBlock(plan: PaidPlanId, usedCredits: number, kind: UsageKind, units: number): string | null {
  const allowance = PLAN_CATALOG[plan].monthlyCredits;
  const cost = creditsFor(kind, units);
  if (cost > 0 && usedCredits + cost > allowance) {
    return `This needs ${cost} credits and your ${PLAN_CATALOG[plan].name} plan has ${creditsLeft(usedCredits, allowance)} left of ${allowance.toLocaleString()} this month.`;
  }
  return null;
}

export function formatPlanPrice(plan: PaidPlanId) {
  return `CA$${(PLAN_CATALOG[plan].amount / 100).toFixed(0)}`;
}
