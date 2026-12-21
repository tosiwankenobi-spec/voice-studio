import {
  buildCues,
  estimateWordTimes,
  type CaptionStyle,
  type Cue,
  type TimedWord,
} from "./captions";

/**
 * Styled captions for Timeline Studio — pure look/layout/timing maths shared
 * by the preview overlay and the burned-in export so what you scrub is what
 * you ship. Settings live in the timeline draft JSON (no migration); old
 * drafts without them parse to the Minimal look, closest to the previous
 * subtitle rendering.
 *
 * Word timing honesty: caption clips only carry real word timings when a
 * transcription/alignment supplied them (`words` on the clip). Otherwise
 * words are distributed proportionally over the clip and the UI labels the
 * timing "estimated" — karaoke highlight then tracks the estimate, never a
 * claimed word-accurate sync.
 */

export type CaptionLookId = "karaoke" | "bold-pop" | "minimal" | "boxed";
export type CaptionPosition = "top" | "centre" | "bottom";

export type CaptionLookSettings = {
  look: CaptionLookId;
  /** Font size multiplier, 0.7–1.6. */
  scale: number;
  position: CaptionPosition;
  /** Text colour, #rrggbb. */
  color: string;
  /** Karaoke active-word colour, #rrggbb. */
  highlight: string;
  /** Background pill behind the caption. */
  background: boolean;
  /** Burn captions into preview/export (legacy "No captions" maps here). */
  enabled: boolean;
};

export const CAPTION_LOOKS: { id: CaptionLookId; label: string; hint: string }[] = [
  { id: "karaoke", label: "Karaoke", hint: "Word-by-word highlight as it's spoken" },
  { id: "bold-pop", label: "Bold Pop", hint: "Big centred phrase chunks, Shorts-style" },
  { id: "minimal", label: "Minimal", hint: "Clean lower-third subtitles" },
  { id: "boxed", label: "Boxed", hint: "Text on a solid background pill" },
];

export function captionLookPreset(look: CaptionLookId): CaptionLookSettings {
  switch (look) {
    case "karaoke":
      return {
        look,
        scale: 1,
        position: "bottom",
        color: "#ffffff",
        highlight: "#ffd60a",
        background: false,
        enabled: true,
      };
    case "bold-pop":
      return {
        look,
        scale: 1,
        position: "centre",
        color: "#ffffff",
        highlight: "#ffd60a",
        background: false,
        enabled: true,
      };
    case "boxed":
      return {
        look,
        scale: 1,
        position: "bottom",
        color: "#ffffff",
        highlight: "#ffd60a",
        background: true,
        enabled: true,
      };
    case "minimal":
      // Clean lower-third: no pill, smaller than Boxed so the two presets
      // are visibly different at a glance (they once shared pill + size).
      return {
        look,
        scale: 0.85,
        position: "bottom",
        color: "#ffffff",
        highlight: "#ffd60a",
        background: false,
        enabled: true,
      };
  }
}

/** Look used for drafts saved before styled captions existed. */
export const DEFAULT_CAPTION_LOOK: CaptionLookSettings = captionLookPreset("minimal");
/** Look new projects start with — the Shorts/TikTok karaoke treatment. */
export const NEW_PROJECT_CAPTION_LOOK: CaptionLookSettings = captionLookPreset("karaoke");

const HEX = /^#[0-9a-fA-F]{6}$/;
const clampScale = (n: number) => Math.max(0.7, Math.min(1.6, Math.round(n * 100) / 100));

/** Validate/normalise stored caption-look settings; junk falls back per-field. */
export function parseCaptionLook(raw: unknown): CaptionLookSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CAPTION_LOOK };
  const r = raw as Partial<CaptionLookSettings>;
  const look = CAPTION_LOOKS.some((l) => l.id === r.look)
    ? (r.look as CaptionLookId)
    : DEFAULT_CAPTION_LOOK.look;
  const base = captionLookPreset(look);
  return {
    look,
    scale: typeof r.scale === "number" && isFinite(r.scale) ? clampScale(r.scale) : base.scale,
    position:
      r.position === "top" || r.position === "centre" || r.position === "bottom"
        ? r.position
        : base.position,
    color: typeof r.color === "string" && HEX.test(r.color) ? r.color.toLowerCase() : base.color,
    highlight:
      typeof r.highlight === "string" && HEX.test(r.highlight)
        ? r.highlight.toLowerCase()
        : base.highlight,
    background: typeof r.background === "boolean" ? r.background : base.background,
    enabled: typeof r.enabled === "boolean" ? r.enabled : base.enabled,
  };
}

/**
 * The Caption style panel is the single source of truth for Timeline
 * export: burned-caption options derive ONLY from the panel look, never
 * from the legacy export dropdown (which Timeline no longer shows).
 * Legacy "No captions" maps to enabled:false.
 */
export function captionExportOptions(settings: CaptionLookSettings): {
  captions: CaptionStyle;
  captionLook: CaptionLookSettings | undefined;
} {
  if (!settings.enabled) return { captions: "none", captionLook: undefined };
  return { captions: chunkStyleForLook(settings.look), captionLook: settings };
}

/** Cue-chunking style each look uses (word counts per on-screen cue). */
export function chunkStyleForLook(look: CaptionLookId): CaptionStyle {
  switch (look) {
    case "karaoke":
      return "karaoke";
    case "bold-pop":
      return "bold";
    case "boxed":
    case "minimal":
      return "subtitle";
  }
}

export type CaptionLayout = {
  /** Caption block centre, fraction of frame height. */
  y: number;
  /** Font size as a fraction of min(frame W, H), before user scale. */
  fontFraction: number;
  /** Max text width, fraction of frame width (side safe margins). */
  maxWidthFraction: number;
  weight: number;
  uppercase: boolean;
  maxLines: number;
};

/**
 * Safe-zone layout per aspect. 9:16 bottom captions sit at 70% height —
 * above the TikTok/Reels/Shorts caption + action-rail UI that covers the
 * bottom ~20% — and top captions clear the title zone. 16:9/1:1 keep
 * broadcast-style lower thirds.
 */
export function captionLayout(settings: CaptionLookSettings, W: number, H: number): CaptionLayout {
  const vertical = H > W;
  const square = W === H;
  const y =
    settings.position === "centre"
      ? 0.5
      : settings.position === "top"
        ? vertical
          ? 0.16
          : 0.13
        : vertical
          ? 0.7
          : square
            ? 0.82
            : 0.86;
  const fontFraction =
    settings.look === "bold-pop"
      ? 0.1
      : settings.look === "karaoke"
        ? 0.065
        : settings.look === "boxed"
          ? 0.055
          : 0.045;
  return {
    y,
    fontFraction: fontFraction * clampScale(settings.scale),
    maxWidthFraction: vertical ? 0.86 : 0.9,
    weight: settings.look === "minimal" ? 600 : 800,
    uppercase: settings.look === "bold-pop",
    maxLines: settings.look === "karaoke" || settings.look === "bold-pop" ? 1 : 2,
  };
}

/** Index of the word being spoken at t (last word whose start has passed), or -1. */
export function activeWordIndex(words: readonly TimedWord[], t: number): number {
  let active = -1;
  for (let i = 0; i < words.length; i++) {
    if (t >= words[i]!.s) active = i;
    else break;
  }
  return active;
}

export type CaptionFrame = {
  cue: Cue;
  /** Active word within cue.words at the playhead, or -1 before the first. */
  activeIndex: number;
  /** True when word times were distributed, not measured. */
  estimated: boolean;
};

/**
 * Caption frame for one caption clip at timeline time t. Real `words`
 * (relative to clip start) win; otherwise words distribute proportionally
 * over the clip duration and the frame is flagged estimated. Emotion tags
 * never reach caption text (estimateWordTimes strips them; real words are
 * stored tag-free).
 */
export function captionFrameAt(
  clip: {
    text?: string | undefined;
    start: number;
    duration: number;
    words?: readonly TimedWord[] | undefined;
  },
  t: number,
  settings: CaptionLookSettings,
): CaptionFrame | null {
  if (!settings.enabled) return null;
  if (t < clip.start || t >= clip.start + clip.duration) return null;
  const real = clip.words?.length ? clip.words : null;
  const words = real
    ? real.map((w) => ({ ...w, s: w.s + clip.start, e: w.e + clip.start }))
    : estimateWordTimes(clip.text ?? "", clip.duration, clip.start);
  if (!words.length) return null;
  const cues = buildCues(words, chunkStyleForLook(settings.look));
  const cue =
    cues.find((c) => t >= c.s && t < c.e) ?? [...cues].reverse().find((c) => t >= c.s) ?? cues[0]!;
  return { cue, activeIndex: activeWordIndex(cue.words, t), estimated: !real };
}

/** Validate stored per-clip word timings (relative to clip start). */
export function parseClipWords(raw: unknown, duration: number): TimedWord[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  const words: TimedWord[] = [];
  for (const item of raw.slice(0, 500)) {
    if (!item || typeof item !== "object") return undefined;
    const w = item as Partial<TimedWord>;
    if (
      typeof w.w !== "string" ||
      !w.w.trim() ||
      typeof w.s !== "number" ||
      typeof w.e !== "number" ||
      !isFinite(w.s) ||
      !isFinite(w.e) ||
      w.s < 0 ||
      w.e < w.s ||
      w.s > duration + 1
    )
      return undefined;
    words.push({ w: w.w.slice(0, 60), s: w.s, e: Math.min(w.e, duration) });
  }
  return words.length ? words : undefined;
}
