import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { shareExpirySchema } from "./share";

const createShareSchema = z.object({
  clipId: z.string().uuid(),
  expiry: shareExpirySchema,
  allowDownload: z.boolean(),
  note: z.string().trim().max(280).default(""),
});

/** Owner: create a share link. The token is returned once and never stored. */
export const createShare = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => createShareSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { createShareLink } = await import("./share.server");
    return createShareLink(context, data);
  });

/** Owner: list my share links (summaries only — no tokens, no hashes). */
export const listShares = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listShareLinks } = await import("./share.server");
    return listShareLinks(context);
  });

/** Owner: revoke a share link instantly. */
export const revokeShare = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ linkId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { revokeShareLink } = await import("./share.server");
    return revokeShareLink(context, data.linkId);
  });

/**
 * Public: anyone holding the secret token can listen to that one clip.
 * Every failure returns the identical dead-end message.
 */
export const getSharedClip = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ token: z.string().max(200) }).parse(d))
  .handler(async ({ data }) => {
    const { loadSharedClip } = await import("./share.server");
    const headers = getRequest()?.headers;
    const rateKey =
      headers?.get("cf-connecting-ip") ??
      headers?.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      "unknown";
    return loadSharedClip(data.token, rateKey);
  });
