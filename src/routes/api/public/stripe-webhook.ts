import { createFileRoute } from "@tanstack/react-router";
import { stripeStatusGrantsAccess, subscriptionRow, type StripeSubscriptionLike } from "@/lib/stripe";

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type StripeEvent = {
  type: string;
  livemode?: boolean;
  data: { object: Record<string, any> };
};

async function syncSubscription(sub: StripeSubscriptionLike, livemode: boolean, userIdHint?: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const row = subscriptionRow(sub, livemode);
  let userId = userIdHint || sub.metadata?.["user_id"];
  if (!userId || !USER_ID.test(userId)) {
    const existing = await supabaseAdmin
      .from("subscriptions")
      .select("user_id")
      .eq("stripe_subscription_id", sub.id)
      .maybeSingle();
    userId = existing.data?.user_id;
  }
  if (!userId || !USER_ID.test(userId)) {
    console.warn("Stripe subscription without a valid user ID; skipping", sub.id);
    return;
  }
  const { error } = await supabaseAdmin
    .from("subscriptions")
    .upsert({ user_id: userId, ...row }, { onConflict: "stripe_subscription_id" });
  if (error) throw error;

  // Flip the account plan: full while the subscription grants access (or is
  // canceled but still inside its paid period), back to trial once it ends.
  const periodEnd = row.current_period_end ? Date.parse(row.current_period_end) : null;
  const grants =
    stripeStatusGrantsAccess(sub.status) ||
    (sub.status === "canceled" && periodEnd !== null && periodEnd > Date.now());
  const planUpdate = grants
    ? {
        plan: "full",
        stripe_customer_id: sub.customer,
        stripe_subscription_id: sub.id,
        stripe_status: sub.status,
        stripe_current_period_end: row.current_period_end,
      }
    : {
        plan: "trial",
        stripe_customer_id: sub.customer,
        stripe_subscription_id: sub.id,
        stripe_status: sub.status,
        stripe_current_period_end: row.current_period_end,
      };
  const { error: planError } = await supabaseAdmin
    .from("account_plans")
    .upsert({ user_id: userId, ...planUpdate }, { onConflict: "user_id" });
  if (planError) {
    // Migration may not be applied yet; subscription row above still gates usage.
    console.warn("account_plans Stripe update failed", planError.message);
    if (grants) {
      await supabaseAdmin.from("account_plans").upsert(
        { user_id: userId, plan: "full" },
        { onConflict: "user_id" },
      );
    }
  }
}

async function handleEvent(event: StripeEvent) {
  const object = event.data.object;
  const livemode = Boolean(event.livemode);
  switch (event.type) {
    case "checkout.session.completed": {
      if (object["mode"] !== "subscription" || !object["subscription"]) return;
      const { retrieveStripeSubscription } = await import("@/lib/stripe.server");
      const sub = await retrieveStripeSubscription(String(object["subscription"]));
      await syncSubscription(sub, livemode, object["client_reference_id"] || object["metadata"]?.["user_id"]);
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncSubscription(object as StripeSubscriptionLike, livemode);
      break;
    case "invoice.payment_failed": {
      const subId = object["subscription"] || object["parent"]?.["subscription_details"]?.["subscription"];
      if (!subId) return;
      const { retrieveStripeSubscription } = await import("@/lib/stripe.server");
      const sub = await retrieveStripeSubscription(String(subId));
      await syncSubscription(sub, livemode);
      break;
    }
    default:
      break;
  }
}

export const Route = createFileRoute("/api/public/stripe-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const payload = await request.text();
        const { verifyStripeWebhook } = await import("@/lib/stripe.server");
        if (!verifyStripeWebhook(payload, request.headers.get("stripe-signature"))) {
          return new Response("Invalid signature", { status: 400 });
        }
        try {
          await handleEvent(JSON.parse(payload) as StripeEvent);
          return Response.json({ received: true });
        } catch (error) {
          console.error("Stripe webhook error:", error);
          return new Response("Stripe event could not be processed", { status: 400 });
        }
      },
    },
  },
});
