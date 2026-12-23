import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database, Json } from "@/integrations/supabase/types";
import {
  API_AUTH_RATE_LIMIT,
  API_KEYS_MARKER,
  API_KEY_PREFIX,
  API_RATE_LIMIT,
  apiErrorBody,
  apiKeyHint,
  apiTtsCredits,
  findApiKey,
  isApiKeyFormat,
  MAX_API_KEYS,
  parseApiKeyStore,
  summarizeApiKey,
  type ApiKeyRecord,
  type ApiKeyStore,
  type ApiTtsInput,
} from "./api-keys";
import {
  creditsFor,
  creditsLeft,
  MONTHLY_ALLOWANCE,
  monthStart,
  speechUnits,
  TRIAL_CREDITS,
} from "./costs";
import { rateLimitAttempt } from "./share";
import { recordAIUsage, UsageLimitError } from "./usage";

/**
 * Server side of the Developer API. Owner key management runs on the
 * authenticated RLS client. API requests authenticate by hashing the
 * presented key and constant-time comparing against every stored hash
 * (admin scan of marker rows, like share links); only then does a scoped
 * admin context act for that user, spending through recordAIUsage — the
 * same ledger as the studios. Fail closed on every error.
 */

type Ctx = { supabase: SupabaseClient<Database>; userId: string };

export class ApiHttpError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    super(`API error ${status}`);
    this.status = status;
    this.body = body;
  }
}

function hashKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

async function loadOwnStore(ctx: Ctx): Promise<{ rowId: string | null; store: ApiKeyStore }> {
  const { data, error } = await ctx.supabase
    .from("video_drafts")
    .select("id, scenes")
    .eq("user_id", ctx.userId)
    .eq("look", API_KEYS_MARKER)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Couldn't load your API keys. Try again.");
  const raw = data?.scenes;
  return { rowId: data?.id ?? null, store: parseApiKeyStore(Array.isArray(raw) ? raw[0] : raw) };
}

async function saveOwnStore(ctx: Ctx, rowId: string | null, store: ApiKeyStore) {
  const scenes = [store] as unknown as NonNullable<Json>;
  if (rowId) {
    const { error } = await ctx.supabase
      .from("video_drafts")
      .update({ scenes, updated_at: new Date().toISOString() })
      .eq("id", rowId)
      .eq("user_id", ctx.userId);
    if (error) throw new Error("Couldn't save that API key. Try again.");
    return;
  }
  const { error } = await ctx.supabase.from("video_drafts").insert({
    user_id: ctx.userId,
    title: "API keys",
    script: "",
    voice: "",
    look: API_KEYS_MARKER,
    scenes,
    settings: {} as NonNullable<Json>,
  });
  if (error) throw new Error("Couldn't save that API key. Try again.");
}

export async function createApiKey(ctx: Ctx, name: string) {
  const { rowId, store } = await loadOwnStore(ctx);
  const active = store.keys.filter((k) => !k.revokedAt);
  if (active.length >= MAX_API_KEYS)
    throw new Error(`You already have ${MAX_API_KEYS} active API keys. Revoke one first.`);
  const key = API_KEY_PREFIX + randomBytes(32).toString("hex"); // 256-bit, shown once
  const record: ApiKeyRecord = {
    id: randomUUID(),
    name: name.trim().slice(0, 80) || "API key",
    keyHash: hashKey(key),
    hint: apiKeyHint(key),
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    revokedAt: null,
  };
  // Keep revoked history bounded.
  const keys = [record, ...store.keys].slice(0, MAX_API_KEYS * 4);
  await saveOwnStore(ctx, rowId, { v: 1, keys });
  return { key, summary: summarizeApiKey(record) };
}

export async function listApiKeys(ctx: Ctx) {
  const { store } = await loadOwnStore(ctx);
  return store.keys.map(summarizeApiKey);
}

export async function revokeApiKey(ctx: Ctx, keyId: string) {
  const { rowId, store } = await loadOwnStore(ctx);
  let changed = false;
  const keys = store.keys.map((k) => {
    if (k.id !== keyId || k.revokedAt) return k;
    changed = true;
    return { ...k, revokedAt: new Date().toISOString() };
  });
  if (!changed) throw new Error("That API key is already revoked or gone.");
  await saveOwnStore(ctx, rowId, { v: 1, keys });
  return { ok: true };
}

// --- API request side --------------------------------------------------------

const attemptsByKey = new Map<string, number[]>();

function checkRateLimit(key: string, limit: number): boolean {
  const now = Date.now();
  const { allowed, attempts } = rateLimitAttempt(attemptsByKey.get(key) ?? [], now, limit);
  attemptsByKey.set(key, attempts);
  if (attemptsByKey.size > 5000) {
    for (const [k, v] of attemptsByKey) {
      if (v.every((t) => now - t >= 60_000)) attemptsByKey.delete(k);
    }
  }
  return allowed;
}

export function apiClientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

export type ApiAuth = { userId: string; keyId: string };

/**
 * Authenticates a Bearer API key. Returns null for EVERY failure
 * (missing, malformed, unknown, revoked, rate-limited, lookup error) so
 * the route can answer one uniform 401. Throws ApiHttpError(429) only
 * for an authenticated key over its request rate.
 */
export async function authenticateApiKey(request: Request): Promise<ApiAuth | null> {
  const ip = apiClientIp(request);
  if (!checkRateLimit(`auth:${ip}`, API_AUTH_RATE_LIMIT)) return null;
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  const presented = match?.[1] ?? "";
  if (!isApiKeyFormat(presented)) return null;
  const presentedHash = hashKey(presented);

  const { data: rows, error } = await supabaseAdmin
    .from("video_drafts")
    .select("id, user_id, scenes")
    .eq("look", API_KEYS_MARKER)
    .limit(1000);
  if (error || !rows) return null;

  let found: { rowId: string; ownerId: string; store: ApiKeyStore; record: ApiKeyRecord } | null =
    null;
  for (const row of rows) {
    const raw = row.scenes;
    const store = parseApiKeyStore(Array.isArray(raw) ? raw[0] : raw);
    const record = findApiKey(store.keys, presentedHash);
    if (record) found = { rowId: row.id, ownerId: row.user_id, store, record };
  }
  if (!found || found.record.revokedAt) return null;

  if (!checkRateLimit(`key:${found.record.id}:${ip}`, API_RATE_LIMIT))
    throw new ApiHttpError(
      429,
      apiErrorBody(
        "rate_limited",
        `Too many API requests. Limit is ${API_RATE_LIMIT} per minute per key.`,
      ),
    );

  // Stamp last-used (best-effort; never blocks the request).
  const keys = found.store.keys.map((k) =>
    k.id === found!.record.id ? { ...k, lastUsedAt: new Date().toISOString() } : k,
  );
  void supabaseAdmin
    .from("video_drafts")
    .update({
      scenes: [{ v: 1, keys }] as unknown as NonNullable<Json>,
      updated_at: new Date().toISOString(),
    })
    .eq("id", found.rowId)
    .then(() => undefined);

  return { userId: found.ownerId, keyId: found.record.id };
}

function adminCtx(userId: string): Ctx {
  return { supabase: supabaseAdmin as SupabaseClient<Database>, userId };
}

/** Plan + credits for GET /api/v1/usage, mirroring the Usage page rules. */
export async function apiUsageSummary(userId: string) {
  const ctx = adminCtx(userId);
  const [account, subscriptions] = await Promise.all([
    ctx.supabase.from("account_plans").select("plan").eq("user_id", userId).maybeSingle(),
    import("./plans").then((m) => m.loadSubscriptions(ctx.supabase, userId)),
  ]);
  if (account.error)
    throw new ApiHttpError(
      503,
      apiErrorBody("unavailable", "Couldn't check your plan. Try again."),
    );
  if (subscriptions.error && !subscriptions.schemaMissing)
    throw new ApiHttpError(
      503,
      apiErrorBody("unavailable", "Couldn't check your subscription. Try again."),
    );
  const { currentSubscription, paidPlanForProduct, PLAN_CATALOG } = await import("./plans");
  const subscription = currentSubscription(subscriptions.rows);
  const paidPlan = subscription ? paidPlanForProduct(subscription.product_id) : null;
  const full = Boolean(paidPlan) || account.data?.plan === "full";

  let query = ctx.supabase.from("usage_events").select("kind, units").eq("user_id", userId);
  if (full) query = query.gte("created_at", monthStart().toISOString());
  const { data, error } = await query.limit(10000);
  if (error || !data)
    throw new ApiHttpError(
      503,
      apiErrorBody("unavailable", "Couldn't check your usage. Try again."),
    );
  const used = data.reduce((sum, r) => sum + creditsFor(r.kind, r.units), 0);
  const allowance = full
    ? paidPlan
      ? PLAN_CATALOG[paidPlan].monthlyCredits
      : MONTHLY_ALLOWANCE
    : TRIAL_CREDITS;
  const { GRANT_COLUMNS, nextPackExpiry, packBalance } = await import("./credit-grants");
  const grantRows = await ctx.supabase
    .from("credit_grants")
    .select(GRANT_COLUMNS)
    .eq("user_id", userId)
    .limit(200);
  const grants = (grantRows.error ? [] : (grantRows.data ?? [])) as never[];
  const packCredits = packBalance(grants);
  return {
    plan: paidPlan ?? (full ? "full" : "trial"),
    credits_used: used,
    credits_left: creditsLeft(used, allowance) + packCredits,
    allowance,
    pack_credits: packCredits,
    pack_next_expiry: nextPackExpiry(grants),
    period: full ? "calendar_month" : "trial_total",
  };
}

/** POST /api/v1/tts: stock speech through the shared ledger. */
export async function apiSynthesize(userId: string, input: ApiTtsInput) {
  const ctx = adminCtx(userId);
  const { synthesizeStockSpeech } = await import("./tts.server");
  let charged = 0;
  try {
    const { audio, mime } = await synthesizeStockSpeech(ctx, {
      text: input.text,
      voiceName: input.voiceName,
      style: input.style,
      useDictionary: true,
      reserve: async (spoken) => {
        charged = apiTtsCredits(spoken, input.style);
        return recordAIUsage(ctx, "tts", speechUnits(spoken, input.style));
      },
    });
    return { audio, mime, creditsCharged: charged };
  } catch (e) {
    if (e instanceof UsageLimitError) {
      const rate = /AI calls in 10 minutes/.test(e.message);
      throw new ApiHttpError(
        rate ? 429 : 402,
        apiErrorBody(rate ? "rate_limited" : "insufficient_credits", e.message),
      );
    }
    if (e instanceof ApiHttpError) throw e;
    throw new ApiHttpError(
      502,
      apiErrorBody(
        "generation_failed",
        e instanceof Error ? e.message : "Speech generation failed.",
      ),
    );
  }
}
