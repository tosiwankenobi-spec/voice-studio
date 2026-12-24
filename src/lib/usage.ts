import { createServerOnlyFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { isRefundableFailure } from "./provider-error";
import { fetchAllPages } from "./paginate";

export const AI_CALL_LIMIT = 60;
export const AI_WINDOW_MS = 10 * 60 * 1000;
export const AI_LIMIT_MESSAGE =
  "You've made 60 AI calls in 10 minutes. Wait a few minutes, then try again.";
export class UsageLimitError extends Error {}
export type UsageKind =
  | "tts"
  | "cloned_tts"
  | "claude"
  | "scene_planning"
  | "transcription"
  | "word_timings_elevenlabs"
  | "word_timings_ai"
  | "voice_clone"
  | "voice_changer"
  | "voice_isolation"
  | "video"
  | "image"
  | "product_fetch"
  | "ad_planning"
  | "translation"
  | "tts_preview"
  | "elevenlabs_preview"
  | "agent_help";

/**
 * Reservations are recorded before the provider call (fail closed) and count
 * toward the 60-calls/10-minutes limiter even when refunded. A provider-side
 * failure (gateway/ElevenLabs 402/429/5xx, network) refunds the reservation
 * via refundAIUsage so it deducts no credits; user errors and content
 * refusals keep the charge. Returns the reservation row id for refunding.
 */
export const recordAIUsage = createServerOnlyFn(
  async (
    context: { supabase: SupabaseClient<Database>; userId: string },
    kind: UsageKind,
    units: number,
    now = Date.now(),
  ) => {
    if (!Number.isFinite(units) || units < 0 || units > 2147483647)
      throw new Error("Invalid usage amount.");
    const { count, error } = await context.supabase
      .from("usage_events")
      .select("id", { count: "exact", head: true })
      .eq("user_id", context.userId)
      .gt("created_at", new Date(now - AI_WINDOW_MS).toISOString());
    if (error || count === null) throw new Error("Couldn't check AI usage. Please try again.");
    if (count >= AI_CALL_LIMIT) throw new UsageLimitError(AI_LIMIT_MESSAGE);
    const plan = await context.supabase
      .from("account_plans")
      .select("plan")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (plan.error) throw new Error("Couldn't check your plan. Please try again.");
    const { currentSubscription, loadSubscriptions, monthlyCreditBlock, PLAN_CATALOG } =
      await import("./plans");
    const subscriptions = await loadSubscriptions(context.supabase, context.userId);
    // Missing subscriptions schema must not block usage: account_plans still
    // gates trial vs full (grandfathered full accounts keep working).
    if (subscriptions.error && !subscriptions.schemaMissing)
      throw new Error("Couldn't check your subscription. Please try again.");
    const paidSubscription = currentSubscription(subscriptions.rows, now);
    const paidPlan = paidSubscription?.product_id === "creator_plan" ? "creator" : null;
    // No row means trial: fail closed for accounts the sign-up trigger somehow missed.
    const planName = paidPlan || plan.data?.plan === "full" ? "full" : "trial";
    const {
      creditsFor,
      trialBlock,
      ELEVENLABS_CAPPED_KINDS,
      elevenLabsBlock,
      elevenLabsCharEquivalent,
      elevenLabsChars,
      monthStart,
    } = await import("./costs");
    let monthRows: { kind: string; units: number }[] | null = null;
    const loadMonthRows = async () => {
      if (monthRows) return monthRows;
      // Paginate: PostgREST caps responses at 1,000 rows regardless of
      // .limit(), which would undercount heavy users and over-grant.
      try {
        monthRows = await fetchAllPages<{ kind: string; units: number }>((from, to) =>
          context.supabase
            .from("usage_events")
            .select("kind, units")
            .eq("user_id", context.userId)
            .gte("created_at", monthStart(new Date(now)).toISOString())
            .order("created_at")
            .order("id")
            .range(from, to),
        );
      } catch {
        throw new Error("Couldn't check your monthly usage. Please try again.");
      }
      return monthRows;
    };
    // Hard stop: premium-voice characters are capped per month by plan, checked before the
    // reservation (and therefore before any ElevenLabs generation) so credits can't be burned.
    if (ELEVENLABS_CAPPED_KINDS.includes(kind)) {
      let cappedRows: { kind: string; units: number }[];
      try {
        cappedRows = await fetchAllPages((from, to) =>
          context.supabase
            .from("usage_events")
            .select("kind, units")
            .eq("user_id", context.userId)
            .in("kind", [...ELEVENLABS_CAPPED_KINDS])
            .gte("created_at", monthStart(new Date(now)).toISOString())
            .order("created_at")
            .order("id")
            .range(from, to),
        );
      } catch {
        throw new Error("Couldn't check your premium-voice usage. Please try again.");
      }
      const reason = elevenLabsBlock(
        planName,
        elevenLabsChars(cappedRows),
        elevenLabsCharEquivalent(kind, units),
      );
      if (reason) throw new UsageLimitError(reason);
    }
    // Credit-pack grants top up the allowance. A missing credit_grants table
    // (migration 0020 not applied yet) reads as no packs, never as free
    // credits; pack checkout separately refuses to sell until it exists.
    const { GRANT_COLUMNS, allocateGrants, packBalance } = await import("./credit-grants");
    let grants: import("./credit-grants").CreditGrant[] = [];
    if (planName !== "full" || paidPlan) {
      try {
        grants = await fetchAllPages((from, to) =>
          context.supabase
            .from("credit_grants")
            .select(GRANT_COLUMNS)
            .eq("user_id", context.userId)
            .order("created_at")
            .order("id")
            .range(from, to),
        );
      } catch (grantError) {
        const { isMissingSubscriptionSchemaError } = await import("./plans");
        if (!isMissingSubscriptionSchemaError(grantError as { code?: string; message?: string }))
          throw new Error("Couldn't check your credit packs. Please try again.");
        console.warn(
          "credit_grants unavailable; treating as no packs",
          (grantError as { message?: string }).message,
        );
      }
    }
    const packCredits = packBalance(grants, now);
    const cost = creditsFor(kind, units);
    let allowanceLeft = Number.POSITIVE_INFINITY;
    if (paidPlan) {
      const rows = await loadMonthRows();
      const used = rows.reduce((sum, r) => sum + creditsFor(r.kind, r.units), 0);
      allowanceLeft = Math.max(0, PLAN_CATALOG[paidPlan].monthlyCredits - used);
      const reason = monthlyCreditBlock(paidPlan, used, kind, units, packCredits);
      if (reason) throw new UsageLimitError(reason);
    } else if (planName === "trial") {
      let trialRows: { kind: string; units: number }[];
      try {
        trialRows = await fetchAllPages((from, to) =>
          context.supabase
            .from("usage_events")
            .select("kind, units")
            .eq("user_id", context.userId)
            .order("created_at")
            .order("id")
            .range(from, to),
        );
      } catch {
        throw new Error("Couldn't check your trial credits. Please try again.");
      }
      const used = trialRows.reduce((sum, r) => sum + creditsFor(r.kind, r.units), 0);
      const { TRIAL_CREDITS } = await import("./costs");
      allowanceLeft = Math.max(0, TRIAL_CREDITS - used);
      const reason = trialBlock(used, kind, units, packCredits);
      if (reason) throw new UsageLimitError(reason);
    }
    // Spend order: allowance first, then packs oldest-expiry first. The
    // excess is allocated now and deducted after the reservation lands.
    const excess = Math.max(0, cost - allowanceLeft);
    const allocations = allocateGrants(grants, excess, now);
    if (!allocations) throw new UsageLimitError("Not enough credits for this.");
    // The allowance check above can overshoot slightly under concurrency,
    // but pack deduction below is atomic (migration 0022 RPC), so pack
    // balances are conserved and can never be spent twice.
    const saved = await context.supabase
      .from("usage_events")
      .insert({
        user_id: context.userId,
        kind,
        units: Math.ceil(units),
      })
      .select("id")
      .single();
    if (saved.error || !saved.data) throw new Error("Couldn't record AI usage. Please try again.");
    if (allocations.length > 0) {
      // Deduct pack credits via service role (owners cannot write grants).
      // Any failure zeroes the reservation so the spend fails closed rather
      // than granting free pack-funded generation.
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        for (const allocation of allocations) {
          // Atomic decrement + guard + deduction record in one RPC
          // (migration 0022): concurrent generations serialize on the
          // grant row, so the same pack balance can't be deducted twice.
          const { data, error } = await supabaseAdmin.rpc("deduct_credit_grant", {
            p_user_id: context.userId,
            p_grant_id: allocation.grantId,
            p_usage_event_id: saved.data.id,
            p_credits: allocation.credits,
          });
          if (error || data !== true) throw error ?? new Error("grant deduction raced");
        }
      } catch (e) {
        console.error("credit pack deduction failed; voiding reservation", e);
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          // Restore any allocations that landed before the failure, so a
          // voided reservation never keeps the user's pack credits.
          const { data: landed } = await supabaseAdmin
            .from("credit_grant_deductions")
            .select("id")
            .eq("usage_event_id", saved.data.id)
            .eq("user_id", context.userId)
            .is("refunded_at", null);
          for (const deduction of landed ?? []) {
            await supabaseAdmin.rpc("refund_credit_grant_deduction", {
              p_user_id: context.userId,
              p_deduction_id: deduction.id,
            });
          }
          await supabaseAdmin
            .from("usage_events")
            .update({ units: 0 })
            .eq("id", saved.data.id)
            .eq("user_id", context.userId);
        } catch {
          // Best effort; the throw below still stops the provider call.
        }
        throw new Error("Couldn't record AI usage. Please try again.");
      }
    }
    return saved.data.id as string;
  },
);

/**
 * Refund one reservation after a provider-side failure: zero its units so it
 * deducts no credits and no premium characters, while the row itself stays
 * for the rate limiter and the Usage ledger. Authenticated users have only
 * SELECT/INSERT on usage_events (an UPDATE policy would let anyone zero
 * their own usage), so the refund runs on the service-role admin client,
 * scoped to this exact row and owner. Best-effort: never throws, so it can't
 * mask the provider error the user needs to see.
 */
export const refundAIUsage = createServerOnlyFn(
  async (
    context: { supabase: SupabaseClient<Database>; userId: string },
    reservationId: string | null | undefined,
  ): Promise<boolean> => {
    if (!reservationId) return false;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error } = await supabaseAdmin
        .from("usage_events")
        .update({ units: 0 })
        .eq("id", reservationId)
        .eq("user_id", context.userId)
        .gt("units", 0);
      if (error) {
        console.error("usage refund failed", error);
        return false;
      }
      try {
        // Restore any pack credits that funded this reservation, exactly once
        // (refunded_at guard), capped at the grant's original size.
        const { data: deductions } = await supabaseAdmin
          .from("credit_grant_deductions")
          .select("id, grant_id, credits")
          .eq("usage_event_id", reservationId)
          .eq("user_id", context.userId)
          .is("refunded_at", null);
        for (const deduction of deductions ?? []) {
          // Atomic claim-and-restore (migration 0022): a concurrent double
          // refund restores exactly once, capped at the grant's size.
          const { error: restoreError } = await supabaseAdmin.rpc(
            "refund_credit_grant_deduction",
            { p_user_id: context.userId, p_deduction_id: deduction.id },
          );
          if (restoreError) console.error("pack credit restore failed", restoreError);
        }
      } catch (e) {
        console.error("pack credit restore failed", e);
      }
      return true;
    } catch (e) {
      console.error("usage refund failed", e);
      return false;
    }
  },
);

/**
 * Run a paid provider call; on a provider-side failure refund the
 * reservation before rethrowing, so the attempt costs the user nothing.
 */
export async function refundOnProviderFailure<T>(
  context: { supabase: SupabaseClient<Database>; userId: string },
  reservationId: string | null | undefined,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (isRefundableFailure(e)) await refundAIUsage(context, reservationId);
    throw e;
  }
}
