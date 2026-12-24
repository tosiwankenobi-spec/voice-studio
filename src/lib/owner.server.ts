/**
 * Owner-only figures (the ElevenLabs cost estimate on /usage). The owner
 * list and the provider rate live server-side only: signed-in customers
 * get `null`, never the rate, and nothing here is bundled for the client.
 * Jeff signs in as jeff@verolane.ca (grandfathered full-access account);
 * his personal address is accepted too.
 */
const OWNER_EMAILS = new Set(["jeff@verolane.ca", "tosiwankenobi@gmail.com"]);

/** Rough provider cost for the owner estimate; actual ElevenLabs billing varies by plan/model. */
export const ELEVENLABS_EST_USD_PER_1000_CHARS = 0.3;

export function isOwnerEmail(email: unknown): boolean {
  return typeof email === "string" && OWNER_EMAILS.has(email.trim().toLowerCase());
}

/** Estimated ElevenLabs spend in USD for `chars` characters. Estimate only, not a bill. */
export function estimateElevenLabsCostUsd(chars: number) {
  return (Math.max(0, chars) / 1000) * ELEVENLABS_EST_USD_PER_1000_CHARS;
}

export type OwnerCostEstimate = { estCostUsd: number; ratePer1000Usd: number };

/** The estimate for the owner; null for everyone else (rate included). */
export function ownerCostEstimate(email: unknown, chars: number): OwnerCostEstimate | null {
  if (!isOwnerEmail(email)) return null;
  const safeChars = Number.isFinite(chars) ? Math.min(Math.max(0, chars), 100_000_000) : 0;
  return {
    estCostUsd: estimateElevenLabsCostUsd(safeChars),
    ratePer1000Usd: ELEVENLABS_EST_USD_PER_1000_CHARS,
  };
}
