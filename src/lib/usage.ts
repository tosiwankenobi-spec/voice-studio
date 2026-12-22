import { createServerOnlyFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { isRefundableFailure } from "./provider-error";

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
    const { currentSubscription, loadSubscriptions, monthlyCreditBlock } = await import("./plans");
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
      const rows = await context.supabase
        .from("usage_events")
        .select("kind, units")
        .eq("user_id", context.userId)
        .gte("created_at", monthStart(new Date(now)).toISOString())
        .limit(10000);
      if (rows.error) throw new Error("Couldn't check your monthly usage. Please try again.");
      monthRows = rows.data;
      return monthRows;
    };
    // Hard stop: premium-voice characters are capped per month by plan, checked before the
    // reservation (and therefore before any ElevenLabs generation) so credits can't be burned.
    if (ELEVENLABS_CAPPED_KINDS.includes(kind)) {
      const rows = await context.supabase
        .from("usage_events")
        .select("kind, units")
        .eq("user_id", context.userId)
        .in("kind", [...ELEVENLABS_CAPPED_KINDS])
        .gte("created_at", monthStart(new Date(now)).toISOString())
        .limit(10000);
      if (rows.error) throw new Error("Couldn't check your premium-voice usage. Please try again.");
      const reason = elevenLabsBlock(
        planName,
        elevenLabsChars(rows.data),
        elevenLabsCharEquivalent(kind, units),
      );
      if (reason) throw new UsageLimitError(reason);
    }
    if (paidPlan) {
      const rows = await loadMonthRows();
      const used = rows.reduce((sum, r) => sum + creditsFor(r.kind, r.units), 0);
      const reason = monthlyCreditBlock(paidPlan, used, kind, units);
      if (reason) throw new UsageLimitError(reason);
    } else if (planName === "trial") {
      const rows = await context.supabase
        .from("usage_events")
        .select("kind, units")
        .eq("user_id", context.userId)
        .limit(5000);
      if (rows.error) throw new Error("Couldn't check your trial credits. Please try again.");
      const used = rows.data.reduce((sum, r) => sum + creditsFor(r.kind, r.units), 0);
      const reason = trialBlock(used, kind, units);
      if (reason) throw new UsageLimitError(reason);
    }
    // Deliberately not atomic: a small concurrent overshoot is accepted.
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
