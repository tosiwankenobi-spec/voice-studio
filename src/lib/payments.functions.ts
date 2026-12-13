import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { currentSubscription, SUBSCRIPTION_COLUMNS, type SubscriptionSummary } from "@/lib/plans";

function origin(): string {
  const request = getRequest();
  const url = request ? new URL(request.url) : null;
  return process.env["APP_ORIGIN"] || url?.origin || "https://script-and-sound-studio.lovable.app";
}

async function mySubscriptions(context: { supabase: any; userId: string }) {
  const { data, error } = await context.supabase
    .from("subscriptions")
    .select(SUBSCRIPTION_COLUMNS)
    .eq("user_id", context.userId)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) throw new Error("Couldn't check your subscription. Please try again.");
  return (data ?? []) as SubscriptionSummary[];
}

export const createStripeCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const rows = await mySubscriptions(context);
    if (currentSubscription(rows)) throw new Error("You already have an active Creator plan.");
    const customerId = rows.find((r) => r.stripe_customer_id)?.stripe_customer_id ?? null;
    const email = (context.claims as { email?: string })?.email ?? null;
    const { createStripeCheckout: create } = await import("./stripe.server");
    return create({ userId: context.userId, email, customerId, origin: origin() });
  });

export const createCustomerPortal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const rows = await mySubscriptions(context);
    const customerId = rows.find((r) => r.stripe_customer_id)?.stripe_customer_id;
    if (!customerId) throw new Error("No Stripe subscription was found.");
    const { createStripePortal } = await import("./stripe.server");
    return createStripePortal({ customerId, origin: origin() });
  });

export const cancelSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const rows = await mySubscriptions(context);
    const subscription = currentSubscription(rows);
    if (!subscription?.stripe_subscription_id) throw new Error("You don't have an active plan to cancel.");
    const { cancelStripeSubscriptionAtPeriodEnd } = await import("./stripe.server");
    await cancelStripeSubscriptionAtPeriodEnd(subscription.stripe_subscription_id);
    return { ok: true, periodEnd: subscription.current_period_end };
  });
