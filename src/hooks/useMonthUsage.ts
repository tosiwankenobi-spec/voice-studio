import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ELEVENLABS_MONTHLY_CHAR_CAPS, MONTHLY_ALLOWANCE, TRIAL_CREDITS, type Plan, creditsLeft, elevenLabsChars, elevenLabsRemaining, estimateElevenLabsCostUsd, monthStart, summarizeUsage, type UsageRow } from "@/lib/costs";
import { useAuth } from "@/hooks/useAuth";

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

async function loadPlan(): Promise<{ plan: Plan; rows: UsageRow[]; monthRows: UsageRow[] }> {
  const { data, error } = await supabase.from("account_plans").select("plan").maybeSingle();
  if (error) throw error;
  const plan: Plan = data?.plan === "full" ? "full" : "trial";
  const monthRows = await loadMonth();
  if (plan === "full") return { plan, rows: monthRows, monthRows };
  const all = await supabase.from("usage_events").select("kind, units, created_at").limit(5000);
  if (all.error) throw all.error;
  return { plan, rows: all.data, monthRows };
}

/** Trial accounts see their one-time trial credits; full accounts see this calendar month. */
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
        estCostUsd: estimateElevenLabsCostUsd(elevenUsed),
      }
    : null;
  const trial = q.data?.plan === "trial";
  const allowance = trial ? TRIAL_CREDITS : MONTHLY_ALLOWANCE;
  return {
    ...q,
    summary,
    eleven,
    trial,
    allowance,
    left: summary ? creditsLeft(summary.total, allowance) : null,
    share: summary ? summary.total / allowance : 0,
  };
}
