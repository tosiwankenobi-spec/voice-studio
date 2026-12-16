import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  pushPayload,
  validatePushEvent,
  validatePushSubscription,
  type PushEventKind,
} from "./push";

type PushRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  last_notified_at: string | null;
};

const TABLE = "push_subscriptions";
/** Completion pings are capped per device so a busy session can't spam. */
const MIN_NOTIFY_INTERVAL_MS = 60_000;

async function mySubscriptions(context: { supabase: any; userId: string }): Promise<PushRow[]> {
  const { data, error } = await context.supabase
    .from(TABLE)
    .select("id,endpoint,p256dh,auth,last_notified_at")
    .eq("user_id", context.userId);
  if (error) throw new Error("Couldn't check notifications. Please try again.");
  return (data ?? []) as PushRow[];
}

async function sendToMine(
  context: { supabase: any; userId: string },
  kind: PushEventKind,
  url: string,
): Promise<{ sent: number; skipped: number }> {
  const { pushConfigured, sendWebPush } = await import("./push.server");
  if (!pushConfigured()) return { sent: 0, skipped: 0 };
  const rows = await mySubscriptions(context);
  const now = Date.now();
  let sent = 0;
  let skipped = 0;
  for (const row of rows) {
    const last = row.last_notified_at ? Date.parse(row.last_notified_at) : 0;
    if (kind !== "test" && now - last < MIN_NOTIFY_INTERVAL_MS) {
      skipped++;
      continue;
    }
    try {
      const result = await sendWebPush(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        pushPayload(kind, url),
      );
      if (result.expired) {
        await context.supabase.from(TABLE).delete().eq("id", row.id).eq("user_id", context.userId);
        skipped++;
      } else if (result.status >= 200 && result.status < 300) {
        sent++;
        await context.supabase
          .from(TABLE)
          .update({ last_notified_at: new Date(now).toISOString() })
          .eq("id", row.id)
          .eq("user_id", context.userId);
      } else {
        skipped++;
      }
    } catch {
      skipped++;
    }
  }
  return { sent, skipped };
}

export const getPushStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { pushConfigured, vapidPublicKey } = await import("./push.server");
    const rows = pushConfigured() ? await mySubscriptions(context).catch(() => []) : [];
    return {
      configured: pushConfigured(),
      publicKey: vapidPublicKey(),
      subscriptions: rows.length,
    };
  });

export const subscribePush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => validatePushSubscription(d))
  .handler(async ({ data, context }) => {
    const { pushConfigured } = await import("./push.server");
    if (!pushConfigured()) throw new Error("Notifications aren't available yet.");
    const userAgent = getRequest()?.headers.get("user-agent")?.slice(0, 300) ?? null;
    // Insert first; on endpoint conflict only update a row this user owns
    // (RLS blocks touching another account's subscription).
    const db = context.supabase as any;
    const insert = await db.from(TABLE).insert({
      user_id: context.userId,
      endpoint: data.endpoint,
      p256dh: data.keys.p256dh,
      auth: data.keys.auth,
      user_agent: userAgent,
    });
    if (insert.error) {
      const update = await db
        .from(TABLE)
        .update({ p256dh: data.keys.p256dh, auth: data.keys.auth, user_agent: userAgent })
        .eq("endpoint", data.endpoint)
        .eq("user_id", context.userId)
        .select("id");
      if (update.error || !update.data?.length)
        throw new Error("Couldn't enable notifications. Please try again.");
    }
    return { ok: true };
  });

export const unsubscribePush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { endpoint: string }) => {
    const endpoint = String(d?.endpoint ?? "");
    if (!endpoint || endpoint.length > 2048) throw new Error("Invalid push endpoint.");
    return { endpoint };
  })
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as any)
      .from(TABLE)
      .delete()
      .eq("endpoint", data.endpoint)
      .eq("user_id", context.userId);
    if (error) throw new Error("Couldn't disable notifications. Please try again.");
    return { ok: true };
  });

export const sendTestPush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => sendToMine(context, "test", "/"));

/**
 * Called by the client after a generation/export actually finishes
 * (those run client-side). Auth + own-subscriptions-only + per-device
 * rate limit; payload text is fixed server-side, never client-supplied.
 */
export const notifyCompletion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => validatePushEvent(d))
  .handler(async ({ data, context }) => {
    if (data.kind === "test") throw new Error("Invalid notification event.");
    return sendToMine(context, data.kind, data.url);
  });
