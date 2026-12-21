import { elevenSelection, type LibraryVoice } from "./voice-library";

/**
 * Voice design by description: "warm Canadian narrator, 40s, calm" ->
 * ranked real voices (8 stock + premium library) with reasons. This is
 * casting, not synthesis — every match is an existing voice the user can
 * preview and apply; nothing here claims a newly generated voice.
 */

export type StockVoiceProfile = {
  name: string;
  gender: "female" | "male";
  age: "young" | "middle" | "older";
  traits: string[];
  blurb: string;
};

export const STOCK_VOICE_PROFILES: StockVoiceProfile[] = [
  {
    name: "Kore",
    gender: "female",
    age: "middle",
    traits: ["firm", "clear", "narrator", "professional", "confident"],
    blurb: "Firm, clear narrator",
  },
  {
    name: "Puck",
    gender: "male",
    age: "young",
    traits: ["upbeat", "energetic", "cheerful", "friendly", "bright"],
    blurb: "Upbeat and friendly",
  },
  {
    name: "Charon",
    gender: "male",
    age: "middle",
    traits: ["informative", "deep", "serious", "authoritative", "narrator"],
    blurb: "Deep, informative",
  },
  {
    name: "Fenrir",
    gender: "male",
    age: "young",
    traits: ["excitable", "energetic", "bold", "dramatic"],
    blurb: "Excitable and bold",
  },
  {
    name: "Aoede",
    gender: "female",
    age: "young",
    traits: ["breezy", "warm", "friendly", "soft", "cheerful"],
    blurb: "Breezy and warm",
  },
  {
    name: "Leda",
    gender: "female",
    age: "young",
    traits: ["youthful", "bright", "cheerful", "energetic"],
    blurb: "Youthful and bright",
  },
  {
    name: "Orus",
    gender: "male",
    age: "middle",
    traits: ["firm", "deep", "calm", "authoritative", "narrator"],
    blurb: "Firm and calm",
  },
  {
    name: "Zephyr",
    gender: "female",
    age: "middle",
    traits: ["bright", "clear", "warm", "professional", "friendly"],
    blurb: "Bright and clear",
  },
];

export type VoiceBrief = {
  gender: "female" | "male" | null;
  age: "young" | "middle" | "older" | null;
  accent: string | null;
  traits: string[];
  useCase: string | null;
};

const TRAIT_WORDS = [
  "warm",
  "calm",
  "deep",
  "bright",
  "soft",
  "energetic",
  "serious",
  "friendly",
  "authoritative",
  "professional",
  "cheerful",
  "dramatic",
  "raspy",
  "smooth",
  "gentle",
  "confident",
  "upbeat",
  "soothing",
  "gravelly",
  "clear",
  "firm",
  "breezy",
  "youthful",
  "mature",
  "news",
  "documentary",
  "storyteller",
];
const ACCENTS = [
  "canadian",
  "american",
  "british",
  "australian",
  "irish",
  "scottish",
  "indian",
  "african",
  "southern",
  "new york",
  "french",
  "german",
  "spanish",
];
const USE_CASES: Record<string, string> = {
  narrator: "narration",
  narration: "narration",
  audiobook: "narration",
  podcast: "conversational",
  ad: "advertisement",
  commercial: "advertisement",
  character: "characters",
  news: "news",
  documentary: "narration",
  meditation: "meditation",
  explainer: "educational",
  tutorial: "educational",
};

/** Pull structured casting cues out of a free-text voice description. */
export function parseVoiceBrief(description: string): VoiceBrief {
  const q = ` ${description.toLowerCase().replace(/[^a-z0-9\s]/g, " ")} `;
  const has = (w: string) => q.includes(` ${w} `) || q.includes(` ${w}s `);
  const gender = /\b(female|woman|women|girl|lady|she|her)\b/.test(q)
    ? "female"
    : /\b(male|man|men|guy|boy|he|him)\b/.test(q)
      ? "male"
      : null;
  let age: VoiceBrief["age"] = null;
  const decade = q.match(/\b([2-9])0s\b/);
  if (decade) {
    const d = Number(decade[1]);
    age = d <= 3 ? "young" : d <= 5 ? "middle" : "older";
  } else if (/\b(young|youthful|teen|20s|twenties)\b/.test(q)) age = "young";
  else if (/\b(older|elderly|senior|grandma|grandpa|aged)\b/.test(q)) age = "older";
  else if (/\b(middle aged|mature|40s|50s|forties|fifties)\b/.test(q)) age = "middle";
  const accent = ACCENTS.find((a) => q.includes(a)) ?? null;
  const traits = TRAIT_WORDS.filter(has);
  const useCase = Object.entries(USE_CASES).find(([w]) => has(w))?.[1] ?? null;
  return { gender, age, accent, traits, useCase };
}

export type VoiceMatch = {
  /** Selection value for the studio: stock name or eleven:<id>. */
  selection: string;
  name: string;
  kind: "stock" | "premium";
  score: number;
  reasons: string[];
  previewUrl: string | null;
  /** Delivery style that fits the brief, applied with the voice. */
  style: string;
  blurb: string;
};

function styleFor(brief: VoiceBrief): string {
  if (brief.traits.includes("calm") || brief.traits.includes("soothing"))
    return "Say calmly and slowly";
  if (brief.traits.includes("energetic") || brief.traits.includes("upbeat"))
    return "Say with excitement";
  if (brief.traits.includes("warm") || brief.traits.includes("friendly")) return "Say warmly";
  if (brief.traits.includes("serious") || brief.traits.includes("authoritative"))
    return "Say like a news anchor";
  if (brief.traits.includes("soft") || brief.traits.includes("gentle")) return "Whisper";
  return "";
}

const AGE_LABEL: Record<string, string> = {
  young: "young",
  middle_aged: "middle",
  middle: "middle",
  old: "older",
  older: "older",
};

/**
 * Rank stock + premium voices against a description. Deterministic and
 * free: metadata scoring only, no AI spend. Reasons explain every point
 * so the user sees why a voice was cast.
 */
export function matchVoices(
  description: string,
  library: LibraryVoice[] = [],
  limit = 5,
): VoiceMatch[] {
  const brief = parseVoiceBrief(description);
  const style = styleFor(brief);
  const matches: VoiceMatch[] = [];

  for (const v of STOCK_VOICE_PROFILES) {
    let score = 0;
    const reasons: string[] = [];
    if (brief.gender && v.gender === brief.gender) {
      score += 3;
      reasons.push(`${v.gender} voice`);
    }
    if (brief.age && v.age === brief.age) {
      score += 2;
      reasons.push(`${v.age === "middle" ? "middle-aged" : v.age} sound`);
    }
    for (const t of brief.traits) {
      if (v.traits.includes(t)) {
        score += 2;
        reasons.push(t);
      }
    }
    if (brief.useCase === "narration" && v.traits.includes("narrator")) {
      score += 2;
      reasons.push("built for narration");
    }
    if (brief.accent) reasons.push(`stock voices are accent-neutral (no ${brief.accent} match)`);
    matches.push({
      selection: v.name,
      name: v.name,
      kind: "stock",
      score,
      reasons,
      previewUrl: null,
      style,
      blurb: v.blurb,
    });
  }

  for (const v of library) {
    let score = 0;
    const reasons: string[] = [];
    const labels = v.labels;
    if (brief.gender && labels["gender"]?.toLowerCase() === brief.gender) {
      score += 3;
      reasons.push(`${brief.gender} voice`);
    }
    const age = AGE_LABEL[(labels["age"] ?? "").toLowerCase()];
    if (brief.age && age === brief.age) {
      score += 2;
      reasons.push(`${brief.age === "middle" ? "middle-aged" : brief.age} sound`);
    }
    if (brief.accent && (labels["accent"] ?? "").toLowerCase().includes(brief.accent)) {
      score += 4;
      reasons.push(`${brief.accent} accent`);
    }
    const hay = [v.name, v.description, ...Object.values(labels)].join(" ").toLowerCase();
    for (const t of brief.traits) {
      if (hay.includes(t)) {
        score += 2;
        reasons.push(t);
      }
    }
    if (brief.useCase && (labels["use_case"] ?? "").toLowerCase().includes(brief.useCase)) {
      score += 2;
      reasons.push(`made for ${brief.useCase}`);
    }
    if (score <= 0) continue;
    matches.push({
      selection: elevenSelection(v.id),
      name: v.name,
      kind: "premium",
      score,
      reasons,
      previewUrl: v.previewUrl,
      style,
      blurb:
        [labels["gender"], labels["accent"], labels["age"], labels["use_case"]]
          .filter(Boolean)
          .join(" · ") || v.category,
    });
  }

  return matches.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
