import { creditsFor, creditsLeft } from "./costs";
import type { UsageKind } from "./usage";

/** The sellable catalog. Amounts match the payment provider's human-readable prices. */
export const PLAN_CATALOG = {
  creator: {
    name: "Creator",
    productId: "creator_plan",
    priceId: "creator_monthly",
    amount: 1900,
    currency: "CAD",
    monthlyCredits: 2000,
    description: "For solo creators making voiceovers, social clips and videos.",
  },
  studio: {
    name: "Studio",
    productId: "studio_plan",
    priceId: "studio_monthly",
    amount: 3900,
    currency: "CAD",
    monthlyCredits: 6000,
    description: "For frequent creators who need a larger generation allowance.",
  },
} as const;

export type PaidPlanId = keyof typeof PLAN_CATALOG;
export type PaymentEnvironment = "sandbox" | "live";

export type SubscriptionSummary = {
  paddle_subscription_id: string;
  paddle_customer_id: string;
  product_id: string;
  price_id: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  environment: string;
  created_at: string;
};

export function paidPlanForProduct(productId: string): PaidPlanId | null {
  if (productId === PLAN_CATALOG.creator.productId) return "creator";
  if (productId === PLAN_CATALOG.studio.productId) return "studio";
  return null;
}

/** Active, trialing and past-due plans retain access; canceled plans end after the paid period. */
export function subscriptionIsActive(subscription: SubscriptionSummary, now = Date.now()) {
  const end = subscription.current_period_end
    ? Date.parse(subscription.current_period_end)
    : null;
  const withinPaidPeriod = end === null || end > now;
  if (["active", "trialing", "past_due"].includes(subscription.status)) {
    return withinPaidPeriod;
  }
  return subscription.status === "canceled" && end !== null && end > now;
}

/** Pick the newest usable subscription, independent of the database's return order. */
export function currentSubscription<T extends SubscriptionSummary>(
  rows: readonly T[],
  now = Date.now(),
): T | null {
  return (
    [...rows]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .find((row) => subscriptionIsActive(row, now)) ?? null
  );
}

/** A paid-generation hard stop. Free previews and other zero-credit actions stay available. */
export function monthlyCreditBlock(
  plan: PaidPlanId,
  usedCredits: number,
  kind: UsageKind,
  units: number,
): string | null {
  const allowance = PLAN_CATALOG[plan].monthlyCredits;
  const cost = creditsFor(kind, units);
  if (cost > 0 && usedCredits + cost > allowance) {
    return `This needs ${cost} credits and your ${PLAN_CATALOG[plan].name} plan has ${creditsLeft(usedCredits, allowance)} left of ${allowance.toLocaleString()} this month.`;
  }
  return null;
}

export function formatPlanPrice(plan: PaidPlanId) {
  const amount = PLAN_CATALOG[plan].amount / 100;
  return `CA$${amount.toFixed(0)}`;
}
