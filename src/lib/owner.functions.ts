import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Owner cost estimate for /usage. The email comes from the verified JWT
 * claims server-side; non-owners get null and never see the provider rate.
 */
export const getOwnerCostEstimate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ chars: z.number().int().min(0).max(100_000_000) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { ownerCostEstimate } = await import("./owner.server");
    const claims = (context as { claims?: { email?: unknown } }).claims;
    return ownerCostEstimate(claims?.email, data.chars);
  });
