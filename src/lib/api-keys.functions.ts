import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Owner: create a named API key. The key is returned once and never stored. */
export const createKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ name: z.string().trim().min(1).max(80) }).parse(d))
  .handler(async ({ data, context }) => {
    const { createApiKey } = await import("./api-keys.server");
    return createApiKey(context, data.name);
  });

/** Owner: list my API keys (summaries only — no keys, no hashes). */
export const listKeys = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listApiKeys } = await import("./api-keys.server");
    return listApiKeys(context);
  });

/** Owner: revoke an API key instantly. */
export const revokeKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ keyId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { revokeApiKey } = await import("./api-keys.server");
    return revokeApiKey(context, data.keyId);
  });
