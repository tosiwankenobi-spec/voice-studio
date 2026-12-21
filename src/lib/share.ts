import { z } from "zod";

/**
 * Share links: send one voice clip to anyone, no account needed.
 *
 * Security design (see AGENTS.md "Share links"):
 * - The token in the URL is 32 random bytes (256-bit) as 64 hex chars,
 *   generated server-side. Only its SHA-256 hash is ever stored.
 * - Links live in the owner's private video_drafts marker row
 *   (look = SHARE_MARKER, scenes = one-element array) — no migration,
 *   RLS own-row for the owner; the public page reaches them only through
 *   a server function that validates the token before any privileged read.
 * - Expired, revoked and never-existed tokens all produce the exact same
 *   dead-end message (SHARE_DEAD_END) so links can't be probed.
 */

export const SHARE_MARKER = "__share__";

/** 64 lowercase hex chars = 256 bits of entropy. */
export const shareTokenSchema = z.string().regex(/^[0-9a-f]{64}$/);

/** The one and only public failure message — identical for every bad token. */
export const SHARE_DEAD_END = "This share link isn't available.";

export const SHARE_EXPIRY_OPTIONS = [
  { id: "1d", label: "1 day", days: 1 },
  { id: "7d", label: "7 days", days: 7 },
  { id: "30d", label: "30 days", days: 30 },
  { id: "never", label: "Never expires", days: null },
] as const;
export type ShareExpiryId = (typeof SHARE_EXPIRY_OPTIONS)[number]["id"];

export const shareExpirySchema = z.enum(["1d", "7d", "30d", "never"]);

/** Expiry instant for a link created at `nowMs`; null = never expires. */
export function shareExpiryAt(expiry: ShareExpiryId, nowMs: number): string | null {
  const option = SHARE_EXPIRY_OPTIONS.find((o) => o.id === expiry);
  if (!option || option.days === null) return null;
  return new Date(nowMs + option.days * 24 * 60 * 60 * 1000).toISOString();
}

export type ShareLink = {
  /** Random id for list/revoke; not a secret. */
  id: string;
  /** SHA-256 hex of the URL token. The token itself is never stored. */
  tokenHash: string;
  clipId: string;
  /** Snapshot of the clip's voice label at share time (shown publicly). */
  clipLabel: string;
  /** Optional owner note shown on the public page. */
  note: string;
  allowDownload: boolean;
  createdAt: string;
  /** ISO instant, or null for never. */
  expiresAt: string | null;
  revokedAt: string | null;
  views: number;
};

export type ShareStore = { v: 1; links: ShareLink[] };

export const MAX_SHARE_LINKS = 100;

const HEX64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanString(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function cleanIsoOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Poison-proof parse of the marker payload. Anything malformed is dropped;
 * a link that doesn't parse cleanly simply doesn't exist (dead end).
 */
export function parseShareStore(raw: unknown): ShareStore {
  const empty: ShareStore = { v: 1, links: [] };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const linksRaw = (raw as { links?: unknown }).links;
  if (!Array.isArray(linksRaw)) return empty;
  const links: ShareLink[] = [];
  for (const item of linksRaw.slice(0, MAX_SHARE_LINKS)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Partial<Record<keyof ShareLink, unknown>>;
    if (typeof r.id !== "string" || !UUID.test(r.id)) continue;
    if (typeof r.tokenHash !== "string" || !HEX64.test(r.tokenHash)) continue;
    if (typeof r.clipId !== "string" || !UUID.test(r.clipId)) continue;
    const createdAt = cleanIsoOrNull(r.createdAt);
    if (!createdAt) continue;
    links.push({
      id: r.id,
      tokenHash: r.tokenHash,
      clipId: r.clipId,
      clipLabel: cleanString(r.clipLabel, 200),
      note: cleanString(r.note, 280),
      allowDownload: r.allowDownload === true,
      createdAt,
      expiresAt: cleanIsoOrNull(r.expiresAt),
      revokedAt: cleanIsoOrNull(r.revokedAt),
      views:
        typeof r.views === "number" && Number.isFinite(r.views)
          ? Math.max(0, Math.floor(r.views))
          : 0,
    });
  }
  return { v: 1, links };
}

/** A link is usable only if not revoked and not past its expiry. */
export function shareLinkActive(link: ShareLink, nowMs: number): boolean {
  if (link.revokedAt) return false;
  if (link.expiresAt && Date.parse(link.expiresAt) <= nowMs) return false;
  return true;
}

/**
 * Constant-time comparison of two equal-length hex strings, so token-hash
 * checks don't leak how much of a guess was right. Length mismatch is
 * public information (hashes are fixed-length), so it may return early.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Finds the link for a token hash, comparing against EVERY stored hash
 * (no early exit) so timing doesn't reveal position or existence.
 */
export function findShareLink(links: ShareLink[], tokenHash: string): ShareLink | null {
  let found: ShareLink | null = null;
  for (const link of links) {
    if (timingSafeEqualHex(link.tokenHash, tokenHash)) found = link;
  }
  return found;
}

export function sharePath(token: string): string {
  return `/share/${token}`;
}

/** Owner-facing summary (never includes the token or its hash). */
export type ShareLinkSummary = {
  id: string;
  clipId: string;
  clipLabel: string;
  note: string;
  allowDownload: boolean;
  createdAt: string;
  expiresAt: string | null;
  revoked: boolean;
  active: boolean;
  views: number;
};

export function summarizeShareLink(link: ShareLink, nowMs: number): ShareLinkSummary {
  return {
    id: link.id,
    clipId: link.clipId,
    clipLabel: link.clipLabel,
    note: link.note,
    allowDownload: link.allowDownload,
    createdAt: link.createdAt,
    expiresAt: link.expiresAt,
    revoked: link.revokedAt !== null,
    active: shareLinkActive(link, nowMs),
    views: link.views,
  };
}

/**
 * Pure sliding-window rate limit for public share lookups: at most
 * `limit` attempts per key inside `windowMs`. Returns the pruned
 * timestamps and whether this attempt is allowed.
 */
export function rateLimitAttempt(
  attempts: number[],
  nowMs: number,
  limit = 30,
  windowMs = 60_000,
): { allowed: boolean; attempts: number[] } {
  const fresh = attempts.filter((t) => nowMs - t < windowMs);
  if (fresh.length >= limit) return { allowed: false, attempts: fresh };
  return { allowed: true, attempts: [...fresh, nowMs] };
}

/** Download filename from the clip label, safe characters only. */
export function shareDownloadName(label: string, ext: string): string {
  const base =
    label
      .replace(/[^\w\- ]+/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 60) || "vocalis-clip";
  const cleanExt = ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "mp3";
  return `${base}.${cleanExt}`;
}
