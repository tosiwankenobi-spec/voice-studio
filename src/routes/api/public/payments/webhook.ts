import { createFileRoute } from "@tanstack/react-router";

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type PaymentEnvironment = "sandbox" | "live";
type SubscriptionItem = {
  price?: { id?: string; importMeta?: { externalId?: string } };
  product?: { id?: string; importMeta?: { externalId?: string } };
};
type SubscriptionEvent = {
  id: string;
  customerId: string;
  status: string;
  items?: SubscriptionItem[];
  currentBillingPeriod?: { startsAt?: string; endsAt?: string } | null;
  scheduledChange?: { action?: string } | null;
  customData?: { userId?: string } | null;
};

function planIdentifiers(items: SubscriptionItem[] | undefined) {
  const item = items?.[0];
  const priceId = item?.price?.importMeta?.externalId;
  const productId = item?.product?.importMeta?.externalId;
  return priceId && productId ? { priceId, productId } : null;
}

async function handleSubscriptionCreated(data: SubscriptionEvent, environment: PaymentEnvironment) {
  const userId = data.customData?.userId;
  if (!userId || !USER_ID.test(userId)) throw new Error("Subscription has no valid user ID");
  const identifiers = planIdentifiers(data.items);
  if (!identifiers) {
    console.warn("Skipping subscription without human-readable plan IDs");
    return;
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("subscriptions").upsert(
    {
      user_id: userId,
      paddle_subscription_id: data.id,
      paddle_customer_id: data.customerId,
      product_id: identifiers.productId,
      price_id: identifiers.priceId,
      status: data.status,
      current_period_start: data.currentBillingPeriod?.startsAt ?? null,
      current_period_end: data.currentBillingPeriod?.endsAt ?? null,
      cancel_at_period_end: data.scheduledChange?.action === "cancel",
      environment,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "paddle_subscription_id" },
  );
  if (error) throw error;
}

async function handleSubscriptionUpdated(data: SubscriptionEvent, environment: PaymentEnvironment) {
  const identifiers = planIdentifiers(data.items);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin
    .from("subscriptions")
    .update({
      status: data.status,
      current_period_start: data.currentBillingPeriod?.startsAt ?? null,
      current_period_end: data.currentBillingPeriod?.endsAt ?? null,
      cancel_at_period_end: data.scheduledChange?.action === "cancel",
      ...(identifiers
        ? { product_id: identifiers.productId, price_id: identifiers.priceId }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("paddle_subscription_id", data.id)
    .eq("environment", environment);
  if (error) throw error;
}

async function handleSubscriptionCanceled(data: SubscriptionEvent, environment: PaymentEnvironment) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin
    .from("subscriptions")
    .update({
      status: "canceled",
      cancel_at_period_end: true,
      updated_at: new Date().toISOString(),
    })
    .eq("paddle_subscription_id", data.id)
    .eq("environment", environment);
  if (error) throw error;
}

async function handleWebhook(request: Request, environment: PaymentEnvironment) {
  const { verifyWebhook } = await import("@/lib/paddle.server");
  const event = await verifyWebhook(request, environment);
  const data = event.data as unknown as SubscriptionEvent;
  switch (event.eventType) {
    case "subscription.created":
      await handleSubscriptionCreated(data, environment);
      break;
    case "subscription.updated":
      await handleSubscriptionUpdated(data, environment);
      break;
    case "subscription.canceled":
      await handleSubscriptionCanceled(data, environment);
      break;
    default:
      console.log("Payment event received:", event.eventType);
  }
}

export const Route = createFileRoute("/api/public/payments/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const parameter = new URL(request.url).searchParams.get("env");
        const environment: PaymentEnvironment = parameter === "live" ? "live" : "sandbox";
        try {
          await handleWebhook(request, environment);
          return Response.json({ received: true });
        } catch (error) {
          console.error("Payment webhook error:", error);
          return new Response("Payment event could not be processed", { status: 400 });
        }
      },
    },
  },
});
