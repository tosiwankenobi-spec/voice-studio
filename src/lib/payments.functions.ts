import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { currentSubscription, loadSubscriptions } from "@/lib/plans";
import { isCreditPackId } from "@/lib/credit-grants";

function origin(): string {
  const request = getRequest();
  const url = request ? new URL(request.url) : null;
  return process.env["APP_ORIGIN"] || url?.origin || "https://script-and-sound-studio.lovable.app";
}

async function mySubscriptions(
  context: { supabase: any; userId: string },
  // Checkout may proceed when the subscriptions schema is missing entirely
  // (treated as no known subscription; the repair migration + webhook sync
  // restore the table). Portal/cancel require a real subscription row, so
  // they keep failing clearly instead.
  allowMissingSchema = false,
) {
  const { rows, error, schemaMissing } = await loadSubscriptions(context.supabase, context.userId);
  if (schemaMissing && allowMissingSchema) return [];
  if (error) throw new Error("Couldn't check your subscription. Please try again.");
  return rows;
}

export const createStripeCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const rows = await mySubscriptions(context, true);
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

/**
 * One-time credit-pack checkout. Trial and Creator accounts can both top up.
 * Fails closed before Stripe if the credit_grants table is not migrated yet,
 * so nobody can pay for credits the webhook cannot grant.
 */
export const createCreditPackCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { packId: string }) => {
    if (!isCreditPackId(d?.packId)) throw new Error("Unknown credit pack.");
    return { packId: d.packId };
  })
  .handler(async ({ context, data }) => {
    const probe = await context.supabase.from("credit_grants").select("id").limit(1);
    if (probe.error) {
      console.error("credit_grants probe failed", probe.error.code, probe.error.message);
      throw new Error("Credit packs aren't available yet. Please try again later.");
    }
    const rows = await mySubscriptions(context, true);
    const customerId = rows.find((r) => r.stripe_customer_id)?.stripe_customer_id ?? null;
    const email = (context.claims as { email?: string })?.email ?? null;
    const { createStripePackCheckout } = await import("./stripe.server");
    return createStripePackCheckout({
      packId: data.packId,
      userId: context.userId,
      email,
      customerId,
      origin: origin(),
    });
  });
