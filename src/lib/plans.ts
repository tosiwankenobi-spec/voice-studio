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

/**
 * One-time credit top-up packs (Jeff-approved 2026-12-23 paid plan step 2).
 * Priced above the Creator per-credit rate on purpose: subscription stays the
 * best rate for regulars, packs are for trial users and overflow. Pack
 * credits expire 12 months after purchase, do not raise the premium-voice
 * cap, and do not unblock trial-blocked features (voice copying, motion
 * clips) — stated on the pricing page.
 */
export const CREDIT_PACKS = {
  pack_500: { credits: 500, amount: 1299, currency: "CAD", label: "500 credits" },
  pack_1500: { credits: 1500, amount: 2999, currency: "CAD", label: "1,500 credits" },
  pack_3000: { credits: 3000, amount: 5499, currency: "CAD", label: "3,000 credits" },
} as const;

export type CreditPackId = keyof typeof CREDIT_PACKS;

export function formatPackPrice(packId: CreditPackId) {
  return `CA$${(CREDIT_PACKS[packId].amount / 100).toFixed(2)}`;
}
export type PaymentEnvironment = "sandbox" | "live";

export type SubscriptionSummary = {
  provider?: string | null;
  paddle_subscription_id?: string | null;
  paddle_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  stripe_customer_id?: string | null;
  product_id: string;
  price_id?: string;
  status: string;
  current_period_start?: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  environment: string;
  created_at: string;
};

export const SUBSCRIPTION_COLUMNS =
  "provider,paddle_subscription_id,paddle_customer_id,stripe_subscription_id,stripe_customer_id,product_id,price_id,status,current_period_start,current_period_end,cancel_at_period_end,environment,created_at";

/** Only the columns checkout/usage gating actually need; used to retry when the
 * live table has drifted from SUBSCRIPTION_COLUMNS (legacy Paddle-era columns). */
export const CHECKOUT_SUBSCRIPTION_COLUMNS =
  "stripe_subscription_id,stripe_customer_id,product_id,status,current_period_end,cancel_at_period_end,environment,created_at";

export type SubscriptionQueryError =
  | {
      code?: string;
      message?: string;
      details?: string;
      hint?: string;
    }
  | null
  | undefined;

/** True when the subscriptions table/columns are missing from the live schema
 * (migration not applied, or PostgREST schema cache is stale), as opposed to a
 * permission or network failure. */
export function isMissingSubscriptionSchemaError(error: SubscriptionQueryError): boolean {
  if (!error) return false;
  if (error.code && ["42P01", "42703", "PGRST204", "PGRST205"].includes(error.code)) return true;
  const message = `${error.message ?? ""} ${error.details ?? ""}`;
  return (
    /could not find the (table|'.+' column)/i.test(message) ||
    /relation .* does not exist/i.test(message) ||
    /column .* does not exist/i.test(message) ||
    /schema cache/i.test(message)
  );
}

export type SubscriptionLoadResult = {
  rows: SubscriptionSummary[];
  error: SubscriptionQueryError;
  /** Table/columns missing even for the minimal column set. Callers that can
   * safely proceed without subscription data (checkout, usage gating via
   * account_plans) treat this as "no known subscription". */
  schemaMissing: boolean;
};

/**
 * Load a user's subscriptions, tolerating live-schema drift: full column set
 * first, minimal checkout columns on a missing-schema error. Errors are logged
 * with their code/message instead of being swallowed.
 */
export async function loadSubscriptions(
  supabase: any,
  userId?: string,
): Promise<SubscriptionLoadResult> {
  const query = (columns: string) => {
    let builder = supabase.from("subscriptions").select(columns);
    if (userId) builder = builder.eq("user_id", userId);
    return builder.order("created_at", { ascending: false }).limit(10);
  };
  const full = await query(SUBSCRIPTION_COLUMNS);
  if (!full.error) return { rows: (full.data ?? []) as SubscriptionSummary[], error: null, schemaMissing: false };
  console.error("subscriptions lookup failed", full.error.code, full.error.message);
  if (!isMissingSubscriptionSchemaError(full.error)) {
    return { rows: [], error: full.error, schemaMissing: false };
  }
  const minimal = await query(CHECKOUT_SUBSCRIPTION_COLUMNS);
  if (!minimal.error) {
    return { rows: (minimal.data ?? []) as SubscriptionSummary[], error: null, schemaMissing: false };
  }
  console.error("subscriptions minimal lookup failed", minimal.error.code, minimal.error.message);
  return {
    rows: [],
    error: minimal.error,
    schemaMissing: isMissingSubscriptionSchemaError(minimal.error),
  };
}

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

export function monthlyCreditBlock(
  plan: PaidPlanId,
  usedCredits: number,
  kind: UsageKind,
  units: number,
  packCredits = 0,
): string | null {
  const allowance = PLAN_CATALOG[plan].monthlyCredits;
  const cost = creditsFor(kind, units);
  if (cost > 0 && usedCredits + cost > allowance + packCredits) {
    return `This needs ${cost} credits and your ${PLAN_CATALOG[plan].name} plan has ${creditsLeft(usedCredits, allowance)} left of ${allowance.toLocaleString()} this month${packCredits > 0 ? ` plus ${packCredits.toLocaleString()} pack credits` : ""}. Top up on Pricing or wait for the 1st.`;
  }
  return null;
}

export function formatPlanPrice(plan: PaidPlanId) {
  return `CA$${(PLAN_CATALOG[plan].amount / 100).toFixed(0)}`;
}
