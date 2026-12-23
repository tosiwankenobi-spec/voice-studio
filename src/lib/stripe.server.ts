import {
  stripeCheckoutParams,
  stripePackCheckoutParams,
  verifyStripeSignature,
  type StripeSubscriptionLike,
} from "./stripe";
import type { CreditPackId } from "./plans";

/**
 * Stripe server helpers. Uses the Stripe HTTP API directly (no SDK dependency),
 * same approach as the Verolane Direct Shop. Secrets live in Lovable:
 * STRIPE_SECRET_KEY (restricted key) and STRIPE_WEBHOOK_SECRET.
 */

function secretKey(): string {
  const key = process.env["STRIPE_SECRET_KEY"];
  if (!key) throw new Error("Payments aren't available yet. Please try again later.");
  return key;
}

export function stripeConfigured(): boolean {
  return Boolean(process.env["STRIPE_SECRET_KEY"]);
}

async function stripePost<T>(path: string, params: Record<string, string>): Promise<T> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params).toString(),
  });
  const result = (await response.json()) as T & { error?: { message?: string } };
  if (!response.ok) {
    console.error("Stripe API error", path, result.error?.message);
    throw new Error("Payments couldn't open. Please try again.");
  }
  return result;
}

async function stripeGet<T>(path: string): Promise<T> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${secretKey()}` },
  });
  const result = (await response.json()) as T & { error?: { message?: string } };
  if (!response.ok) {
    console.error("Stripe API error", path, result.error?.message);
    throw new Error("Couldn't check your subscription. Please try again.");
  }
  return result;
}

export async function createStripeCheckout(input: {
  userId: string;
  email?: string | null;
  customerId?: string | null;
  origin: string;
}): Promise<{ url: string }> {
  const session = await stripePost<{ url?: string }>(
    "checkout/sessions",
    stripeCheckoutParams(input),
  );
  if (!session.url) throw new Error("Checkout couldn't open. Please try again.");
  return { url: session.url };
}

export async function createStripePortal(input: {
  customerId: string;
  origin: string;
}): Promise<{ url: string }> {
  const session = await stripePost<{ url?: string }>("billing_portal/sessions", {
    customer: input.customerId,
    return_url: `${input.origin}/pricing`,
  });
  if (!session.url) throw new Error("Billing management couldn't open.");
  return { url: session.url };
}

export async function cancelStripeSubscriptionAtPeriodEnd(
  subscriptionId: string,
): Promise<StripeSubscriptionLike> {
  return stripePost<StripeSubscriptionLike>(`subscriptions/${subscriptionId}`, {
    cancel_at_period_end: "true",
  });
}

export async function retrieveStripeSubscription(
  subscriptionId: string,
): Promise<StripeSubscriptionLike & { livemode?: boolean }> {
  return stripeGet(`subscriptions/${subscriptionId}`);
}

export function verifyStripeWebhook(payload: string, signatureHeader: string | null): boolean {
  const secret = process.env["STRIPE_WEBHOOK_SECRET"];
  if (!secret) return false;
  return verifyStripeSignature(payload, signatureHeader, secret);
}

export async function createStripePackCheckout(input: {
  packId: CreditPackId;
  userId: string;
  email?: string | null;
  customerId?: string | null;
  origin: string;
}): Promise<{ url: string }> {
  const session = await stripePost<{ url?: string }>(
    "checkout/sessions",
    stripePackCheckoutParams(input),
  );
  if (!session.url) throw new Error("Checkout couldn't open. Please try again.");
  return { url: session.url };
}
