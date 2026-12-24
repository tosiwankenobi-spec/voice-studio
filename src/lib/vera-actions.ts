import { z } from "zod";
import { PRICES, creditsFor } from "./costs";
import { spokenChars } from "./emotion-tags";
import { isVeraRoute, type VeraRoute } from "./vera";

/**
 * Vera ACTION MODE — pure plan logic.
 *
 * Vera can prepare work (write a script, set up a studio, generate short
 * speech, cast a dialogue) but she can never spend on her own: every plan
 * shows an exact credit estimate first and only the user's explicit
 * "Approve & do it" tap executes it, once. Plans are validated against
 * allowlists of action types, tools and stock voices, so a model reply can
 * never inject an arbitrary action, route or voice. Execution itself lives
 * in VeraAgent and reuses the existing server functions (askClaude,
 * generateSpeech) and library saves — usage/consent gates are unchanged.
 */

export const VERA_STOCK_VOICES = [
  "Kore",
  "Puck",
  "Charon",
  "Fenrir",
  "Aoede",
  "Leda",
  "Orus",
  "Zephyr",
] as const;
export type VeraStockVoice = (typeof VERA_STOCK_VOICES)[number];

export const VERA_PLAN_KINDS = [
  "podcast_intro",
  "ad",
  "audiobook",
  "narration",
  "dialogue",
  "video",
  "dub",
  "cleanup",
  "rough_cut",
  "clips",
  "episode",
  "custom",
] as const;
export type VeraPlanKind = (typeof VERA_PLAN_KINDS)[number];

export const VERA_STEP_TYPES = [
  "write_script",
  "save_script",
  "setup_studio",
  "generate_speech",
  "setup_dialogue",
  "estimate",
] as const;
export type VeraStepType = (typeof VERA_STEP_TYPES)[number];

/** V1 in-panel speech cap; longer scripts hand off to Voice studio. */
export const VERA_SPEECH_MAX_CHARS = 2000;

/** Spoken-length maths (matches costs.ts estimateSpeechSeconds). */
export const VERA_CHARS_PER_SECOND = 15;
export const VERA_WORDS_PER_SECOND = 2.5;

export type VeraDurationTarget = { seconds: number; maxChars: number; maxWords: number };

/** Hard script budget for a requested duration: 10s ≈ 150 chars / 25 words. */
export function durationTarget(seconds: number): VeraDurationTarget {
  return {
    seconds,
    maxChars: Math.round(seconds * VERA_CHARS_PER_SECOND),
    maxWords: Math.max(1, Math.floor(seconds * VERA_WORDS_PER_SECOND)),
  };
}

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fortyfive: 45,
  sixty: 60,
  ninety: 90,
};

/**
 * Parse a requested spoken duration ("10 second intro", "2-minute ad",
 * "90 secs", "half a minute") into seconds. Ranges use the upper bound.
 * Returns null when the goal names no duration.
 */
export function parseRequestedDurationSeconds(question: string): number | null {
  const q = question.toLowerCase().replace(/forty[-\s]five/g, "fortyfive");
  if (/\bhalf (a|an) minute\b/.test(q)) return 30;
  const range = q.match(
    /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*-?\s*(seconds?|secs?|minutes?|mins?)\b/,
  );
  const single = q.match(/(\d+(?:\.\d+)?|[a-z]+)\s*-?\s*(seconds?|secs?|minutes?|mins?)\b/);
  const attached = q.match(/\b(\d+(?:\.\d+)?)s\b/);
  let value: number | null = null;
  let unit = "";
  if (range) {
    value = Number(range[2]);
    unit = range[3]!;
  } else if (single && (Number.isFinite(Number(single[1])) || single[1]! in WORD_NUMBERS)) {
    value = Number.isFinite(Number(single[1])) ? Number(single[1]) : WORD_NUMBERS[single[1]!]!;
    unit = single[2]!;
  } else if (attached) {
    value = Number(attached[1]);
    unit = "seconds";
  }
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  const seconds = unit.startsWith("min") ? value * 60 : value;
  return seconds >= 1 && seconds <= 7200 ? seconds : null;
}

/**
 * Deterministically fit an AI-written script to its duration budget.
 * Only scripts over 130% of the character budget are touched; trimming
 * keeps whole sentences up to the budget (word-boundary cut only when the
 * first sentence alone is too long). No extra AI spend.
 */
export function fitScriptToDuration(
  script: string,
  targetSeconds: number | null,
): { text: string; trimmed: boolean } {
  const text = script.trim();
  if (!targetSeconds || !text) return { text, trimmed: false };
  const { maxChars, maxWords } = durationTarget(targetSeconds);
  if (text.length <= maxChars * 1.3) return { text, trimmed: false };
  const sentences = text.match(/[^.!?…]+[.!?…]+["”']?\s*/g) ?? [];
  let kept = "";
  for (const sentence of sentences) {
    if ((kept + sentence).trim().length > maxChars) break;
    kept += sentence;
  }
  kept = kept.trim();
  if (kept) return { text: kept, trimmed: true };
  const words = text.split(/\s+/).slice(0, maxWords);
  let cut = words.join(" ");
  while (cut.length > maxChars && words.length > 1) {
    words.pop();
    cut = words.join(" ");
  }
  return { text: `${cut.replace(/[\s,;:]+$/, "")}.`, trimmed: true };
}

export type VeraPlanStep = { type: VeraStepType; label: string };

export type VeraPlan = {
  id: string;
  kind: VeraPlanKind;
  title: string;
  goal: string;
  brief: string;
  tool: VeraRoute;
  voices: VeraStockVoice[];
  scriptSource: "ai" | "user";
  /** Text the user gave Vera in the panel ("" when AI will write it). */
  scriptText: string;
  /** Target length when AI writes the script; drives the estimate. */
  targetChars: number;
  /** Requested spoken duration in seconds, when the goal named one. */
  targetSeconds: number | null;
  steps: VeraPlanStep[];
  estimateCredits: number;
  estimateNote: string;
};

const planSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(VERA_PLAN_KINDS),
  title: z.string().min(1).max(120),
  goal: z.string().min(1).max(300),
  brief: z.string().max(1000),
  tool: z.string().refine(isVeraRoute),
  voices: z.array(z.enum(VERA_STOCK_VOICES)).min(1).max(4),
  scriptSource: z.enum(["ai", "user"]),
  scriptText: z.string().max(60000),
  targetChars: z.number().int().min(0).max(60000),
  targetSeconds: z.number().positive().max(7200).nullable().default(null),
  steps: z
    .array(z.object({ type: z.enum(VERA_STEP_TYPES), label: z.string().min(1).max(160) }))
    .min(1)
    .max(6),
});

/**
 * Validate an untrusted plan (model JSON or sessionStorage). Returns null on
 * anything outside the allowlists. The estimate is always recomputed here —
 * a model-supplied number is never trusted.
 */
export function validateVeraPlan(raw: unknown): VeraPlan | null {
  const parsed = planSchema.safeParse(raw);
  if (!parsed.success) return null;
  const p = parsed.data;
  if (p.scriptSource === "user" && !p.scriptText.trim()) return null;
  if (
    p.steps.some((s) => s.type === "generate_speech") &&
    p.scriptText.length > VERA_SPEECH_MAX_CHARS
  )
    return null;
  const plan: VeraPlan = { ...p, tool: p.tool as VeraRoute, estimateCredits: 0, estimateNote: "" };
  // A named duration is the budget — never trust a model-supplied length.
  if (plan.targetSeconds) plan.targetChars = durationTarget(plan.targetSeconds).maxChars;
  if (plan.targetChars > VERA_SPEECH_MAX_CHARS)
    plan.steps = plan.steps.filter((s) => s.type !== "generate_speech");
  return withEstimate(plan);
}

/**
 * Stamp a goal's requested duration onto a plan (template, model or edited):
 * target length and the speech estimate follow the duration, and in-panel
 * generation drops out when the budget exceeds the speech cap.
 */
export function applyRequestedDuration(plan: VeraPlan, goal: string): VeraPlan {
  const seconds = parseRequestedDurationSeconds(goal);
  if (!seconds) return withEstimate(plan);
  const next: VeraPlan = {
    ...plan,
    targetSeconds: seconds,
    targetChars: durationTarget(seconds).maxChars,
  };
  if (next.targetChars > VERA_SPEECH_MAX_CHARS)
    next.steps = next.steps.filter((s) => s.type !== "generate_speech");
  return withEstimate(next);
}

/** Plan-card label, e.g. "target ~10s (≤25 words)". */
export function planDurationLabel(plan: Pick<VeraPlan, "targetSeconds">): string | null {
  if (!plan.targetSeconds) return null;
  const { maxWords } = durationTarget(plan.targetSeconds);
  const secs = Number.isInteger(plan.targetSeconds)
    ? String(plan.targetSeconds)
    : plan.targetSeconds.toFixed(1);
  return `target ~${secs}s (≤${maxWords} words)`;
}

/** Exact estimate from costs.ts: AI writing is 2 credits; stock speech is per character. */
export function estimatePlanCredits(
  plan: Pick<VeraPlan, "steps" | "scriptText" | "targetChars" | "targetSeconds"> &
    Partial<Pick<VeraPlan, "kind">>,
): {
  credits: number;
  note: string;
} {
  let credits = 0;
  const parts: string[] = [];
  if (plan.steps.some((s) => s.type === "write_script")) {
    credits += creditsFor("claude", 1);
    parts.push("AI script writing 2 credits");
  }
  if (plan.steps.some((s) => s.type === "generate_speech")) {
    const chars = plan.scriptText.trim()
      ? spokenChars(plan.scriptText.trim())
      : Math.min(plan.targetChars || 600, VERA_SPEECH_MAX_CHARS);
    const speech = creditsFor("tts", chars);
    credits += speech;
    parts.push(
      plan.scriptText.trim()
        ? `stock-voice speech for ${chars.toLocaleString()} characters ${speech} credit${speech === 1 ? "" : "s"}`
        : plan.targetSeconds
          ? `stock-voice speech for ~${plan.targetSeconds}s (≤${chars.toLocaleString()} characters) ${speech} credit${speech === 1 ? "" : "s"}`
          : `stock-voice speech ≈${speech} credit${speech === 1 ? "" : "s"} (script length estimated)`,
    );
  }
  // Setup-only outcomes state their exact downstream price up front, from
  // costs.ts rates — never a vague "priced later" when the rate is known.
  if (plan.kind === "cleanup" && !parts.length)
    parts.push(
      `free — Studio Sound cleanup runs on your device, no credits (paid AI voice isolation is separate at ${PRICES.voice_isolation.credits} credits/min, only if you choose it)`,
    );
  else if (plan.kind === "rough_cut" && !parts.length)
    parts.push(
      `setup only — filler cleanup is free in the Editor; transcription is ${PRICES.transcription.credits} credit/min and word timing ${PRICES.word_timings_ai.credits}–${PRICES.word_timings_elevenlabs.credits} credits/min, priced exactly there before you spend`,
    );
  else if (plan.kind === "clips" && !parts.length)
    parts.push(
      `free to set up — social clip export is free; transcription, if not done yet, is ${PRICES.transcription.credits} credit/min in the Editor`,
    );
  else if (plan.kind === "dub" && !parts.length)
    parts.push(
      `setup only — translation is ${PRICES.translation.credits} credit per ${PRICES.translation.per.toLocaleString()} characters and revoicing is stock ${PRICES.tts.credits} credits per 1,000 characters, priced per stage in Dubbing studio before you approve each stage`,
    );
  else if (plan.kind === "episode")
    parts.push(
      `speech is priced exactly in Voice studio before it generates (stock voice ${PRICES.tts.credits} credits per 1,000 characters)`,
    );
  if (!parts.length)
    parts.push("setup only — generation in the studio is priced there before you spend");
  return { credits, note: parts.join(" + ") };
}

export function withEstimate(plan: VeraPlan): VeraPlan {
  const { credits, note } = estimatePlanCredits(plan);
  return { ...plan, estimateCredits: credits, estimateNote: note };
}

/** "How much for X" — exact credits, no spend. Parses chars/words/minutes. */
export function estimateFromQuestion(question: string): { text: string } | null {
  const q = question.toLowerCase();
  if (!/(how much|what.*cost|cost.*for|credits? (for|to))/.test(q)) return null;
  const num = q.match(
    /([\d,]+(?:\.\d+)?)\s*(characters?|chars?|words?|minutes?|mins?|seconds?|secs?)/,
  );
  if (!num) return null;
  const n = Number(num[1]!.replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = num[2]!;
  const chars = unit.startsWith("char")
    ? n
    : unit.startsWith("word")
      ? Math.round(n * 6)
      : unit.startsWith("min")
        ? Math.round(n * 60 * 15)
        : Math.round(n * 15);
  const stock = creditsFor("tts", chars);
  const own = creditsFor("cloned_tts", chars);
  return {
    text: `About ${chars.toLocaleString()} characters of speech: stock voice ${stock} credit${stock === 1 ? "" : "s"}, your copied/premium voice ${own} credits. AI script writing adds 2 credits. Nothing spent — this is just the maths. Want me to set it up? Tell me what to make.`,
  };
}

const MAKE_RE = /\b(make|create|write|generate|record|produce|build|draft|narrate|voice|do)\b/i;
const HOW_RE = /^(how|what|where|why|can i|do i|is it|tell me)\b/i;

function quotedText(question: string): string {
  const m = question.match(/["“]([^"”]{20,})["”]/) ?? question.match(/:\s*(.{40,})$/s);
  return m ? m[1]!.trim() : "";
}

let planSeq = 0;
function planId() {
  planSeq += 1;
  return `vera-plan-${Date.now().toString(36)}-${planSeq}`;
}

type Template = {
  kind: VeraPlanKind;
  title: string;
  tool: VeraRoute;
  voices: VeraStockVoice[];
  targetChars: number;
  steps: VeraPlanStep[];
};

const TEMPLATES: { match: RegExp; template: Template }[] = [
  {
    // Home hero outcomes (Phase 2): setup-only plans — the work happens in
    // the studio with its own exact estimate/approve gate, Vera never
    // touches the user's recording herself.
    match: /clean ?up (my|the|a) recording|cleanup plan|level it for podcast/i,
    template: {
      kind: "cleanup",
      title: "Clean up recording",
      tool: "/enhance",
      voices: ["Kore"],
      targetChars: 0,
      steps: [
        {
          type: "setup_studio",
          label:
            "Open Studio Sound — upload or record there, enhance free on your device, A/B before/after, download or save",
        },
      ],
    },
  },
  {
    match: /rough cut/i,
    template: {
      kind: "rough_cut",
      title: "Rough cut",
      tool: "/editor",
      voices: ["Kore"],
      targetChars: 0,
      steps: [
        {
          type: "setup_studio",
          label:
            "Open the Recording Editor — transcribe, review filler/retake cuts, tighten pauses, export the rough cut",
        },
      ],
    },
  },
  {
    match: /create clips|clips from (my|the) recording|social clips/i,
    template: {
      kind: "clips",
      title: "Create clips",
      tool: "/editor",
      voices: ["Kore"],
      targetChars: 0,
      steps: [
        {
          type: "setup_studio",
          label:
            "Open the Recording Editor — Social clips suggests moments from the transcript, then export captioned clips",
        },
      ],
    },
  },
  {
    match: /episode from (my|the) script|script to episode|make (me )?(an|a) episode/i,
    template: {
      kind: "episode",
      title: "Script to episode",
      tool: "/voice",
      voices: ["Kore"],
      targetChars: 1500,
      steps: [
        { type: "write_script", label: "Polish/write the episode script with AI" },
        { type: "save_script", label: "Save the script to My Library" },
        {
          type: "setup_studio",
          label: "Open Voice studio prefilled — check the exact speech estimate, then generate",
        },
      ],
    },
  },
  {
    match: /podcast (intro|outro|opening)|intro for (my|a|the) podcast/i,
    template: {
      kind: "podcast_intro",
      title: "Podcast intro",
      tool: "/voice",
      voices: ["Kore"],
      targetChars: 450,
      steps: [
        { type: "write_script", label: "Write the intro script with AI" },
        { type: "save_script", label: "Save the script to My Library" },
        { type: "generate_speech", label: "Generate the intro in a stock voice and save the clip" },
        { type: "setup_studio", label: "Open Voice studio prefilled if you want tweaks" },
      ],
    },
  },
  {
    match: /\b(ad|advert|commercial|promo)\b/i,
    template: {
      kind: "ad",
      title: "Product ad",
      tool: "/ad",
      voices: ["Puck"],
      targetChars: 450,
      steps: [
        { type: "write_script", label: "Write the ad script with AI" },
        { type: "save_script", label: "Save the script to My Library" },
        { type: "setup_studio", label: "Open the Ad studio prefilled with your product details" },
      ],
    },
  },
  {
    match: /dialogue|two (hosts|speakers|voices)|conversation scene|skit/i,
    template: {
      kind: "dialogue",
      title: "Multi-voice dialogue",
      tool: "/dialogue",
      voices: ["Kore", "Puck"],
      targetChars: 900,
      steps: [
        { type: "write_script", label: "Write speaker-tagged lines with AI" },
        { type: "save_script", label: "Save the script to My Library" },
        {
          type: "setup_dialogue",
          label: "Cast two stock voices and open Multi-voice ready to generate",
        },
      ],
    },
  },
  {
    match: /\bdub\b|translate.*(voice|video|recording)/i,
    template: {
      kind: "dub",
      title: "Dub / translate",
      tool: "/dubbing",
      voices: ["Kore"],
      targetChars: 0,
      steps: [
        {
          type: "setup_studio",
          label:
            "Open the Dubbing studio — transcribe, review the translation, then revoice it (priced there per stage)",
        },
      ],
    },
  },
  {
    match: /video|youtube|short|reel|tiktok/i,
    template: {
      kind: "video",
      title: "Narrated video",
      tool: "/video",
      voices: ["Kore"],
      targetChars: 900,
      steps: [
        { type: "write_script", label: "Write the narration script with AI" },
        { type: "save_script", label: "Save the script to My Library" },
        { type: "setup_studio", label: "Open Video Studio prefilled with the script" },
      ],
    },
  },
  {
    // Audiobooks / chapter batches belong in Batch Studio: Vera sets it up,
    // the exact per-chapter estimate and approval happen there — she never
    // generates a book in-panel.
    match: /audiobook|batch (generate|studio|of)|all (the )?chapters|whole book/i,
    template: {
      kind: "audiobook",
      title: "Audiobook in Batch Studio",
      tool: "/batch",
      voices: ["Kore"],
      targetChars: 0,
      steps: [
        {
          type: "setup_studio",
          label:
            "Open Batch Studio — paste/import your chapters, check the exact estimate, then approve the queue",
        },
      ],
    },
  },
  {
    match: /narrat|voice ?over|read (this|it|aloud)|say this/i,
    template: {
      kind: "narration",
      title: "Narration",
      tool: "/voice",
      voices: ["Kore"],
      targetChars: 900,
      steps: [
        { type: "write_script", label: "Write/polish the script with AI" },
        { type: "save_script", label: "Save the script to My Library" },
        { type: "generate_speech", label: "Generate speech in a stock voice and save the clip" },
        { type: "setup_studio", label: "Open Voice studio prefilled if you want tweaks" },
      ],
    },
  },
];

/**
 * Deterministic make-intent detection. Returns a validated plan for common
 * goals, "custom" marker via kind when it's clearly a make request with no
 * template, or null when it isn't a make request at all.
 */
export function planFromQuestion(question: string): VeraPlan | null {
  const q = question.trim();
  if (!q || HOW_RE.test(q) || !MAKE_RE.test(q)) return null;
  // Voice-design and emotion-tag direction are guidance, not make plans:
  // "find me a warm narrator voice", "make it whisper the last line".
  if (/\b(find|pick|choose|cast|design|recommend|suggest)\b[^.]*\bvoice\b/i.test(q)) return null;
  if (
    /\b(whisper|whispers|pause|excited|calm)\b[^.]*\b(last line|first line|ending|beginning)\b/i.test(
      q,
    )
  )
    return null;
  // Built-in sounds are guidance (free panel in Timeline), not make plans —
  // unless the goal itself is a make request like a podcast intro.
  if (
    /\b(sound effects?|sfx|music beds?|whoosh|applause|background music)\b/i.test(q) &&
    !/\b(podcast intro|intro for|ad for|narration|audiobook)\b/i.test(q)
  )
    return null;
  // Multicam switching is guidance (needs the user's own angle footage).
  if (
    /\b(multicam|multi-cam|camera angles?|angle [bc]|second camera|switch angles?)\b/i.test(q) &&
    !/\b(podcast intro|intro for|ad for|narration|audiobook)\b/i.test(q)
  )
    return null;
  // Timeline transitions are guidance (inspector control), not make plans.
  if (
    /\b(transitions?|cross ?fade|dip to (black|white)|fade between clips)\b/i.test(q) &&
    !/\b(podcast intro|intro for|ad for|narration|audiobook)\b/i.test(q)
  )
    return null;
  // Publish Kit is guidance/setup only — Vocalis never posts to platforms.
  if (
    /\b(publish kit|post (this|it|my video) (to|on) (youtube|tiktok|instagram)|upload (to|on) (youtube|tiktok|instagram)|thumbnail|hashtags|pinned comment)\b/i.test(
      q,
    )
  )
    return null;
  const userText = quotedText(q);
  const hit = TEMPLATES.find((t) => t.match.test(q));
  if (!hit) {
    // Clearly "make me something" but no template: caller may ask the AI for
    // a structured plan (signed-in) or fall back to guidance.
    if (!/\b(make|create|generate|produce)\b.*\b(me|a|an|my)\b/i.test(q)) return null;
    return applyRequestedDuration(
      {
        id: planId(),
        kind: "custom",
        title: "Your project",
        goal: q.slice(0, 300),
        brief: q.slice(0, 1000),
        tool: "/voice",
        voices: ["Kore"],
        scriptSource: userText ? "user" : "ai",
        scriptText: userText,
        targetChars: 600,
        targetSeconds: null,
        steps: [
          ...(userText
            ? []
            : [{ type: "write_script" as const, label: "Write the script with AI" }]),
          { type: "save_script", label: "Save the script to My Library" },
          { type: "setup_studio", label: "Open Voice studio prefilled" },
        ],
        estimateCredits: 0,
        estimateNote: "",
      },
      q,
    );
  }
  const t = hit.template;
  const steps = userText ? t.steps.filter((s) => s.type !== "write_script") : t.steps;
  const plan: VeraPlan = {
    id: planId(),
    kind: t.kind,
    title: t.title,
    goal: q.slice(0, 300),
    brief: q.slice(0, 1000),
    tool: t.tool,
    voices: t.voices,
    scriptSource: userText ? "user" : "ai",
    scriptText: userText,
    targetChars: t.targetChars,
    targetSeconds: null,
    steps,
    estimateCredits: 0,
    estimateNote: "",
  };
  // Too long for in-panel generation: drop the generate step, hand off.
  if (userText.length > VERA_SPEECH_MAX_CHARS)
    plan.steps = plan.steps.filter((s) => s.type !== "generate_speech");
  return applyRequestedDuration(plan, q);
}

/** Instruction for askClaude when a plan's write_script step runs. */
export function scriptInstruction(plan: VeraPlan): string {
  const target = plan.targetSeconds
    ? durationTarget(plan.targetSeconds)
    : {
        seconds: Math.round((plan.targetChars || 600) / VERA_CHARS_PER_SECOND),
        maxChars: plan.targetChars || 600,
        maxWords: Math.max(1, Math.floor((plan.targetChars || 600) / 6)),
      };
  const base =
    `Goal: ${plan.brief}. Write only the words to be spoken aloud. ` +
    `HARD LENGTH LIMIT: this must speak in about ${target.seconds} seconds. ` +
    `At ~${VERA_CHARS_PER_SECOND} characters/second (~${VERA_WORDS_PER_SECOND} words/second), ` +
    `write AT MOST ${target.maxWords} words and AT MOST ${target.maxChars} characters in total. ` +
    `Count your words before answering; shorter is better, never exceed the limit.`;
  if (plan.kind === "dialogue")
    return `${base} Format every line as "HOST: ..." or "GUEST: ..." alternating, short natural lines (speaker labels don't count toward the limit).`;
  if (plan.kind === "podcast_intro")
    return `${base} A punchy podcast intro: hook, show name if given, what listeners get, warm welcome — fit it all inside the word limit.`;
  if (plan.kind === "ad")
    return `${base} An ad that fits the limit: hook, benefit, price/offer if given, clear call to action.`;
  return base;
}

/* ---------- approval gate (single-use, edit invalidates) ---------- */

export type VeraApproval = { planId: string; fingerprint: string; used: boolean };

export function planFingerprint(plan: VeraPlan): string {
  const raw = JSON.stringify([
    plan.kind,
    plan.brief,
    plan.tool,
    plan.voices,
    plan.scriptSource,
    plan.scriptText,
    plan.targetSeconds,
    plan.targetChars,
    plan.steps.map((s) => s.type),
  ]);
  let h = 0;
  for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) | 0;
  return `${plan.id}:${h}`;
}

export function approvePlan(plan: VeraPlan): VeraApproval {
  return { planId: plan.id, fingerprint: planFingerprint(plan), used: false };
}

/**
 * The ONLY gate execution passes through. No approval, a used approval, an
 * edited plan (fingerprint mismatch), or a signed-out user all refuse.
 * Returns the consumed approval on success.
 */
export function consumeApproval(
  approval: VeraApproval | null,
  plan: VeraPlan,
  signedIn: boolean,
): VeraApproval | null {
  if (!signedIn || !approval || approval.used) return null;
  if (approval.planId !== plan.id || approval.fingerprint !== planFingerprint(plan)) return null;
  return { ...approval, used: true };
}

/* ---------- studio setup handoff (session only, never in URLs) ---------- */

export const veraSetupSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["voice", "dialogue", "timeline", "batch"]),
  script: z.string().max(60000),
  voice: z.enum(VERA_STOCK_VOICES).default("Kore"),
  cast: z.record(z.string().max(40), z.enum(VERA_STOCK_VOICES)).default({}),
});
export type VeraSetup = z.infer<typeof veraSetupSchema>;

export function veraSetupKey(userId: string) {
  return `vocalis:vera-setup:${userId}`;
}

export function readVeraSetup(raw: string | null, kind: VeraSetup["kind"]): VeraSetup | null {
  if (!raw) return null;
  try {
    const result = veraSetupSchema.safeParse(JSON.parse(raw));
    return result.success && result.data.kind === kind ? result.data : null;
  } catch {
    return null;
  }
}

/** System prompt for the signed-in structured-plan fallback (free-form goals). */
export function buildVeraPlanPrompt(): string {
  return [
    "You turn a Vocalis user's goal into ONE action plan as JSON only, no prose.",
    `Shape: {"kind": one of ${VERA_PLAN_KINDS.join("|")}, "title": short, "goal": short, "brief": the user's goal restated, "tool": one of /voice /dialogue /video /ad /editor /batch (audiobooks/chapter batches are setup-only; exact estimate happens in Batch Studio), "voices": 1-2 of ${VERA_STOCK_VOICES.join(" ")}, "scriptSource": "ai", "scriptText": "", "targetChars": 300-1200, "targetSeconds": requested duration in seconds or null, "steps": [{"type": one of ${VERA_STEP_TYPES.join("|")}, "label": short}]}`,
    `Rules: never include voice cloning; generate_speech only for short stock-voice narration/intro; dialogue/video/ad/dub are setup steps (generation happens in the studio); always include save_script when a script is written. If the goal names a duration (e.g. "10 second intro"), set targetSeconds and targetChars = seconds × ${VERA_CHARS_PER_SECOND} (10s = 150 chars, ~25 words). The user approves before anything spends — you never execute.`,
  ].join("\n");
}
