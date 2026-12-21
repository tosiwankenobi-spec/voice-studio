import { describe, expect, it } from "vitest";
import {
  findShareLink,
  parseShareStore,
  rateLimitAttempt,
  SHARE_DEAD_END,
  shareDownloadName,
  shareExpiryAt,
  shareLinkActive,
  sharePath,
  shareTokenSchema,
  summarizeShareLink,
  timingSafeEqualHex,
  type ShareLink,
} from "./share";

const NOW = Date.parse("2026-12-21T12:00:00.000Z");
const HASH = "a".repeat(64);

function link(over: Partial<ShareLink> = {}): ShareLink {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    tokenHash: HASH,
    clipId: "22222222-2222-4222-8222-222222222222",
    clipLabel: "Dubbed · French · Kore (AI-generated)",
    note: "",
    allowDownload: false,
    createdAt: new Date(NOW).toISOString(),
    expiresAt: null,
    revokedAt: null,
    views: 0,
    ...over,
  };
}

describe("share tokens", () => {
  it("accepts only 64-char lowercase hex (256-bit)", () => {
    expect(shareTokenSchema.safeParse("0123456789abcdef".repeat(4)).success).toBe(true);
    expect(shareTokenSchema.safeParse("abc").success).toBe(false);
    expect(shareTokenSchema.safeParse("A".repeat(64)).success).toBe(false);
    expect(shareTokenSchema.safeParse("g".repeat(64)).success).toBe(false);
    expect(shareTokenSchema.safeParse("a".repeat(63)).success).toBe(false);
    expect(shareTokenSchema.safeParse("a".repeat(65)).success).toBe(false);
  });

  it("builds the public path", () => {
    expect(sharePath(HASH)).toBe(`/share/${HASH}`);
  });

  it("compares hashes in constant time semantics", () => {
    expect(timingSafeEqualHex(HASH, HASH)).toBe(true);
    expect(timingSafeEqualHex(HASH, "b".repeat(64))).toBe(false);
    expect(timingSafeEqualHex(HASH, `${"a".repeat(63)}b`)).toBe(false);
    expect(timingSafeEqualHex(HASH, "abc")).toBe(false);
  });

  it("finds by hash among many, null when absent", () => {
    const links = [
      link({ tokenHash: "b".repeat(64) }),
      link(),
      link({ tokenHash: "c".repeat(64) }),
    ];
    expect(findShareLink(links, HASH)?.id).toBe(link().id);
    expect(findShareLink(links, "d".repeat(64))).toBeNull();
    expect(findShareLink([], HASH)).toBeNull();
  });
});

describe("expiry and revoke", () => {
  it("computes expiry instants", () => {
    expect(shareExpiryAt("1d", NOW)).toBe(new Date(NOW + 86_400_000).toISOString());
    expect(shareExpiryAt("7d", NOW)).toBe(new Date(NOW + 7 * 86_400_000).toISOString());
    expect(shareExpiryAt("30d", NOW)).toBe(new Date(NOW + 30 * 86_400_000).toISOString());
    expect(shareExpiryAt("never", NOW)).toBeNull();
  });

  it("active only when not revoked and not expired", () => {
    expect(shareLinkActive(link(), NOW)).toBe(true);
    expect(shareLinkActive(link({ expiresAt: new Date(NOW + 1000).toISOString() }), NOW)).toBe(
      true,
    );
    expect(shareLinkActive(link({ expiresAt: new Date(NOW).toISOString() }), NOW)).toBe(false);
    expect(shareLinkActive(link({ expiresAt: new Date(NOW - 1).toISOString() }), NOW)).toBe(false);
    expect(shareLinkActive(link({ revokedAt: new Date(NOW).toISOString() }), NOW)).toBe(false);
  });

  it("summary never carries token or hash", () => {
    const summary = summarizeShareLink(link({ views: 3 }), NOW);
    expect(summary).toMatchObject({ active: true, revoked: false, views: 3, allowDownload: false });
    expect(JSON.stringify(summary)).not.toContain(HASH);
    expect(Object.keys(summary)).not.toContain("tokenHash");
  });
});

describe("poisoned marker parse", () => {
  it("drops malformed payloads and entries", () => {
    expect(parseShareStore(null).links).toEqual([]);
    expect(parseShareStore("junk").links).toEqual([]);
    expect(parseShareStore({ links: "junk" }).links).toEqual([]);
    const store = parseShareStore({
      v: 1,
      links: [
        link(),
        { ...link(), tokenHash: "not-a-hash" },
        { ...link(), clipId: "../../etc/passwd" },
        { ...link(), id: 42 },
        null,
        "junk",
        { ...link(), createdAt: "not a date" },
      ],
    });
    expect(store.links).toHaveLength(1);
    expect(store.links[0]?.tokenHash).toBe(HASH);
  });

  it("coerces hostile fields to safe values", () => {
    const store = parseShareStore({
      links: [
        {
          ...link(),
          allowDownload: "yes",
          views: -5,
          note: "x".repeat(5000),
          expiresAt: "garbage",
          revokedAt: 123,
        },
      ],
    });
    expect(store.links[0]).toMatchObject({
      allowDownload: false,
      views: 0,
      expiresAt: null,
      revokedAt: null,
    });
    expect(store.links[0]?.note).toHaveLength(280);
  });
});

describe("rate limit + download gating helpers", () => {
  it("allows up to the limit inside the window, then blocks", () => {
    let attempts: number[] = [];
    for (let i = 0; i < 30; i++) {
      const r = rateLimitAttempt(attempts, NOW + i);
      expect(r.allowed).toBe(true);
      attempts = r.attempts;
    }
    expect(rateLimitAttempt(attempts, NOW + 100).allowed).toBe(false);
    // Window slides: after 60s the old attempts no longer count.
    expect(rateLimitAttempt(attempts, NOW + 61_000).allowed).toBe(true);
  });

  it("download name is sanitised", () => {
    expect(shareDownloadName("Dubbed · French · Kore (AI-generated)", "mp3")).toBe(
      "Dubbed-French-Kore-AI-generated.mp3",
    );
    expect(shareDownloadName("../../etc/passwd", "wav")).toBe("etcpasswd.wav");
    expect(shareDownloadName("", "")).toBe("vocalis-clip.mp3");
  });

  it("dead-end message is a single uniform string", () => {
    expect(SHARE_DEAD_END).toBe("This share link isn't available.");
  });
});
