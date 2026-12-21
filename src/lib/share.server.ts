import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database, Json } from "@/integrations/supabase/types";
import {
  findShareLink,
  MAX_SHARE_LINKS,
  parseShareStore,
  rateLimitAttempt,
  SHARE_DEAD_END,
  SHARE_MARKER,
  shareExpiryAt,
  shareLinkActive,
  shareTokenSchema,
  summarizeShareLink,
  type ShareExpiryId,
  type ShareLink,
  type ShareStore,
} from "./share";

/**
 * Server side of share links. Owner operations run on the authenticated
 * RLS client (own rows only). The single public operation validates the
 * token hash first, then does a scoped admin read of exactly that clip
 * and mints a short-lived signed URL — storage paths, owner ids and
 * emails never leave the server.
 */

type Ctx = { supabase: SupabaseClient<Database>; userId: string };

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

async function loadOwnStore(ctx: Ctx): Promise<{ rowId: string | null; store: ShareStore }> {
  const { data, error } = await ctx.supabase
    .from("video_drafts")
    .select("id, scenes")
    .eq("user_id", ctx.userId)
    .eq("look", SHARE_MARKER)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Couldn't load your share links. Try again.");
  const raw = data?.scenes;
  return {
    rowId: data?.id ?? null,
    store: parseShareStore(Array.isArray(raw) ? raw[0] : raw),
  };
}

async function saveOwnStore(ctx: Ctx, rowId: string | null, store: ShareStore) {
  const scenes = [store] as unknown as NonNullable<Json>;
  if (rowId) {
    const { error } = await ctx.supabase
      .from("video_drafts")
      .update({ scenes, updated_at: new Date().toISOString() })
      .eq("id", rowId)
      .eq("user_id", ctx.userId);
    if (error) throw new Error("Couldn't save that share link. Try again.");
    return;
  }
  const { error } = await ctx.supabase.from("video_drafts").insert({
    user_id: ctx.userId,
    title: "Share links",
    script: "",
    voice: "",
    look: SHARE_MARKER,
    scenes,
    settings: {} as NonNullable<Json>,
  });
  if (error) throw new Error("Couldn't save that share link. Try again.");
}

export async function createShareLink(
  ctx: Ctx,
  input: { clipId: string; expiry: ShareExpiryId; allowDownload: boolean; note: string },
) {
  // Ownership proof: the clip must be readable through the owner's RLS.
  const { data: clip, error: clipError } = await ctx.supabase
    .from("clips")
    .select("id, voice")
    .eq("id", input.clipId)
    .eq("user_id", ctx.userId)
    .maybeSingle();
  if (clipError || !clip) throw new Error("That clip isn't in your library.");

  const { rowId, store } = await loadOwnStore(ctx);
  const now = Date.now();
  const live = store.links.filter((l) => shareLinkActive(l, now));
  if (live.length >= MAX_SHARE_LINKS)
    throw new Error(`You already have ${MAX_SHARE_LINKS} active share links. Revoke one first.`);

  const token = randomBytes(32).toString("hex"); // 256-bit secret, shown once
  const link: ShareLink = {
    id: randomUUID(),
    tokenHash: hashToken(token),
    clipId: clip.id,
    clipLabel: (clip.voice || "Voice clip").slice(0, 200),
    note: input.note.trim().slice(0, 280),
    allowDownload: input.allowDownload,
    createdAt: new Date(now).toISOString(),
    expiresAt: shareExpiryAt(input.expiry, now),
    revokedAt: null,
    views: 0,
  };
  // Keep revoked/expired history bounded: newest MAX_SHARE_LINKS entries.
  const links = [link, ...store.links].slice(0, MAX_SHARE_LINKS);
  await saveOwnStore(ctx, rowId, { v: 1, links });
  return { token, link: summarizeShareLink(link, now) };
}

export async function listShareLinks(ctx: Ctx) {
  const { store } = await loadOwnStore(ctx);
  const now = Date.now();
  return store.links.map((l) => summarizeShareLink(l, now));
}

export async function revokeShareLink(ctx: Ctx, linkId: string) {
  const { rowId, store } = await loadOwnStore(ctx);
  const now = Date.now();
  let changed = false;
  const links = store.links.map((l) => {
    if (l.id !== linkId || l.revokedAt) return l;
    changed = true;
    return { ...l, revokedAt: new Date(now).toISOString() };
  });
  if (!changed) throw new Error("That share link is already revoked or gone.");
  await saveOwnStore(ctx, rowId, { v: 1, links });
  return { ok: true };
}

// --- Public side -----------------------------------------------------------

// Best-effort per-instance throttle on public token attempts. The token
// space (2^256) makes guessing hopeless; this just blunts abuse/scraping.
const attemptsByKey = new Map<string, number[]>();

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const { allowed, attempts } = rateLimitAttempt(attemptsByKey.get(key) ?? [], now);
  attemptsByKey.set(key, attempts);
  if (attemptsByKey.size > 5000) {
    for (const [k, v] of attemptsByKey) {
      if (v.every((t) => now - t >= 60_000)) attemptsByKey.delete(k);
    }
  }
  return allowed;
}

/**
 * Resolves a public share token. Every failure — malformed, unknown,
 * expired, revoked, clip deleted, rate-limited — throws the identical
 * dead-end message. On success returns only what the page may show:
 * label, note, clip text, download permission and a ≤1h signed URL.
 */
export async function loadSharedClip(token: string, rateKey: string) {
  if (!checkRateLimit(rateKey)) throw new Error(SHARE_DEAD_END);
  if (!shareTokenSchema.safeParse(token).success) throw new Error(SHARE_DEAD_END);
  const tokenHash = hashToken(token);

  // Marker rows are per-owner; scan them server-side (admin) and compare
  // hashes in constant time. Rows never reach the client.
  const { data: rows, error } = await supabaseAdmin
    .from("video_drafts")
    .select("id, user_id, scenes")
    .eq("look", SHARE_MARKER)
    .limit(1000);
  if (error || !rows) throw new Error(SHARE_DEAD_END);

  let match: { rowId: string; ownerId: string; store: ShareStore; link: ShareLink } | null = null;
  for (const row of rows) {
    const raw = row.scenes;
    const store = parseShareStore(Array.isArray(raw) ? raw[0] : raw);
    const link = findShareLink(store.links, tokenHash);
    if (link) match = { rowId: row.id, ownerId: row.user_id, store, link };
  }
  const now = Date.now();
  if (!match || !shareLinkActive(match.link, now)) throw new Error(SHARE_DEAD_END);

  const { data: clip, error: clipError } = await supabaseAdmin
    .from("clips")
    .select("storage_path, text, voice")
    .eq("id", match.link.clipId)
    .eq("user_id", match.ownerId)
    .maybeSingle();
  if (clipError || !clip) throw new Error(SHARE_DEAD_END);

  const signed = await supabaseAdmin.storage.from("clips").createSignedUrl(clip.storage_path, 3600);
  if (signed.error || !signed.data?.signedUrl) throw new Error(SHARE_DEAD_END);

  // Count the view (best-effort; a failed count never blocks listening).
  const links = match.store.links.map((l) =>
    l.id === match!.link.id ? { ...l, views: l.views + 1 } : l,
  );
  void supabaseAdmin
    .from("video_drafts")
    .update({
      scenes: [{ v: 1, links }] as unknown as NonNullable<Json>,
      updated_at: new Date(now).toISOString(),
    })
    .eq("id", match.rowId)
    .then(() => undefined);

  const ext = clip.storage_path.split(".").pop()?.toLowerCase() ?? "mp3";
  return {
    label: match.link.clipLabel || clip.voice || "Voice clip",
    note: match.link.note,
    text: clip.text.slice(0, 2000),
    allowDownload: match.link.allowDownload,
    audioUrl: signed.data.signedUrl,
    ext: ["mp3", "wav", "webm", "m4a", "ogg"].includes(ext) ? ext : "mp3",
  };
}
