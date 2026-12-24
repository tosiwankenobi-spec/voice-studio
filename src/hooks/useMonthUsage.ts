import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  ELEVENLABS_MONTHLY_CHAR_CAPS,
  MONTHLY_ALLOWANCE,
  TRIAL_CREDITS,
  type Plan,
  creditsLeft,
  elevenLabsChars,
  elevenLabsRemaining,
  monthStart,
  summarizeUsage,
  type UsageRow,
} from "@/lib/costs";
import { useAuth } from "@/hooks/useAuth";
import {
  GRANT_COLUMNS,
  nextPackExpiry,
  packBalance,
  type CreditGrant,
} from "@/lib/credit-grants";
import {
  currentSubscription,
  loadSubscriptions,
  paidPlanForProduct,
  PLAN_CATALOG,
  type PaidPlanId,
  type SubscriptionSummary,
} from "@/lib/plans";

async function loadMonth(): Promise<UsageRow[]> {
  const rows: UsageRow[] = [];
  const since = monthStart().toISOString();
  // Page through the month in chunks of 1000 (PostgREST's default cap).
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("usage_events")
      .select("kind, units, created_at")
      .gte("created_at", since)
      .order("created_at")
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function loadPlan(): Promise<{
  plan: Plan;
  paidPlan: PaidPlanId | null;
  subscription: SubscriptionSummary | null;
  rows: UsageRow[];
  monthRows: UsageRow[];
  grants: CreditGrant[];
}> {
  const [account, subscriptions] = await Promise.all([
    supabase.from("account_plans").select("plan").maybeSingle(),
    loadSubscriptions(supabase),
  ]);
  if (account.error) throw account.error;
  if (subscriptions.error && !subscriptions.schemaMissing) throw subscriptions.error;
  const subscription = currentSubscription(subscriptions.rows);
  const paidPlan = subscription ? paidPlanForProduct(subscription.product_id) : null;
  const plan: Plan = paidPlan || account.data?.plan === "full" ? "full" : "trial";
  const monthRows = await loadMonth();
  // Pack grants: missing table (migration pending) reads as no packs.
  const grantRows = await supabase.from("credit_grants").select(GRANT_COLUMNS).limit(200);
  const grants = (grantRows.error ? [] : (grantRows.data ?? [])) as CreditGrant[];
  if (plan === "full")
    return { plan, paidPlan, subscription, rows: monthRows, monthRows, grants };
  // Trial total: page past PostgREST's 1,000-row cap like the month load.
  const { fetchAllPages } = await import("@/lib/paginate");
  const rows = await fetchAllPages<UsageRow>((from, to) =>
    supabase
      .from("usage_events")
      .select("kind, units, created_at")
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  return { plan, paidPlan, subscription, rows, monthRows, grants };
}

/** Trial accounts see one-time credits; paid and legacy full accounts see this calendar month. */
export function useMonthUsage() {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ["usage", "month", user?.id],
    queryFn: loadPlan,
    enabled: !!user,
    staleTime: 15_000,
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
  });
  const summary = q.data ? summarizeUsage(q.data.rows) : null;
  const elevenUsed = q.data ? elevenLabsChars(q.data.monthRows ?? q.data.rows) : 0;
  const elevenCap = ELEVENLABS_MONTHLY_CHAR_CAPS[q.data?.plan ?? "trial"];
  const eleven = q.data
    ? {
        used: elevenUsed,
        cap: elevenCap,
        remaining: elevenLabsRemaining(q.data.plan, elevenUsed),
        share: elevenCap ? elevenUsed / elevenCap : 0,
      }
    : null;
  const trial = q.data?.plan === "trial";
  const paidPlan = q.data?.paidPlan ?? null;
  const allowance = paidPlan
    ? PLAN_CATALOG[paidPlan].monthlyCredits
    : trial
      ? TRIAL_CREDITS
      : MONTHLY_ALLOWANCE;
  return {
    ...q,
    summary,
    eleven,
    trial,
    paidPlan,
    subscription: q.data?.subscription ?? null,
    allowance,
    // Pack credits sit on top of the allowance and are spent after it.
    packCredits: q.data ? packBalance(q.data.grants ?? []) : 0,
    packExpiry: q.data ? nextPackExpiry(q.data.grants ?? []) : null,
    grants: q.data?.grants ?? [],
    left: summary
      ? creditsLeft(summary.total, allowance) + (q.data ? packBalance(q.data.grants ?? []) : 0)
      : null,
    rows: q.data?.rows ?? [],
    monthRows: q.data?.monthRows ?? [],
    share: summary ? summary.total / (allowance + (q.data ? packBalance(q.data.grants ?? []) : 0)) : 0,
  };
}
