import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

vi.mock("@tanstack/react-start", () => ({ createServerOnlyFn: (fn: unknown) => fn }));

// Simulates the migration-0022 RPC: decrement+guard as one atomic step.
const { grantState, rpc } = vi.hoisted(() => {
  const grantState = { balance: 15 };
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
  if (name === "deduct_credit_grant") {
    const credits = args["p_credits"] as number;
    if (grantState.balance < credits) return { data: false, error: null };
    grantState.balance -= credits;
    return { data: true, error: null };
  }
  return { data: true, error: null };
  });
  return { grantState, rpc };
});
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc,
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ is: async () => ({ data: [], error: null }) }) }),
      }),
      update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
    }),
  },
}));

import { recordAIUsage } from "./usage";

function chain(result: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ["eq", "gt", "gte", "in", "order", "range", "limit", "is", "select"])
    c[m] = () => c;
  c["maybeSingle"] = async () => result;
  c["single"] = async () => result;
  c["then"] = (resolve: (v: unknown) => void) => resolve(result);
  return c;
}

function trialContext() {
  let reservation = 0;
  const supabase = {
    from: vi.fn((table: string) => ({
      select: (_cols: string, opts?: { count?: string }) => {
        if (table === "account_plans") return chain({ data: { plan: "trial" }, error: null });
        if (table === "subscriptions") return chain({ data: [], error: null });
        if (table === "credit_grants")
          return chain({
            data: [
              {
                id: "grant-1",
                credits: 500,
                remaining_credits: 15, // stale snapshot both racers read
                pack_id: "pack_500",
                expires_at: new Date(Date.now() + 86_400_000).toISOString(),
                revoked_at: null,
                created_at: new Date().toISOString(),
              },
            ],
            error: null,
          });
        // usage_events: rate-limit count, then trial rows (7 images = 140cr).
        if (opts?.count) return chain({ count: 0, error: null });
        return chain({
          data: Array.from({ length: 7 }, () => ({ kind: "image", units: 1 })),
          error: null,
        });
      },
      insert: () => chain({ data: { id: `res-${++reservation}` }, error: null }),
    })),
  } as unknown as SupabaseClient<Database>;
  return { supabase, userId: "user-1" };
}

describe("atomic credit-pack deduction", () => {
  it("a second generation cannot deduct the same pack balance twice", async () => {
    // Both racers read the same stale grant snapshot (15) and allocate 10;
    // the atomic RPC is the only thing that can stop the second deduction.
    // (Run sequentially here: vitest's mock registry races on concurrent
    // dynamic imports; SQL-level concurrency is verified against the DB.)
    grantState.balance = 15; // each image needs 10 pack credits past trial
    rpc.mockClear();
    const results = await Promise.allSettled([
      recordAIUsage(trialContext(), "image", 1),
    ]);
    results.push(
      ...(await Promise.allSettled([recordAIUsage(trialContext(), "image", 1)])),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    // Exactly one 10-credit deduction landed; balance conserved.
    expect(grantState.balance).toBe(5);
    expect(rpc.mock.calls.filter(([name]) => name === "deduct_credit_grant")).toHaveLength(2);
  });
});
