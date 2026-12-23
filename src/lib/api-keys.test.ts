import { describe, expect, it } from "vitest";
import {
  API_DOC_EXAMPLES,
  API_KEY_PREFIX,
  API_TTS_MAX_CHARS,
  API_UNAUTHORIZED_BODY,
  API_VOICES,
  apiKeyHint,
  apiTtsCredits,
  findApiKey,
  isApiKeyFormat,
  parseApiKeyStore,
  summarizeApiKey,
  validateApiTtsBody,
  type ApiKeyRecord,
} from "./api-keys";
import { rateLimitAttempt } from "./share";

const KEY = API_KEY_PREFIX + "a".repeat(64);
const HASH = "b".repeat(64);

function record(overrides: Partial<ApiKeyRecord> = {}): ApiKeyRecord {
  return {
    id: "123e4567-e89b-12d3-a456-426614174000",
    name: "Test",
    keyHash: HASH,
    hint: apiKeyHint(KEY),
    createdAt: "2026-12-21T12:00:00.000Z",
    lastUsedAt: null,
    revokedAt: null,
    ...overrides,
  };
}

describe("api key format and hint", () => {
  it("accepts vocalis_sk_ + 64 hex only", () => {
    expect(isApiKeyFormat(KEY)).toBe(true);
    expect(isApiKeyFormat("vocalis_sk_short")).toBe(false);
    expect(isApiKeyFormat("sk_" + "a".repeat(64))).toBe(false);
    expect(isApiKeyFormat(API_KEY_PREFIX + "A".repeat(64))).toBe(false);
    expect(isApiKeyFormat(null)).toBe(false);
    expect(isApiKeyFormat(42)).toBe(false);
  });

  it("hint shows prefix and last 4, never the secret body", () => {
    const hint = apiKeyHint(KEY);
    expect(hint).toBe("vocalis_sk_aaaa…aaaa");
    expect(hint.length).toBeLessThan(30);
  });
});

describe("api key store parse (poison-proof)", () => {
  it("keeps clean records, drops malformed ones", () => {
    const store = parseApiKeyStore({
      v: 1,
      keys: [
        record(),
        { ...record(), id: "not-a-uuid" },
        { ...record(), keyHash: "plaintext-key" },
        { ...record(), createdAt: "whenever" },
        "junk",
        null,
      ],
    });
    expect(store.keys).toHaveLength(1);
    expect(store.keys[0]!.keyHash).toBe(HASH);
  });

  it("coerces hostile fields instead of trusting them", () => {
    const store = parseApiKeyStore({
      keys: [{ ...record(), name: 123, hint: { x: 1 }, lastUsedAt: "nope", revokedAt: 5 }],
    });
    expect(store.keys[0]!.name).toBe("API key");
    expect(store.keys[0]!.hint).toBe("");
    expect(store.keys[0]!.lastUsedAt).toBeNull();
    expect(store.keys[0]!.revokedAt).toBeNull();
  });

  it("empty for non-object payloads", () => {
    expect(parseApiKeyStore(null).keys).toEqual([]);
    expect(parseApiKeyStore([record()]).keys).toEqual([]);
    expect(parseApiKeyStore({ keys: "nope" }).keys).toEqual([]);
  });
});

describe("api key lookup and summary", () => {
  it("finds by hash, misses cleanly", () => {
    const keys = [
      record(),
      record({ id: "123e4567-e89b-12d3-a456-426614174001", keyHash: "c".repeat(64) }),
    ];
    expect(findApiKey(keys, "c".repeat(64))!.id).toContain("4001");
    expect(findApiKey(keys, "d".repeat(64))).toBeNull();
    expect(findApiKey([], HASH)).toBeNull();
  });

  it("summary never leaks key or hash", () => {
    const summary = summarizeApiKey(record());
    expect(JSON.stringify(summary)).not.toContain(HASH);
    expect(JSON.stringify(summary)).not.toContain(KEY);
    expect(summary.revoked).toBe(false);
    expect(summarizeApiKey(record({ revokedAt: "2026-12-21T13:00:00.000Z" })).revoked).toBe(true);
  });
});

describe("api tts validation", () => {
  it("accepts text + voice, defaults voice to kore", () => {
    const ok = validateApiTtsBody({ text: "Hello there." });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.input.voice).toBe("kore");
      expect(ok.input.voiceName).toBe("Kore");
    }
    const named = validateApiTtsBody({ text: "[whispers] Hello.", voice: "Puck", style: "warm" });
    expect(named.ok).toBe(true);
    if (named.ok) expect(named.input.voice).toBe("puck");
  });

  it("field errors for missing text, bad voice, oversize, tag-only", () => {
    const cases: [unknown, string][] = [
      [{}, "text"],
      [{ text: "   " }, "text"],
      [{ text: "x".repeat(API_TTS_MAX_CHARS + 1) }, "text"],
      [{ text: "[pause]" }, "text"],
      [{ text: "Hello.", voice: "eleven:abc" }, "voice"],
      [{ text: "Hello.", voice: "nobody" }, "voice"],
      [{ text: "Hello.", style: "x".repeat(201) }, "style"],
      ["not an object", "text"],
    ];
    for (const [body, field] of cases) {
      const res = validateApiTtsBody(body);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.errors.some((e) => e.field === field)).toBe(true);
    }
  });

  it("every documented voice id validates", () => {
    for (const v of API_VOICES) {
      expect(validateApiTtsBody({ text: "Hi.", voice: v.id }).ok).toBe(true);
    }
  });
});

describe("api tts pricing (same ledger rules as the studios)", () => {
  it("4 credits per 1,000 spoken chars, minimum 1", () => {
    expect(apiTtsCredits("Hello.")).toBe(1);
    expect(apiTtsCredits("x".repeat(1000))).toBe(4);
    expect(apiTtsCredits("x".repeat(1001))).toBe(5);
    expect(apiTtsCredits("x".repeat(5000))).toBe(20);
  });

  it("style direction counts toward units like the Voice studio", () => {
    expect(apiTtsCredits("x".repeat(990), "warm and slow")).toBe(5);
  });
});

describe("api auth failure uniformity and rate limit", () => {
  it("one 401 body for every failure", () => {
    expect(API_UNAUTHORIZED_BODY.error.code).toBe("invalid_api_key");
    expect(JSON.stringify(API_UNAUTHORIZED_BODY)).not.toMatch(/revoked|expired|unknown|not found/i);
  });

  it("sliding-window limiter blocks past the limit", () => {
    let attempts: number[] = [];
    for (let i = 0; i < 60; i++) {
      const r = rateLimitAttempt(attempts, 1_000 + i, 60);
      expect(r.allowed).toBe(true);
      attempts = r.attempts;
    }
    expect(rateLimitAttempt(attempts, 2_000, 60).allowed).toBe(false);
    // Window slides: after 60s the old attempts expire.
    expect(rateLimitAttempt(attempts, 62_000, 60).allowed).toBe(true);
  });
});

describe("docs examples match the implementation", () => {
  it("examples use the real endpoints, header and placeholder key", () => {
    for (const example of Object.values(API_DOC_EXAMPLES)) {
      expect(example).toContain("vocalis.verolane.ca/api/v1/");
      expect(example).not.toMatch(/vocalis_sk_[0-9a-f]{64}/); // never a real-looking key
    }
    expect(API_DOC_EXAMPLES.curlTts).toContain("/api/v1/tts");
    expect(API_DOC_EXAMPLES.curlVoices).toContain("/api/v1/voices");
    expect(API_DOC_EXAMPLES.curlUsage).toContain("/api/v1/usage");
    expect(API_DOC_EXAMPLES.js).toContain("x-vocalis-credits-charged");
    expect(API_DOC_EXAMPLES.python).toContain("x-vocalis-credits-charged");
  });
});
