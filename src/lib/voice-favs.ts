import { creditsFor, speechUnits } from "./costs";
import { spokenChars, spokenText } from "./emotion-tags";
import { isElevenSelection } from "./voice-library";

/**
 * Voice favourites + recents + A/B compare maths (pure).
 *
 * A voice reference is the same selection string the studios already use:
 * a stock name ("Kore"), "eleven:<id>" for premium library voices, or
 * "saved:<id>" for the user's copied voices. Favourites/recents persist in
 * one private video_drafts marker row (look = VOICE_FAVS_MARKER, scenes =
 * one-element array for the CHECK constraint — no migration), with a
 * localStorage fallback signed-out. On sign-in the account copy wins
 * (local favourites made signed-out are not merged — stated in UI copy).
 */
export const VOICE_FAVS_MARKER = "__voicefavs__";
export const MAX_FAVOURITES = 24;
export const MAX_RECENTS = 8;

export type VoiceKind = "stock" | "premium" | "copied";
export type VoiceRef = { sel: string; name: string; kind: VoiceKind };
export type VoiceFavsState = { favourites: VoiceRef[]; recents: VoiceRef[] };

export const EMPTY_VOICE_FAVS: VoiceFavsState = { favourites: [], recents: [] };

export function voiceKindOf(sel: string): VoiceKind {
  if (isElevenSelection(sel)) return "premium";
  if (sel.startsWith("saved:")) return "copied";
  return "stock";
}

const SEL_RE = /^[A-Za-z][A-Za-z ]{0,39}$|^eleven:[A-Za-z0-9]{10,40}$|^saved:[A-Za-z0-9-]{8,64}$/;

function cleanRef(raw: unknown): VoiceRef | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const sel = typeof r["sel"] === "string" ? r["sel"].trim() : "";
  const name = typeof r["name"] === "string" ? r["name"].trim().slice(0, 80) : "";
  if (!SEL_RE.test(sel) || !name) return null;
  // Kind is derived from the selection, never trusted from storage.
  return { sel, name, kind: voiceKindOf(sel) };
}

function cleanList(raw: unknown, cap: number): VoiceRef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: VoiceRef[] = [];
  for (const entry of raw) {
    const ref = cleanRef(entry);
    if (!ref || seen.has(ref.sel)) continue;
    seen.add(ref.sel);
    out.push(ref);
    if (out.length >= cap) break;
  }
  return out;
}

/** Poison-proof parse of the marker payload (or localStorage JSON value). */
export function parseVoiceFavs(raw: unknown): VoiceFavsState {
  if (!raw || typeof raw !== "object") return { favourites: [], recents: [] };
  const r = raw as Record<string, unknown>;
  return {
    favourites: cleanList(r["favourites"], MAX_FAVOURITES),
    recents: cleanList(r["recents"], MAX_RECENTS),
  };
}

export function isFavourite(state: VoiceFavsState, sel: string): boolean {
  return state.favourites.some((f) => f.sel === sel);
}

/**
 * Toggle a favourite. Adding beyond the cap drops the oldest favourite
 * (end of list) so the newest star always sticks. Pure — returns new state.
 */
export function toggleFavourite(state: VoiceFavsState, ref: VoiceRef): VoiceFavsState {
  const clean = cleanRef(ref);
  if (!clean) return state;
  if (isFavourite(state, clean.sel))
    return { ...state, favourites: state.favourites.filter((f) => f.sel !== clean.sel) };
  return {
    ...state,
    favourites: [clean, ...state.favourites].slice(0, MAX_FAVOURITES),
  };
}

/** Record a successful generation: most-recent-first, deduped, capped. */
export function recordRecent(state: VoiceFavsState, ref: VoiceRef): VoiceFavsState {
  const clean = cleanRef(ref);
  if (!clean) return state;
  return {
    ...state,
    recents: [clean, ...state.recents.filter((r) => r.sel !== clean.sel)].slice(0, MAX_RECENTS),
  };
}

/* ---------------- A/B compare ---------------- */

export type CompareEstimate = {
  /** Spoken characters after emotion tags removed + dictionary applied. */
  spokenChars: number;
  aCredits: number;
  bCredits: number;
  totalCredits: number;
  /** Premium-cap characters the compare will draw (premium/copied sides). */
  premiumChars: number;
};

/**
 * Exact compare estimate. `pronouncedText` is the dictionary-substituted
 * spoken text (tags already stripped by the caller via spokenText, or raw
 * text — tags are stripped here too so they are never charged). Stock sides
 * price like the Voice studio (style prefix counts); premium/copied sides
 * price at cloned_tts. Each side rounds separately, matching the ledger.
 */
export function estimateCompare(
  text: string,
  a: VoiceRef,
  b: VoiceRef,
  style = "",
): CompareEstimate {
  const spoken = spokenText(text);
  const chars = spoken.length;
  const side = (ref: VoiceRef) =>
    ref.kind === "stock"
      ? creditsFor("tts", speechUnits(spoken, style))
      : creditsFor("cloned_tts", chars);
  const aCredits = side(a);
  const bCredits = side(b);
  return {
    spokenChars: chars,
    aCredits,
    bCredits,
    totalCredits: aCredits + bCredits,
    premiumChars: (a.kind === "stock" ? 0 : chars) + (b.kind === "stock" ? 0 : chars),
  };
}

export type CompareSideResult =
  | { status: "ok"; credits: number }
  | { status: "failed"; credits: number; error: string }
  | { status: "pending"; credits: number };

export type CompareOutcome = {
  /**
   * Credits the ledger will show. A side blocked before reserving
   * (credit/premium limit, sign-in) charges nothing, and a provider-side
   * failure (provider out of credits, rate limit, outage) is refunded
   * automatically. Other post-reserve failures can still count. The Usage
   * page is the exact record.
   */
  chargedCredits: number;
  succeeded: number;
  failed: number;
  summary: string;
};

const PRE_RESERVE_ERROR =
  /not enough|credits left|premium voices are capped|sign in|trial has|limit|weren't charged|provider is out of credits/i;

/** Honest partial-failure summary for a finished compare run. */
export function compareOutcome(a: CompareSideResult, b: CompareSideResult): CompareOutcome {
  const sides = [a, b];
  const succeeded = sides.filter((s) => s.status === "ok").length;
  const failed = sides.filter((s) => s.status === "failed").length;
  const chargedCredits = sides.reduce((sum, s) => {
    if (s.status === "ok") return sum + s.credits;
    if (s.status === "failed" && !PRE_RESERVE_ERROR.test(s.error)) return sum + s.credits;
    return sum;
  }, 0);
  const summary =
    succeeded === 2
      ? `Both voices generated — ${chargedCredits} credits charged.`
      : succeeded === 1
        ? `One voice generated, one failed — ${chargedCredits} credits charged in total (provider failures are refunded; the Usage page shows the exact ledger). Nothing was retried automatically.`
        : `Both voices failed — ${chargedCredits} credits charged (provider failures are refunded; check the Usage page). Nothing was retried automatically.`;
  return { chargedCredits, succeeded, failed, summary };
}

export { spokenChars };
