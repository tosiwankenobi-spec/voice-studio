import { creditsFor, speechUnits } from "./costs";
import { parseTaggedScript, spokenText } from "./emotion-tags";
import { timingSafeEqualHex } from "./share";

/**
 * Developer API keys.
 *
 * Security design (see AGENTS.md "Developer API"):
 * - A key is `vocalis_sk_` + 32 random bytes (256-bit) as 64 hex chars,
 *   generated server-side and shown exactly once. Only its SHA-256 hash
 *   and a short prefix hint are stored, in the owner's private
 *   video_drafts marker row (look = API_KEYS_MARKER) — no migration.
 * - API auth hashes the presented key and compares constant-time against
 *   every stored hash (no early exit). Every auth failure is the same
 *   401 body, so keys can't be probed.
 * - API TTS spends through the same recordAIUsage ledger as the studios;
 *   there is no parallel billing path.
 */

export const API_KEYS_MARKER = "__apikeys__";
export const API_KEY_PREFIX = "vocalis_sk_";
export const MAX_API_KEYS = 5;
/** Per-request text cap for API TTS (the studios allow longer scripts). */
export const API_TTS_MAX_CHARS = 5000;
/** Authenticated API requests per key+IP per minute. */
export const API_RATE_LIMIT = 60;
/** Failed/unauthenticated attempts per IP per minute. */
export const API_AUTH_RATE_LIMIT = 30;

const KEY_RE = /^vocalis_sk_[0-9a-f]{64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isApiKeyFormat(value: unknown): value is string {
  return typeof value === "string" && KEY_RE.test(value);
}

/** Display hint stored with the key, e.g. "vocalis_sk_ab12…wxyz". Never enough to use. */
export function apiKeyHint(key: string): string {
  if (!isApiKeyFormat(key)) return API_KEY_PREFIX + "…";
  return `${API_KEY_PREFIX}${key.slice(API_KEY_PREFIX.length, API_KEY_PREFIX.length + 4)}…${key.slice(-4)}`;
}

export type ApiKeyRecord = {
  id: string;
  name: string;
  /** SHA-256 hex of the full key. The key itself is never stored. */
  keyHash: string;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export type ApiKeyStore = { v: 1; keys: ApiKeyRecord[] };

function cleanString(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function cleanIsoOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Poison-proof parse: malformed entries simply don't exist (401). */
export function parseApiKeyStore(raw: unknown): ApiKeyStore {
  const empty: ApiKeyStore = { v: 1, keys: [] };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const keysRaw = (raw as { keys?: unknown }).keys;
  if (!Array.isArray(keysRaw)) return empty;
  const keys: ApiKeyRecord[] = [];
  for (const item of keysRaw.slice(0, MAX_API_KEYS * 4)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Partial<Record<keyof ApiKeyRecord, unknown>>;
    if (typeof r.id !== "string" || !UUID.test(r.id)) continue;
    if (typeof r.keyHash !== "string" || !HEX64.test(r.keyHash)) continue;
    const createdAt = cleanIsoOrNull(r.createdAt);
    if (!createdAt) continue;
    keys.push({
      id: r.id,
      name: cleanString(r.name, 80) || "API key",
      keyHash: r.keyHash,
      hint: cleanString(r.hint, 40),
      createdAt,
      lastUsedAt: cleanIsoOrNull(r.lastUsedAt),
      revokedAt: cleanIsoOrNull(r.revokedAt),
    });
  }
  return { v: 1, keys };
}

/** Finds the key record for a hash, comparing EVERY hash (no early exit). */
export function findApiKey(keys: ApiKeyRecord[], keyHash: string): ApiKeyRecord | null {
  let found: ApiKeyRecord | null = null;
  for (const key of keys) {
    if (timingSafeEqualHex(key.keyHash, keyHash)) found = key;
  }
  return found;
}

export type ApiKeySummary = {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
};

/** Owner-facing summary — never includes the key or its hash. */
export function summarizeApiKey(key: ApiKeyRecord): ApiKeySummary {
  return {
    id: key.id,
    name: key.name,
    hint: key.hint,
    createdAt: key.createdAt,
    lastUsedAt: key.lastUsedAt,
    revoked: key.revokedAt !== null,
  };
}

/** Stock voices available through the API at launch (ids are lowercase). */
export const API_VOICES = [
  "Kore",
  "Puck",
  "Charon",
  "Fenrir",
  "Aoede",
  "Leda",
  "Orus",
  "Zephyr",
].map((name) => ({ id: name.toLowerCase(), name, type: "stock" as const }));

export function apiVoiceById(id: unknown): { id: string; name: string } | null {
  if (typeof id !== "string") return null;
  const clean = id.trim().toLowerCase();
  return API_VOICES.find((v) => v.id === clean) ?? null;
}

export type ApiTtsInput = { text: string; voice: string; voiceName: string; style: string };
export type ApiFieldError = { field: string; message: string };

/** Validates a POST /api/v1/tts body. Returns input or field errors (400). */
export function validateApiTtsBody(
  body: unknown,
): { ok: true; input: ApiTtsInput } | { ok: false; errors: ApiFieldError[] } {
  const errors: ApiFieldError[] = [];
  const b =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const text = typeof b["text"] === "string" ? b["text"].trim() : "";
  if (!text)
    errors.push({ field: "text", message: "text is required and must be a non-empty string." });
  else if (text.length > API_TTS_MAX_CHARS)
    errors.push({
      field: "text",
      message: `text must be at most ${API_TTS_MAX_CHARS.toLocaleString()} characters per request.`,
    });
  else if (!spokenText(text))
    errors.push({ field: "text", message: "text contains no spoken words (only direction tags)." });
  else {
    try {
      parseTaggedScript(text); // emotion-tag segment cap, checked before any spend
    } catch (e) {
      errors.push({
        field: "text",
        message: e instanceof Error ? e.message : "Invalid emotion tags.",
      });
    }
  }
  const voiceRaw = b["voice"] === undefined ? "kore" : b["voice"];
  const voice = apiVoiceById(voiceRaw);
  if (!voice)
    errors.push({
      field: "voice",
      message: `voice must be one of: ${API_VOICES.map((v) => v.id).join(", ")}.`,
    });
  const style = b["style"] === undefined ? "" : b["style"];
  if (typeof style !== "string" || style.length > 200)
    errors.push({ field: "style", message: "style must be a string of at most 200 characters." });
  if (errors.length || !voice) return { ok: false, errors };
  return {
    ok: true,
    input: { text, voice: voice.id, voiceName: voice.name, style: (style as string).trim() },
  };
}

/**
 * Credits an API TTS request will charge, priced exactly like the Voice
 * studio: stock speech is 4 credits per 1,000 spoken characters (emotion
 * tags excluded, minimum 1). `spoken` is the text after pronunciation
 * substitution, so the charged amount matches the estimate rule.
 */
export function apiTtsCredits(spoken: string, style = ""): number {
  return creditsFor("tts", speechUnits(spoken, style));
}

/** The one and only 401 body — identical for every auth failure. */
export const API_UNAUTHORIZED_BODY = {
  error: {
    code: "invalid_api_key",
    message: "Invalid or missing API key. Send it as: Authorization: Bearer vocalis_sk_…",
  },
} as const;

export function apiErrorBody(code: string, message: string, field?: string) {
  return { error: field ? { code, message, field } : { code, message } };
}

/** Docs examples — rendered on /api-docs and asserted in tests so they can't drift. */
export const API_DOC_EXAMPLES = {
  curlTts: `curl https://vocalis.verolane.ca/api/v1/tts \\
  -H "Authorization: Bearer vocalis_sk_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"text":"Welcome to Verolane, where your voice comes first.","voice":"kore"}' \\
  --output welcome.wav -D -`,
  curlVoices: `curl https://vocalis.verolane.ca/api/v1/voices \\
  -H "Authorization: Bearer vocalis_sk_YOUR_KEY"`,
  curlUsage: `curl https://vocalis.verolane.ca/api/v1/usage \\
  -H "Authorization: Bearer vocalis_sk_YOUR_KEY"`,
  js: `const res = await fetch("https://vocalis.verolane.ca/api/v1/tts", {
  method: "POST",
  headers: {
    Authorization: "Bearer " + process.env.VOCALIS_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ text: "Hello from my app.", voice: "kore" }),
});
if (!res.ok) throw new Error((await res.json()).error.message);
console.log("credits charged:", res.headers.get("x-vocalis-credits-charged"));
const audio = Buffer.from(await res.arrayBuffer()); // WAV audio`,
  python: `import os, requests

res = requests.post(
    "https://vocalis.verolane.ca/api/v1/tts",
    headers={"Authorization": f"Bearer {os.environ['VOCALIS_API_KEY']}"},
    json={"text": "Hello from my app.", "voice": "kore"},
    timeout=120,
)
res.raise_for_status()
print("credits charged:", res.headers["x-vocalis-credits-charged"])
open("hello.wav", "wb").write(res.content)`,
} as const;
