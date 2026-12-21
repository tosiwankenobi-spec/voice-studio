import { estimateBatch, splitBatchText, type BatchItem } from "./batch";
import {
  creditsFor,
  estimateSpeechSeconds,
  PRICES,
  TRIAL_CREDITS,
  ELEVENLABS_MONTHLY_CHAR_CAPS,
} from "./costs";
import { parseTaggedScript, spokenChars } from "./emotion-tags";
import { PLAN_CATALOG } from "./plans";

/**
 * Homepage proof demos — pure logic, no React/network/spend. Every number
 * comes from the same libs the studios use (costs.ts pricing, emotion-tags
 * segmentation, batch splitting/estimates), so the homepage can never quote
 * a price or behaviour the product doesn't actually have.
 */

export type DemoVoiceKind = "stock" | "premium";

export type TagPlaygroundResult = {
  segments: { text: string; direction: string; pauseBefore: number }[];
  spokenChars: number;
  /** Characters of direction that are never spoken or charged. */
  directionChars: number;
  credits: number;
  estSeconds: number;
  problem: string | null;
};

/** Break a tagged line into delivery segments + exact stock-voice cost. */
export function tagPlayground(script: string): TagPlaygroundResult {
  const text = script.trim();
  if (!text)
    return {
      segments: [],
      spokenChars: 0,
      directionChars: 0,
      credits: 0,
      estSeconds: 0,
      problem: null,
    };
  try {
    const segments = parseTaggedScript(text).map((s) => ({
      text: s.text,
      direction: s.tags.length ? s.tags.map((t) => t.label).join(" + ") : "Natural",
      pauseBefore: s.pauseBefore,
    }));
    const chars = spokenChars(text);
    const pauseSeconds = segments.reduce((sum, s) => sum + s.pauseBefore, 0);
    return {
      segments,
      spokenChars: chars,
      directionChars: Math.max(0, text.length - chars),
      credits: creditsFor("tts", chars),
      estSeconds: estimateSpeechSeconds(chars) + Math.round(pauseSeconds),
      problem: chars ? null : "Nothing to speak yet — that's all direction.",
    };
  } catch (e) {
    return {
      segments: [],
      spokenChars: 0,
      directionChars: 0,
      credits: 0,
      estSeconds: 0,
      problem: e instanceof Error ? e.message : "Check the emotion tags in that line.",
    };
  }
}

export type CostDemoResult = {
  spokenChars: number;
  credits: number;
  estSeconds: number;
  /** Premium-voice characters this would use against the monthly cap (0 for stock). */
  premiumChars: number;
  problem: string | null;
};

/** Exact credits + duration for pasted text in a stock or premium voice. */
export function costDemo(text: string, kind: DemoVoiceKind): CostDemoResult {
  const trimmed = text.trim();
  if (!trimmed)
    return { spokenChars: 0, credits: 0, estSeconds: 0, premiumChars: 0, problem: null };
  let chars: number;
  try {
    chars = spokenChars(trimmed);
  } catch (e) {
    return {
      spokenChars: 0,
      credits: 0,
      estSeconds: 0,
      premiumChars: 0,
      problem: e instanceof Error ? e.message : "Check the emotion tags in that text.",
    };
  }
  if (!chars)
    return {
      spokenChars: 0,
      credits: 0,
      estSeconds: 0,
      premiumChars: 0,
      problem: "Nothing to speak — that's all direction.",
    };
  return {
    spokenChars: chars,
    credits: creditsFor(kind === "premium" ? "cloned_tts" : "tts", chars),
    estSeconds: estimateSpeechSeconds(chars),
    premiumChars: kind === "premium" ? chars : 0,
    problem: null,
  };
}

export type BatchDemoResult = {
  chapters: { title: string; spokenChars: number; credits: number; estSeconds: number }[];
  totalCredits: number;
  totalSeconds: number;
  fitsTrial: boolean;
  fitsCreatorMonth: boolean;
};

/** Split pasted chapters and price the batch exactly like Batch Studio. */
export function batchDemo(text: string): BatchDemoResult {
  const pieces = splitBatchText(text, "auto");
  const items: BatchItem[] = pieces.map((piece, i) => ({
    id: `demo-${i}`,
    title: piece.title,
    text: piece.text,
    voice: { kind: "stock", voice: "Kore", name: "Kore" },
    included: true,
    status: "queued",
  }));
  const total = estimateBatch(items);
  return {
    chapters: items.map((item) => {
      const est = estimateBatch([item]);
      return {
        title: item.title,
        spokenChars: est.spokenChars,
        credits: est.credits,
        estSeconds: est.estSeconds,
      };
    }),
    totalCredits: total.credits,
    totalSeconds: total.estSeconds,
    fitsTrial: total.credits > 0 && total.credits <= TRIAL_CREDITS,
    fitsCreatorMonth: total.credits > 0 && total.credits <= PLAN_CATALOG.creator.monthlyCredits,
  };
}

/** Worked examples for "what's a credit", derived from costs.ts/plans.ts only. */
export function creditExamples() {
  const stockPer = PRICES.tts.per;
  const creatorCredits = PLAN_CATALOG.creator.monthlyCredits;
  return {
    stockCharsPerCredit: stockPer,
    premiumCharsPerCredit: Math.floor(PRICES.cloned_tts.per / PRICES.cloned_tts.credits),
    /** Stock-voice characters a Creator month covers if spent only on speech. */
    creatorStockChars: creatorCredits * stockPer,
    creatorStockMinutes: Math.floor(estimateSpeechSeconds(creatorCredits * stockPer) / 60),
    trialCredits: TRIAL_CREDITS,
    trialStockChars: TRIAL_CREDITS * stockPer,
    trialPremiumChars: ELEVENLABS_MONTHLY_CHAR_CAPS.trial,
    creatorPremiumChars: ELEVENLABS_MONTHLY_CHAR_CAPS.full,
    creatorCredits,
  };
}

/** mm:ss for demo durations. */
export function demoDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
