import { createServerOnlyFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { SubscriptionSummary } from "@/lib/plans";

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
  | "video"
  | "image"
  | "product_fetch"
  | "ad_planning"
  | "translation"
  | "tts_preview"
  | "elevenlabs_preview";

/** Reservations count attempts, including provider failures; they are not billing records. */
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
    const { getServerPaddleEnvironment } = await import("./paddle.server");
    const { currentSubscription, monthlyCreditBlock } = await import("./plans");
    const subscriptions = await context.supabase
      .from("subscriptions")
      .select("paddle_subscription_id,paddle_customer_id,product_id,price_id,status,current_period_start,current_period_end,cancel_at_period_end,environment,created_at")
      .eq("user_id", context.userId)
      .eq("environment", getServerPaddleEnvironment())
      .order("created_at", { ascending: false })
      .limit(10);
    if (subscriptions.error) throw new Error("Couldn't check your subscription. Please try again.");
    const paidSubscription = currentSubscription(
      (subscriptions.data ?? []) as SubscriptionSummary[],
      now,
    );
    const paidPlan = paidSubscription?.product_id === "creator_plan"
      ? "creator"
      : paidSubscription?.product_id === "studio_plan"
        ? "studio"
        : null;
    // No row means trial: fail closed for accounts the sign-up trigger somehow missed.
    const planName = paidPlan || plan.data?.plan === "full" ? "full" : "trial";
    const { creditsFor, trialBlock, ELEVENLABS_CHAR_KINDS, elevenLabsBlock, elevenLabsChars, monthStart } =
      await import("./costs");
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
    if (ELEVENLABS_CHAR_KINDS.includes(kind)) {
      const rows = await context.supabase
        .from("usage_events")
        .select("kind, units")
        .eq("user_id", context.userId)
        .in("kind", [...ELEVENLABS_CHAR_KINDS])
        .gte("created_at", monthStart(new Date(now)).toISOString())
        .limit(10000);
      if (rows.error) throw new Error("Couldn't check your premium-voice usage. Please try again.");
      const reason = elevenLabsBlock(planName, elevenLabsChars(rows.data), Math.ceil(units));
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
    const saved = await context.supabase.from("usage_events").insert({
      user_id: context.userId,
      kind,
      units: Math.ceil(units),
    });
    if (saved.error) throw new Error("Couldn't record AI usage. Please try again.");
  },
);
