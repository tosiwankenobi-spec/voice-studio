import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
vi.mock("@tanstack/react-start", () => ({ createServerOnlyFn: (fn: unknown) => fn }));
const adminUpdate = vi.fn();
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => ({ update: adminUpdate }) },
}));
import { recordAIUsage, refundAIUsage, refundOnProviderFailure } from "./usage";
import { gatewayFailureError } from "./provider-error";

function setup(count: number | null = 0, readError: unknown = null, writeError: unknown = null) {
  const rows: { user_id: string; kind: string; units: number }[] = [];
  const gt = vi.fn(async () => ({ count, error: readError }));
  const eq = vi.fn(() => ({ gt }));
  const select = vi.fn(() => ({ eq }));
  const insert = vi.fn((row: (typeof rows)[number]) => ({
    select: () => ({
      single: async () => {
        if (!writeError) rows.push(row);
        return { data: writeError ? null : { id: "res-1" }, error: writeError };
      },
    }),
  }));
  const planSelect = vi.fn(() => ({
    eq: () => ({ maybeSingle: async () => ({ data: { plan: "full" }, error: null }) }),
  }));
  const supabase = {
    from: vi.fn((table: string) =>
      table === "account_plans"
        ? { select: planSelect }
        : table === "subscriptions"
          ? {
              select: () => ({
                eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }),
              }),
            }
          : { select, insert },
    ),
  } as unknown as SupabaseClient<Database>;
  return { context: { supabase, userId: "owner" }, rows, eq, gt, insert };
}

describe("AI usage reservations", () => {
  it("allows the 60th call but rejects the 61st", async () => {
    const allowed = setup(59);
    await recordAIUsage(allowed.context, "image", 1);
    expect(allowed.rows).toHaveLength(1);
    const blocked = setup(60);
    await expect(recordAIUsage(blocked.context, "image", 1)).rejects.toThrow("60 AI calls");
    expect(blocked.insert).not.toHaveBeenCalled();
  });
  it("counts only this user's calls within the last 10 minutes", async () => {
    const s = setup();
    await recordAIUsage(s.context, "claude", 1, Date.parse("2026-10-20T13:46:00Z"));
    expect(s.eq).toHaveBeenCalledWith("user_id", "owner");
    expect(s.gt).toHaveBeenCalledWith("created_at", "2026-10-20T13:36:00.000Z");
  });
  it("stores TTS characters", async () => {
    const s = setup();
    await recordAIUsage(s.context, "tts", "Hello".length);
    expect(s.rows[0]).toEqual({ user_id: "owner", kind: "tts", units: 5 });
  });
  it("stores integer seconds for video and transcription", async () => {
    const s = setup();
    await recordAIUsage(s.context, "video", 8);
    await recordAIUsage(s.context, "transcription", 9.2);
    expect(s.rows.map(({ kind, units }) => ({ kind, units }))).toEqual([
      { kind: "video", units: 8 },
      { kind: "transcription", units: 10 },
    ]);
  });
  it("stores one unit for Claude and images", async () => {
    const s = setup();
    await recordAIUsage(s.context, "claude", 1);
    await recordAIUsage(s.context, "image", 1);
    expect(s.rows.map(({ kind, units }) => ({ kind, units }))).toEqual([
      { kind: "claude", units: 1 },
      { kind: "image", units: 1 },
    ]);
  });
  it("fails closed if counting or saving is unavailable", async () => {
    const s = setup(null, new Error("offline"));
    await expect(recordAIUsage(s.context, "image", 1)).rejects.toThrow("check AI usage");
    expect(s.insert).not.toHaveBeenCalled();
    await expect(
      recordAIUsage(setup(0, null, new Error("offline")).context, "image", 1),
    ).rejects.toThrow("record AI usage");
  });
  it("rejects invalid integer usage amounts", async () => {
    const s = setup();
    for (const value of [-1, NaN, Infinity, 2147483648]) {
      await expect(recordAIUsage(s.context, "tts", value)).rejects.toThrow("Invalid usage");
    }
    expect(s.insert).not.toHaveBeenCalled();
  });
  it("stops a trial account that has used its free credits", async () => {
    const insert = vi.fn();
    const supabase = {
      from: vi.fn((table: string) =>
        table === "account_plans"
          ? {
              select: () => ({
                eq: () => ({ maybeSingle: async () => ({ data: { plan: "trial" }, error: null }) }),
              }),
            }
          : table === "subscriptions"
            ? {
                select: () => ({
                  eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }),
                }),
              }
            : {
                select: () => ({
                  eq: () => ({
                    gt: async () => ({ count: 0, error: null }),
                    order: () => ({
                      order: () => ({
                        range: async () => ({
                          data: table === "credit_grants" ? [] : [{ kind: "image", units: 37 }],
                          error: null,
                        }),
                      }),
                    }),
                  }),
                }),
                insert,
              },
      ),
    } as unknown as SupabaseClient<Database>;
    await expect(recordAIUsage({ supabase, userId: "new" }, "image", 1)).rejects.toThrow(
      "free trial",
    );
    expect(insert).not.toHaveBeenCalled();
  });
});

describe("missing subscriptions schema", () => {
  it("does not block a grandfathered full account when subscriptions table is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const missing = {
      code: "PGRST205",
      message: "Could not find the table 'public.subscriptions' in the schema cache",
    };
    const insert = vi.fn(() => ({
      select: () => ({ single: async () => ({ data: { id: "res-1" }, error: null }) }),
    }));
    const supabase = {
      from: vi.fn((table: string) =>
        table === "account_plans"
          ? {
              select: () => ({
                eq: () => ({ maybeSingle: async () => ({ data: { plan: "full" }, error: null }) }),
              }),
            }
          : table === "subscriptions"
            ? {
                select: () => {
                  const builder: any = {
                    eq: () => builder,
                    order: () => builder,
                    limit: async () => ({ data: null, error: missing }),
                  };
                  return builder;
                },
              }
            : {
                select: () => ({ eq: () => ({ gt: async () => ({ count: 0, error: null }) }) }),
                insert,
              },
      ),
    } as unknown as SupabaseClient<Database>;
    await recordAIUsage({ supabase, userId: "owner" }, "image", 1);
    expect(insert).toHaveBeenCalledTimes(1);
  });
});

describe("provider-failure refunds", () => {
  function adminChain(error: unknown = null) {
    const calls: [string, unknown][] = [];
    const chain: Record<string, unknown> = {};
    for (const m of ["eq", "gt"]) {
      chain[m] = vi.fn((col: string, val: unknown) => {
        calls.push([`${m}:${col}`, val]);
        return m === "gt" ? Promise.resolve({ error }) : chain;
      });
    }
    adminUpdate.mockImplementation((patch: unknown) => {
      calls.push(["update", patch]);
      return chain;
    });
    return calls;
  }

  it("recordAIUsage returns the reservation id", async () => {
    const s = setup();
    await expect(recordAIUsage(s.context, "tts", 5)).resolves.toBe("res-1");
  });

  it("refund zeroes units on exactly that row and owner", async () => {
    const calls = adminChain();
    const s = setup();
    await expect(refundAIUsage(s.context, "res-9")).resolves.toBe(true);
    expect(calls).toEqual([
      ["update", { units: 0 }],
      ["eq:id", "res-9"],
      ["eq:user_id", "owner"],
      ["gt:units", 0],
    ]);
  });

  it("refund without an id is a no-op; admin errors never throw", async () => {
    adminUpdate.mockClear();
    const s = setup();
    await expect(refundAIUsage(s.context, null)).resolves.toBe(false);
    expect(adminUpdate).not.toHaveBeenCalled();
    adminChain(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(refundAIUsage(s.context, "res-9")).resolves.toBe(false);
  });

  it("wrapper refunds provider failures but not user errors", async () => {
    const s = setup();
    let calls = adminChain();
    await expect(
      refundOnProviderFailure(s.context, "res-1", async () => {
        throw gatewayFailureError(402);
      }),
    ).rejects.toThrow("AI provider is out of credits");
    expect(calls).toContainEqual(["update", { units: 0 }]);

    calls = adminChain();
    await expect(
      refundOnProviderFailure(s.context, "res-1", async () => {
        throw new Error("Write something first.");
      }),
    ).rejects.toThrow("Write something first.");
    expect(calls).toEqual([]);

    await expect(refundOnProviderFailure(s.context, "res-1", async () => "ok")).resolves.toBe("ok");
  });
});
