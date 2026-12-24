import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

import { createApiKey, revokeApiKey } from "./api-keys.server";

const KEY_ID = "123e4567-e89b-12d3-a456-426614174000";
const store = {
  v: 1,
  keys: [
    {
      id: KEY_ID,
      name: "CI",
      keyHash: "a".repeat(64),
      hint: "vocalis_sk_ab12…wxyz",
      createdAt: "2026-12-01T00:00:00.000Z",
      lastUsedAt: null,
      revokedAt: null,
    },
  ],
};

function context(rpcResult: unknown) {
  const rpc = vi.fn(async () => ({ data: rpcResult, error: null }));
  const update = vi.fn(() => {
    throw new Error("whole-list update must not be used");
  });
  const supabase = {
    rpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: async () => ({
                  data: { id: "row-1", scenes: [store] },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
      update,
      insert: update,
    }),
  } as unknown as SupabaseClient<Database>;
  return { ctx: { supabase, userId: "user-1" }, rpc, update };
}

describe("atomic API-key mutations", () => {
  it("revoke patches only that key via RPC, never rewriting the whole list", async () => {
    const { ctx, rpc, update } = context(true);
    await expect(revokeApiKey(ctx, KEY_ID)).resolves.toEqual({ ok: true });
    expect(update).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "patch_api_key",
      expect.objectContaining({
        p_row_id: "row-1",
        p_user_id: "user-1",
        p_key_id: KEY_ID,
        p_patch: { revokedAt: expect.any(String) },
      }),
    );
  });

  it("a revoke that loses the race reports already-revoked", async () => {
    const { ctx } = context(false);
    await expect(revokeApiKey(ctx, KEY_ID)).rejects.toThrow("already revoked");
  });

  it("create prepends via RPC with the active cap enforced server-side", async () => {
    const { ctx, rpc, update } = context("ok");
    const created = await createApiKey(ctx, "New key");
    expect(created.key).toMatch(/^vocalis_sk_[0-9a-f]{64}$/);
    expect(update).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "prepend_api_key",
      expect.objectContaining({ p_user_id: "user-1", p_max_active: 5, p_max_stored: 20 }),
    );
  });

  it("create surfaces the atomic cap rejection", async () => {
    const { ctx } = context("limit");
    await expect(createApiKey(ctx, "New key")).rejects.toThrow("active API keys");
  });
});
