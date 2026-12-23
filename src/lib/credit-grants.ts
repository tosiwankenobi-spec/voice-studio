import { CREDIT_PACKS, type CreditPackId } from "./plans";

/**
 * Credit-pack grants: one-time top-ups bought through Stripe Checkout.
 * Pure logic only — the grant rows live in `credit_grants` (migration 0020),
 * written exclusively by the Stripe webhook (service role), read by the owner
 * under RLS. Spend order: plan allowance first (it resets / is one-time),
 * then pack grants oldest-expiry first, so a monthly reset can never refill
 * pack credits — `remaining_credits` is decremented as packs are spent.
 */

export type CreditGrant = {
  id: string;
  credits: number;
  remaining_credits: number;
  pack_id: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
};

export const GRANT_COLUMNS =
  "id,credits,remaining_credits,pack_id,expires_at,revoked_at,created_at";

/** Pack credits last 12 months from purchase (stated at checkout/pricing). */
export function grantExpiry(from = new Date()): string {
  const expiry = new Date(from);
  expiry.setFullYear(expiry.getFullYear() + 1);
  return expiry.toISOString();
}

export function grantIsSpendable(grant: CreditGrant, now = Date.now()): boolean {
  return (
    !grant.revoked_at &&
    grant.remaining_credits > 0 &&
    Date.parse(grant.expires_at) > now
  );
}

/** Spendable grants, oldest expiry first (the order packs are spent in). */
export function spendableGrants(
  grants: readonly CreditGrant[],
  now = Date.now(),
): CreditGrant[] {
  return grants
    .filter((grant) => grantIsSpendable(grant, now))
    .sort(
      (a, b) =>
        a.expires_at.localeCompare(b.expires_at) ||
        a.created_at.localeCompare(b.created_at),
    );
}

export function packBalance(grants: readonly CreditGrant[], now = Date.now()): number {
  return spendableGrants(grants, now).reduce(
    (sum, grant) => sum + grant.remaining_credits,
    0,
  );
}

/** Soonest expiry among spendable grants, for balance display. */
export function nextPackExpiry(
  grants: readonly CreditGrant[],
  now = Date.now(),
): string | null {
  return spendableGrants(grants, now)[0]?.expires_at ?? null;
}

export type GrantAllocation = { grantId: string; credits: number };

/**
 * Allocate `excess` credits (the part of a spend beyond the plan allowance)
 * across spendable grants, oldest expiry first. Returns null when the packs
 * cannot cover it — the caller blocks the spend instead of overspending.
 */
export function allocateGrants(
  grants: readonly CreditGrant[],
  excess: number,
  now = Date.now(),
): GrantAllocation[] | null {
  if (!(excess > 0)) return [];
  const allocations: GrantAllocation[] = [];
  let left = excess;
  for (const grant of spendableGrants(grants, now)) {
    if (left <= 0) break;
    const take = Math.min(grant.remaining_credits, left);
    allocations.push({ grantId: grant.id, credits: take });
    left -= take;
  }
  return left <= 0 ? allocations : null;
}

export function isCreditPackId(value: unknown): value is CreditPackId {
  return typeof value === "string" && value in CREDIT_PACKS;
}

export type PackSessionLike = {
  id: string;
  mode?: string;
  payment_status?: string;
  amount_subtotal?: number | null;
  currency?: string | null;
  payment_intent?: string | null;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
};

/**
 * Validate a completed Checkout session as a credit-pack purchase and map it
 * to the grant row. Credits/price come from the catalog, never from session
 * metadata — metadata only names the pack and the buyer. Returns null for
 * anything that is not a paid, correctly-priced pack session.
 */
export function packGrantRow(
  session: PackSessionLike,
  livemode: boolean,
  now = new Date(),
): {
  user_id: string;
  credits: number;
  remaining_credits: number;
  pack_id: CreditPackId;
  stripe_session_id: string;
  stripe_payment_intent_id: string | null;
  amount_total: number;
  currency: string;
  environment: string;
  expires_at: string;
} | null {
  if (session.mode !== "payment" || session.payment_status !== "paid") return null;
  const metadata = session.metadata ?? {};
  if (metadata["kind"] !== "credit_pack") return null;
  const packId = metadata["pack_id"];
  if (!isCreditPackId(packId)) return null;
  const pack = CREDIT_PACKS[packId];
  const userId = session.client_reference_id || metadata["user_id"];
  if (!userId) return null;
  // Subtotal is pre-tax: it must equal the catalog price exactly.
  if (session.amount_subtotal !== pack.amount) return null;
  if ((session.currency ?? "").toLowerCase() !== pack.currency.toLowerCase()) return null;
  return {
    user_id: userId,
    credits: pack.credits,
    remaining_credits: pack.credits,
    pack_id: packId,
    stripe_session_id: session.id,
    stripe_payment_intent_id: session.payment_intent ?? null,
    amount_total: pack.amount,
    currency: pack.currency,
    environment: livemode ? "live" : "sandbox",
    expires_at: grantExpiry(now),
  };
}
