/**
 * Provider-side failures (Lovable AI gateway / ElevenLabs) vs the user's own
 * Vocalis credit balance. A gateway 402 once read "Out of AI credits. Please
 * top up to continue." — indistinguishable from the user's balance running
 * out, which it wasn't. Every provider failure now names the provider, says
 * the user's balance is untouched, and is refundable: the usage reservation
 * is zeroed (see refundAIUsage in usage.ts) so a failed provider call never
 * deducts Vocalis credits.
 */

export type ProviderName = "lovable" | "elevenlabs" | "gemini" | "anthropic" | "fal";

/** A failure on the provider's side, not the user's: safe to refund. */
export class ProviderFailureError extends Error {
  readonly provider: ProviderName;
  readonly status: number;
  constructor(message: string, provider: ProviderName, status: number) {
    super(message);
    this.name = "ProviderFailureError";
    this.provider = provider;
    this.status = status;
  }
}

/**
 * Statuses where the provider, not the request, is at fault: auth/config
 * (401/403), provider out of credits (402), timeout (408), provider rate
 * limit (429), and any 5xx. Other 4xx (bad input, content refusal) are not
 * refunded — the provider did the work of judging the request.
 */
export function isRefundableProviderStatus(status: number): boolean {
  return (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 408 ||
    status === 429 ||
    status >= 500
  );
}

export function isProviderFailure(error: unknown): error is ProviderFailureError {
  return (
    error instanceof ProviderFailureError ||
    (error instanceof Error && error.name === "ProviderFailureError")
  );
}

/**
 * Network-level fetch failures (DNS, connection reset) are provider-side too.
 * fetch rejects with a TypeError; our own bugs can too, but not charging the
 * user for those is also the fair outcome.
 */
export function isRefundableFailure(error: unknown): boolean {
  return isProviderFailure(error) || error instanceof TypeError;
}

const NOT_CHARGED = "You weren't charged any Vocalis credits for this attempt.";

const PROVIDER_LABEL: Record<ProviderName, string> = {
  lovable: "Vocalis's AI provider",
  elevenlabs: "Vocalis's premium-voice provider (ElevenLabs)",
  gemini: "Vocalis's provider (Google Gemini)",
  anthropic: "Vocalis's writing provider (Anthropic Claude)",
  fal: "Vocalis's image/video provider (fal.ai)",
};

/** User-facing message for a named provider failure. */
export function providerFailureError(
  provider: ProviderName,
  status: number,
  detail?: string,
  feature?: string,
): Error {
  const label = PROVIDER_LABEL[provider];
  if (status === 402)
    return new ProviderFailureError(
      `${label} is out of credits — this isn't your Vocalis balance. ${NOT_CHARGED} ${feature ? `${feature} still runs through that provider, so try again later.` : "Premium and copied voices still work; try again later."}`,
      provider,
      status,
    );
  if (status === 429)
    return new ProviderFailureError(
      `${label} is rate-limiting requests right now. ${NOT_CHARGED} Wait a moment and try again.`,
      provider,
      status,
    );
  if (status === 401 || status === 403)
    return new ProviderFailureError(
      `${label} refused the request — that's a Vocalis-side connection problem, not your account. ${NOT_CHARGED}`,
      provider,
      status,
    );
  if (isRefundableProviderStatus(status))
    return new ProviderFailureError(
      `${label} failed (${status}). ${NOT_CHARGED} Try again in a few minutes.`,
      provider,
      status,
    );
  return new Error(
    `${label} request failed (${status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
  );
}

/** User-facing message for a Lovable AI gateway failure. */
export function gatewayFailureError(status: number, detail?: string, feature?: string): Error {
  if (status === 402 && !feature)
    return new ProviderFailureError(
      `Vocalis's AI provider is out of credits — this isn't your Vocalis balance. ${NOT_CHARGED} Premium and copied voices still work; stock voices, writing help, transcription and translation need the provider, so try those again later.`,
      "lovable",
      status,
    );
  return providerFailureError("lovable", status, detail, feature);
}

/** User-facing message for an ElevenLabs (premium/copied voice) failure. */
export function elevenFailureError(status: number, detail?: string): Error {
  if (status === 402)
    return new ProviderFailureError(
      `Vocalis's premium-voice provider (ElevenLabs) is out of credits — this isn't your Vocalis balance. ${NOT_CHARGED} Stock voices still work; try premium voices again later.`,
      "elevenlabs",
      status,
    );
  if (status === 429)
    return new ProviderFailureError(
      `Vocalis's premium-voice provider (ElevenLabs) is rate-limiting requests right now. ${NOT_CHARGED} Wait a moment and try again.`,
      "elevenlabs",
      status,
    );
  if (status === 401)
    return new ProviderFailureError(
      `Vocalis's premium-voice provider (ElevenLabs) refused the request — that's a Vocalis-side connection problem, not your account. ${NOT_CHARGED}`,
      "elevenlabs",
      status,
    );
  if (isRefundableProviderStatus(status))
    return new ProviderFailureError(
      `Vocalis's premium-voice provider (ElevenLabs) failed (${status}). ${NOT_CHARGED} Try again in a few minutes.`,
      "elevenlabs",
      status,
    );
  return new Error(`ElevenLabs error (${status})${detail ? `: ${detail.slice(0, 300)}` : ""}`);
}
