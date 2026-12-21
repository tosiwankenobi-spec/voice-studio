import type { Delivery, Emotion } from "./take-delivery";

/**
 * Inline emotion/delivery tags for scripts, e.g.
 *   "[calm] Welcome back. [whispers] This part is a secret. [pause] [excited] Let's go!"
 *
 * Tags are direction, never speech: every TTS path strips/converts them
 * server-side before a provider sees the text, and they never count toward
 * spoken-character credits. Unknown short bracket tags ("[dramatic sigh]")
 * are stripped too, so stage directions are never read aloud by accident.
 * Long bracketed text (>3 words) is treated as script and kept.
 */

export type EmotionTag = {
  /** Canonical tag written into the script, e.g. "whispers". */
  tag: string;
  label: string;
  hint: string;
  /** Delivery emotion this tag selects (null = pace/pause only). */
  emotion: Emotion | null;
  pace?: Delivery["pace"];
  /** Silence inserted at this point, in seconds. */
  pauseSeconds?: number;
  /** Extra Gemini style direction beyond the delivery prompt. */
  prompt?: string;
};

export const EMOTION_TAGS: EmotionTag[] = [
  { tag: "whispers", label: "Whispers", hint: "Soft, close whisper", emotion: "whisper" },
  { tag: "excited", label: "Excited", hint: "Bright, upbeat energy", emotion: "excited" },
  { tag: "calm", label: "Calm", hint: "Slow and reassuring", emotion: "calm" },
  { tag: "serious", label: "Serious", hint: "Grave and measured", emotion: "serious" },
  { tag: "cheerful", label: "Cheerful", hint: "Happy and smiling", emotion: "cheerful" },
  { tag: "warm", label: "Warm", hint: "Kind and friendly", emotion: "warm" },
  { tag: "sad", label: "Sad", hint: "Quiet and sorrowful", emotion: "sad" },
  { tag: "angry", label: "Angry", hint: "Sharp and heated", emotion: "angry" },
  { tag: "soft", label: "Soft", hint: "Gentle, low volume", emotion: "soft" },
  {
    tag: "energetic",
    label: "Energetic",
    hint: "Fast, punchy, lively",
    emotion: "energetic",
    pace: "faster",
  },
  { tag: "slow", label: "Slow", hint: "Slower pace", emotion: null, pace: "slower" },
  { tag: "fast", label: "Fast", hint: "Brisker pace", emotion: null, pace: "faster" },
  { tag: "pause", label: "Pause", hint: "Short silence (0.7s)", emotion: null, pauseSeconds: 0.7 },
  {
    tag: "long pause",
    label: "Long pause",
    hint: "Longer silence (1.5s)",
    emotion: null,
    pauseSeconds: 1.5,
  },
  {
    tag: "natural",
    label: "Natural",
    hint: "Back to normal delivery",
    emotion: "natural",
    pace: "normal",
  },
];

const ALIASES: Record<string, string> = {
  whisper: "whispers",
  whispering: "whispers",
  whispered: "whispers",
  excitement: "excited",
  happy: "cheerful",
  cheerfully: "cheerful",
  warmly: "warm",
  sadly: "sad",
  sorrowful: "sad",
  angrily: "angry",
  softly: "soft",
  gentle: "soft",
  gently: "soft",
  energy: "energetic",
  slower: "slow",
  slowly: "slow",
  faster: "fast",
  quickly: "fast",
  normal: "natural",
  reset: "natural",
  beat: "pause",
  "short pause": "pause",
};

const BY_TAG = new Map(EMOTION_TAGS.map((t) => [t.tag, t]));

/** Canonical tag for a bracket's contents, or null if it isn't a known tag. */
export function emotionTagOf(raw: string): EmotionTag | null {
  const key = raw.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
  return BY_TAG.get(ALIASES[key] ?? key) ?? null;
}

export const isEmotionTagName = (raw: string) => emotionTagOf(raw) !== null;

/** Hard cap so tag spam can't blow up provider calls: segments per generation. */
export const MAX_TAG_SEGMENTS = 24;

export type TaggedSegment = {
  /** Spoken text only — tags already removed. Empty for pure pauses. */
  text: string;
  /** Tags active for this segment, in order applied. */
  tags: EmotionTag[];
  /** Silence to insert before this segment, in seconds. */
  pauseBefore: number;
};

// A bracket group counts as a tag when it is short (<=3 words, <=30 chars)
// and contains only letters/spaces/hyphens. Anything longer is script text.
const TAG_RE = /\[{1,2}\s*([A-Za-z][A-Za-z -]{0,28}?)\s*\]{1,2}/g;

function isTagLike(inner: string): boolean {
  const words = inner.trim().split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 3 && inner.trim().length <= 30;
}

/**
 * Split a script into delivery segments. A tag applies to the text after it
 * until the next tag; [natural] resets emotion/pace. Unknown short tags are
 * stripped (never spoken) without changing delivery. Throws when the script
 * would need more than MAX_TAG_SEGMENTS provider segments.
 */
export function parseTaggedScript(script: string): TaggedSegment[] {
  const segments: TaggedSegment[] = [];
  let active: EmotionTag[] = [];
  let pendingPause = 0;
  let last = 0;

  const push = (rawText: string) => {
    const text = rawText.replace(/\s+/g, " ").trim();
    if (!text) return;
    const prev = segments[segments.length - 1];
    // Merge with the previous segment when delivery is identical and no
    // pause separates them (keeps provider calls down).
    if (
      prev &&
      pendingPause === 0 &&
      prev.tags.map((t) => t.tag).join("|") === active.map((t) => t.tag).join("|")
    ) {
      prev.text = `${prev.text} ${text}`;
      return;
    }
    segments.push({ text, tags: [...active], pauseBefore: pendingPause });
    pendingPause = 0;
  };

  for (const m of script.matchAll(TAG_RE)) {
    const inner = m[1] ?? "";
    if (!isTagLike(inner)) continue; // long bracketed text stays in the script
    push(script.slice(last, m.index));
    last = m.index + m[0].length;
    const tag = emotionTagOf(inner);
    if (!tag) continue; // unknown stage direction: stripped, delivery unchanged
    if (tag.pauseSeconds) {
      pendingPause = Math.min(3, pendingPause + tag.pauseSeconds);
      continue;
    }
    if (tag.tag === "natural") {
      active = [];
      continue;
    }
    // One emotion + one pace at a time: a new tag replaces its own kind.
    active = active.filter(
      (t) => !(tag.emotion && t.emotion) && !(tag.pace && t.pace && !t.emotion),
    );
    active.push(tag);
  }
  push(script.slice(last));

  if (segments.length > MAX_TAG_SEGMENTS)
    throw new Error(
      `Too many emotion tags — keep it to ${MAX_TAG_SEGMENTS} directed sections or fewer.`,
    );
  // A trailing pause has nothing after it; drop it rather than pad the clip.
  return segments;
}

/** The words that will actually be spoken, tags removed. */
export function spokenText(script: string): string {
  return parseTaggedScript(script)
    .map((s) => s.text)
    .join(" ")
    .trim();
}

/** Characters that count toward speech credits — tags never count. */
export function spokenChars(script: string): number {
  return spokenText(script).length;
}

export function hasEmotionTags(script: string): boolean {
  for (const m of script.matchAll(TAG_RE)) {
    if (isTagLike(m[1] ?? "") && emotionTagOf(m[1] ?? "")) return true;
  }
  return false;
}

/** Merge a segment's tags over the caller's base delivery settings. */
export function segmentDelivery(base: Delivery | null, segment: TaggedSegment): Delivery | null {
  if (!segment.tags.length) return base;
  const out: Delivery = base
    ? { ...base }
    : { pace: "normal", emotion: "natural", emphasis: "", pause: 0 };
  for (const tag of segment.tags) {
    if (tag.emotion) out.emotion = tag.emotion;
    if (tag.pace) out.pace = tag.pace;
  }
  return out;
}

/**
 * Raw script slice for the free first-line preview: keeps leading tags so
 * the preview demonstrates the direction, caps spoken characters.
 */
export function previewSlice(script: string, maxSpokenChars: number): string {
  const segments = parseTaggedScript(script);
  if (!segments.length) return "";
  const first = segments[0]!;
  const sentence = first.text.match(/^[^.!?]+[.!?]?/)?.[0]?.trim() ?? first.text;
  const spoken = sentence.slice(0, maxSpokenChars);
  const tags = first.tags.map((t) => `[${t.tag}]`).join(" ");
  return tags ? `${tags} ${spoken}` : spoken;
}
