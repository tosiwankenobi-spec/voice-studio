import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  currentSubscription,
  paidPlanForProduct,
  PLAN_CATALOG,
  type PaidPlanId,
  type PaymentEnvironment,
  type SubscriptionSummary,
} from "@/lib/plans";

const PRICE_ID = /^[a-z][a-z0-9_]{0,79}$/;
const SUBSCRIPTION_COLUMNS =
  "paddle_subscription_id,paddle_customer_id,product_id,price_id,status,current_period_start,current_period_end,cancel_at_period_end,environment,created_at";

function validEnvironment(value: string): value is PaymentEnvironment {
  return value === "sandbox" || value === "live";
}

export const resolvePaddlePrice = createServerFn({ method: "GET" })
  .inputValidator((data: { priceId: string; environment: PaymentEnvironment }) => {
    if (!PRICE_ID.test(data.priceId) || !validEnvironment(data.environment)) {
      throw new Error("This plan isn't available.");
    }
    return data;
  })
  .handler(async ({ data }) => {
    const { gatewayFetch } = await import("./paddle.server");
    const response = await gatewayFetch(
      data.environment,
      `/prices?external_id=${encodeURIComponent(data.priceId)}`,
    );
    if (!response.ok) throw new Error("This plan isn't available right now. Please try again.");
    const result = (await response.json()) as { data?: { id?: string }[] };
    const id = result.data?.[0]?.id;
    if (!id) throw new Error("This plan isn't available yet.");
    return id;
  });

export const changeSubscriptionPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { plan: PaidPlanId; environment: PaymentEnvironment }) => {
    if (!(data.plan in PLAN_CATALOG) || !validEnvironment(data.environment)) {
      throw new Error("Choose a valid plan.");
    }
    return data;
  })
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("subscriptions")
      .select(SUBSCRIPTION_COLUMNS)
      .eq("user_id", context.userId)
      .eq("environment", data.environment)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) throw new Error("Couldn't check your subscription. Please try again.");
    const subscription = currentSubscription((rows ?? []) as SubscriptionSummary[]);
    if (!subscription) throw new Error("You don't have an active plan to change.");
    if (paidPlanForProduct(subscription.product_id) === data.plan) return { ok: true };

    const { gatewayFetch, getPaddleClient } = await import("./paddle.server");
    const priceResponse = await gatewayFetch(
      data.environment,
      `/prices?external_id=${PLAN_CATALOG[data.plan].priceId}`,
    );
    const priceResult = (await priceResponse.json()) as { data?: { id?: string }[] };
    const priceId = priceResponse.ok ? priceResult.data?.[0]?.id : null;
    if (!priceId) throw new Error("The new plan isn't available right now. Please try again.");

    const paddle = getPaddleClient(data.environment);
    await paddle.subscriptions.update(subscription.paddle_subscription_id, {
      items: [{ priceId, quantity: 1 }],
      prorationBillingMode: "prorated_immediately",
    });
    return { ok: true };
  });

export const cancelSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { environment: PaymentEnvironment }) => {
    if (!validEnvironment(data.environment)) throw new Error("This payment mode isn't available.");
    return data;
  })
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("subscriptions")
      .select(SUBSCRIPTION_COLUMNS)
      .eq("user_id", context.userId)
      .eq("environment", data.environment)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) throw new Error("Couldn't check your subscription. Please try again.");
    const subscription = currentSubscription((rows ?? []) as SubscriptionSummary[]);
    if (!subscription) throw new Error("You don't have an active plan to cancel.");
    const { getPaddleClient } = await import("./paddle.server");
    await getPaddleClient(data.environment).subscriptions.cancel(
      subscription.paddle_subscription_id,
      { effectiveFrom: "next_billing_period" },
    );
    return { ok: true, periodEnd: subscription.current_period_end };
  });

export const createCustomerPortal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { environment: PaymentEnvironment }) => {
    if (!validEnvironment(data.environment)) throw new Error("This payment mode isn't available.");
    return data;
  })
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("subscriptions")
      .select(SUBSCRIPTION_COLUMNS)
      .eq("user_id", context.userId)
      .eq("environment", data.environment)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) throw new Error("Couldn't check your subscription. Please try again.");
    const subscription = currentSubscription((rows ?? []) as SubscriptionSummary[]);
    if (!subscription) throw new Error("No active subscription was found.");
    const { getPaddleClient } = await import("./paddle.server");
    const paddle = getPaddleClient(data.environment);
    const session = await paddle.customerPortalSessions.create(
      subscription.paddle_customer_id,
      [subscription.paddle_subscription_id],
    );
    const url = session.urls.general.overview;
    if (!url) throw new Error("Billing management isn't available right now.");
    return { url };
  });
