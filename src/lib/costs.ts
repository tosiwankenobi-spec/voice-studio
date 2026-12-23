import type { UsageKind } from "./usage";

/**
 * Credit prices shown to users before they generate anything. Credits are Vocalis's own unit,
 * set to roughly track provider cost. Change the numbers here and every cost hint, the Usage page
 * and the monthly allowance warning follow.
 */
export const MONTHLY_ALLOWANCE = 2000;
export const WARN_AT = 0.8;
export const FREE_PREVIEW_CHARS = 200;
export const FREE_PREVIEWS_PER_DAY = 30;

type Price = { per: number; credits: number; unit: string; label: string };

export const PRICES: Record<UsageKind, Price> = {
  tts: { per: 1000, credits: 4, unit: "characters", label: "Stock voice speech" },
  cloned_tts: { per: 1000, credits: 12, unit: "characters", label: "Your-voice speech" },
  tts_preview: { per: 1000, credits: 0, unit: "characters", label: "Free previews" },
  elevenlabs_preview: {
    per: 1000,
    credits: 0,
    unit: "characters",
    label: "Premium-voice previews",
  },
  claude: { per: 1, credits: 2, unit: "requests", label: "Claude writing help" },
  scene_planning: { per: 1, credits: 2, unit: "requests", label: "Scene planning" },
  ad_planning: { per: 1, credits: 2, unit: "requests", label: "Ad scripts" },
  translation: { per: 2000, credits: 1, unit: "characters", label: "Translation" },
  transcription: { per: 60, credits: 1, unit: "seconds", label: "Transcription" },
  word_timings_elevenlabs: {
    per: 60,
    credits: 2,
    unit: "seconds",
    label: "Word timing (ElevenLabs)",
  },
  word_timings_ai: { per: 60, credits: 1, unit: "seconds", label: "Word timing (AI)" },
  voice_clone: { per: 1, credits: 50, unit: "voices", label: "Voice copies" },
  // Speech-to-speech: provider bills 1,000 ElevenLabs credits/min of input
  // (US$0.12/min API); 20 Vocalis credits/min (repriced 2026-12-23, see
  // vocalis-paid-upgrades plan: burn rates track provider cost per credit).
  voice_changer: { per: 60, credits: 20, unit: "seconds", label: "Voice changer" },
  // AI voice isolation (ElevenLabs audio-isolation, US$0.12/min API):
  // 20 credits per STARTED minute, minimum 20 — creditsFor special-cases
  // the ceil-per-minute rounding below. Not TTS, so it never counts
  // against the premium character cap.
  voice_isolation: { per: 60, credits: 20, unit: "seconds", label: "AI voice isolation" },
  video: { per: 1, credits: 25, unit: "seconds", label: "Animated video" },
  image: { per: 1, credits: 20, unit: "images", label: "AI images" },
  product_fetch: { per: 1, credits: 0, unit: "pages", label: "Product page reads" },
  // Vera help: recorded so the shared 60-calls/10-min limiter applies, but
  // help never charges credits (trial and monthly blocks skip 0-credit kinds).
  agent_help: { per: 1, credits: 0, unit: "questions", label: "Vera help" },
};

/** Credits for `units` of `kind`. Any paid use costs at least 1 credit. */
export function creditsFor(kind: UsageKind | string, units: number): number {
  const p = PRICES[kind as UsageKind];
  if (!p || p.credits === 0 || !(units > 0)) return 0;
  // Voice isolation bills per started minute (minimum one minute), unlike
  // the pro-rata kinds: 61 seconds is 2 minutes = 40 credits, not 21.
  if (kind === "voice_isolation") return Math.max(p.credits, Math.ceil(units / p.per) * p.credits);
  return Math.max(1, Math.ceil((units / p.per) * p.credits));
}

/** Short label like "≈ 3 credits" or "Free". */
export function costLabel(credits: number) {
  return credits === 0 ? "Free" : `≈ ${credits} credit${credits === 1 ? "" : "s"}`;
}

/** Round each provider request separately, matching the usage ledger. */
export function requestCredits(kind: UsageKind, units: number | readonly number[]) {
  return typeof units === "number"
    ? creditsFor(kind, units)
    : units.reduce((sum, amount) => sum + creditsFor(kind, amount), 0);
}

/** Credits left this month, never below zero. */
export function creditsLeft(used: number, allowance = MONTHLY_ALLOWANCE) {
  return Math.max(0, Math.round(allowance - used));
}

/** Rough spoken length: about 15 characters per second of speech. */
export function estimateSpeechSeconds(chars: number) {
  return chars > 0 ? Math.max(1, Math.ceil(chars / 15)) : 0;
}

/** The exact text the speech ledger counts: optional style, then the line. */
export function speechUnits(text: string, style = "") {
  return (style ? `${style}: ${text}` : text).length;
}

export type UsageRow = { kind: string; units: number; created_at: string };

/** Totals for a set of usage rows: per kind, per day (YYYY-MM-DD, local time), and overall. */
export function summarizeUsage(rows: UsageRow[]) {
  const byKind = new Map<string, { units: number; credits: number; count: number }>();
  const byDay = new Map<string, number>();
  let total = 0;
  for (const r of rows) {
    const c = creditsFor(r.kind, r.units);
    total += c;
    const k = byKind.get(r.kind) ?? { units: 0, credits: 0, count: 0 };
    byKind.set(r.kind, { units: k.units + r.units, credits: k.credits + c, count: k.count + 1 });
    const d = new Date(r.created_at);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    byDay.set(day, (byDay.get(day) ?? 0) + c);
  }
  return { total, byKind, byDay };
}

export function monthStart(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

/**
 * Free trial for new creators: a one-time allowance (not monthly) that covers a first project.
 * Voice copying and animated motion clips are paid-plan tools. Existing pricing recommendations
 * (Creator, Studio) are not active plans; full-access accounts keep MONTHLY_ALLOWANCE.
 */
export const TRIAL_CREDITS = 150;
export const TRIAL_BLOCKED: readonly UsageKind[] = ["voice_clone", "video"];
export type Plan = "trial" | "full";

/**
 * ElevenLabs cost guardrails. Every premium-voice character (library voices, cloned voices,
 * and their free previews) spends the owner's ElevenLabs credits, so each account gets a hard
 * monthly character cap by plan, enforced server-side before generation. Trial is small —
 * about 5 minutes of speech a month; full is about 100 minutes. Change caps here only.
 */
export const ELEVENLABS_MONTHLY_CHAR_CAPS: Record<Plan, number> = {
  trial: 5_000,
  full: 100_000,
};
/** Usage kinds that spend ElevenLabs characters; units are characters. */
export const ELEVENLABS_CHAR_KINDS: readonly UsageKind[] = ["cloned_tts", "elevenlabs_preview"];
/** Kinds drawing on the same ElevenLabs pool, capped together. Voice changer
 * units are seconds, billed by the provider at 1,000 credits/minute, so they
 * count as 1,000 character-equivalents per minute against the cap. */
export const ELEVENLABS_CAPPED_KINDS: readonly UsageKind[] = [
  ...ELEVENLABS_CHAR_KINDS,
  "voice_changer",
];

export function elevenLabsCharEquivalent(kind: string, units: number): number {
  if (ELEVENLABS_CHAR_KINDS.includes(kind as UsageKind)) return Math.ceil(units);
  if (kind === "voice_changer") return Math.ceil((units / 60) * 1000);
  return 0;
}
/** Rough provider cost for the admin estimate; actual ElevenLabs billing varies by plan/model. */
export const ELEVENLABS_EST_USD_PER_1000_CHARS = 0.3;

export function elevenLabsChars(rows: readonly { kind: string; units: number }[]) {
  return rows.reduce((sum, r) => sum + elevenLabsCharEquivalent(r.kind, r.units), 0);
}

export function elevenLabsRemaining(plan: Plan, usedChars: number) {
  return Math.max(0, ELEVENLABS_MONTHLY_CHAR_CAPS[plan] - usedChars);
}

/** Null when `chars` more premium-voice characters fit this month; otherwise the hard-stop reason. */
export function elevenLabsBlock(plan: Plan, usedChars: number, chars: number): string | null {
  if (!(chars > 0)) return null;
  const cap = ELEVENLABS_MONTHLY_CHAR_CAPS[plan];
  if (usedChars + chars <= cap) return null;
  const left = elevenLabsRemaining(plan, usedChars);
  return plan === "trial"
    ? `Premium voices are capped at ${cap.toLocaleString()} characters a month on the free trial and you have ${left.toLocaleString()} left. This needs ${chars.toLocaleString()}. Stock voices still work, or upgrade for a higher cap.`
    : `Premium voices are capped at ${cap.toLocaleString()} characters a month and you have ${left.toLocaleString()} left. This needs ${chars.toLocaleString()}. The cap resets on the 1st; stock voices still work.`;
}

/** Estimated ElevenLabs spend in USD for `chars` characters. Estimate only, not a bill. */
export function estimateElevenLabsCostUsd(chars: number) {
  return (Math.max(0, chars) / 1000) * ELEVENLABS_EST_USD_PER_1000_CHARS;
}

/** Null when the trial may spend `units` of `kind`; otherwise a friendly reason. */
export function trialBlock(
  usedCredits: number,
  kind: UsageKind,
  units: number,
  packCredits = 0,
): string | null {
  if (TRIAL_BLOCKED.includes(kind))
    return kind === "video"
      ? "Animated motion clips aren't part of the free trial. Still images work."
      : "Copying your voice isn't part of the free trial. Stock voices work.";
  const cost = creditsFor(kind, units);
  if (cost > 0 && usedCredits + cost > TRIAL_CREDITS + packCredits) {
    return `This needs ${cost} credits and your free trial has ${creditsLeft(usedCredits, TRIAL_CREDITS)} left of ${TRIAL_CREDITS}${packCredits > 0 ? ` plus ${packCredits.toLocaleString()} pack credits` : ""}. Top up on Pricing or choose Creator.`;
  }
  return null;
}
