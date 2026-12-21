import { z } from "zod";
import { creditsFor, speechUnits } from "./costs";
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
  "narration",
  "dialogue",
  "video",
  "dub",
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
  return withEstimate(plan);
}

/** Exact estimate from costs.ts: AI writing is 1 credit; stock speech is per character. */
export function estimatePlanCredits(plan: Pick<VeraPlan, "steps" | "scriptText" | "targetChars">): {
  credits: number;
  note: string;
} {
  let credits = 0;
  const parts: string[] = [];
  if (plan.steps.some((s) => s.type === "write_script")) {
    credits += creditsFor("claude", 1);
    parts.push("AI script writing 1 credit");
  }
  if (plan.steps.some((s) => s.type === "generate_speech")) {
    const chars = plan.scriptText.trim()
      ? speechUnits(plan.scriptText.trim())
      : Math.min(plan.targetChars || 600, VERA_SPEECH_MAX_CHARS);
    const speech = creditsFor("tts", chars);
    credits += speech;
    parts.push(
      plan.scriptText.trim()
        ? `stock-voice speech for ${chars.toLocaleString()} characters ${speech} credit${speech === 1 ? "" : "s"}`
        : `stock-voice speech ≈${speech} credit${speech === 1 ? "" : "s"} (script length estimated)`,
    );
  }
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
    text: `About ${chars.toLocaleString()} characters of speech: stock voice ${stock} credit${stock === 1 ? "" : "s"}, your copied/premium voice ${own} credits. AI script writing adds 1 credit. Nothing spent — this is just the maths. Want me to set it up? Tell me what to make.`,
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
      tool: "/editor",
      voices: ["Kore"],
      targetChars: 0,
      steps: [
        {
          type: "setup_studio",
          label: "Open the Recording Editor — upload, review the translation, then speak it",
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
    match: /narrat|voice ?over|audiobook|read (this|it|aloud)|say this/i,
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
  const userText = quotedText(q);
  const hit = TEMPLATES.find((t) => t.match.test(q));
  if (!hit) {
    // Clearly "make me something" but no template: caller may ask the AI for
    // a structured plan (signed-in) or fall back to guidance.
    if (!/\b(make|create|generate|produce)\b.*\b(me|a|an|my)\b/i.test(q)) return null;
    return withEstimate({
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
      steps: [
        ...(userText ? [] : [{ type: "write_script" as const, label: "Write the script with AI" }]),
        { type: "save_script", label: "Save the script to My Library" },
        { type: "setup_studio", label: "Open Voice studio prefilled" },
      ],
      estimateCredits: 0,
      estimateNote: "",
    });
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
    steps,
    estimateCredits: 0,
    estimateNote: "",
  };
  // Too long for in-panel generation: drop the generate step, hand off.
  if (userText.length > VERA_SPEECH_MAX_CHARS)
    plan.steps = plan.steps.filter((s) => s.type !== "generate_speech");
  return withEstimate(plan);
}

/** Instruction for askClaude when a plan's write_script step runs. */
export function scriptInstruction(plan: VeraPlan): string {
  const base = `Goal: ${plan.brief}. Write only the words to be spoken aloud, about ${plan.targetChars || 600} characters.`;
  if (plan.kind === "dialogue")
    return `${base} Format every line as "HOST: ..." or "GUEST: ..." alternating, short natural lines.`;
  if (plan.kind === "podcast_intro")
    return `${base} A punchy podcast intro: hook, show name if given, what listeners get, warm welcome.`;
  if (plan.kind === "ad")
    return `${base} A 30-second ad: hook, benefit, price/offer if given, clear call to action.`;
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
  kind: z.enum(["voice", "dialogue"]),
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
    `Shape: {"kind": one of ${VERA_PLAN_KINDS.join("|")}, "title": short, "goal": short, "brief": the user's goal restated, "tool": one of /voice /dialogue /video /ad /editor, "voices": 1-2 of ${VERA_STOCK_VOICES.join(" ")}, "scriptSource": "ai", "scriptText": "", "targetChars": 300-1200, "steps": [{"type": one of ${VERA_STEP_TYPES.join("|")}, "label": short}]}`,
    "Rules: never include voice cloning; generate_speech only for short stock-voice narration/intro; dialogue/video/ad/dub are setup steps (generation happens in the studio); always include save_script when a script is written. The user approves before anything spends — you never execute.",
  ].join("\n");
}
