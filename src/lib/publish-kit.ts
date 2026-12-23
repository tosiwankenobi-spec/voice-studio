/**
 * Publish Kit — pure logic, no I/O.
 *
 * Prepares everything a creator pastes into YouTube / TikTok / Instagram:
 * title options, description/caption, hashtags, pinned comment, chapters,
 * an honest AI-disclosure line, a per-platform checklist and a downloadable
 * package. It does NOT post anywhere: there is no OAuth/platform posting
 * here, and the UI says so plainly — the kit prepares, the user posts.
 *
 * Platform limits below are guidance from each platform's public creator
 * docs as of 2026-12; platforms change them, so the UI labels them
 * "guidance" and validation warns rather than blocks.
 */

export type PublishPlatform = "youtube" | "tiktok" | "instagram";

export type PlatformRules = {
  id: PublishPlatform;
  label: string;
  /** Title field limit (YouTube) — TikTok/Instagram use the caption. */
  titleMax: number | null;
  /** Description/caption limit. */
  captionMax: number;
  /** Recommended hashtag ceiling (guidance, not a hard platform cap). */
  hashtagsRecommended: number;
  /** Where the clickable link goes. */
  linkHint: string;
  /** Platform's own AI-content disclosure control, in plain words. */
  disclosureControl: string;
};

export const PLATFORM_RULES: Record<PublishPlatform, PlatformRules> = {
  youtube: {
    id: "youtube",
    label: "YouTube",
    titleMax: 100,
    captionMax: 5000,
    hashtagsRecommended: 15,
    linkHint: "Links are clickable in the description.",
    disclosureControl:
      "In YouTube Studio upload, answer Yes to “Altered content” when the video contains realistic AI-generated voice or imagery.",
  },
  tiktok: {
    id: "tiktok",
    label: "TikTok",
    titleMax: null,
    captionMax: 2200,
    hashtagsRecommended: 8,
    linkHint: "Caption links aren't clickable — put the link in your profile bio.",
    disclosureControl: "Turn on TikTok's “AI-generated content” label in the posting options.",
  },
  instagram: {
    id: "instagram",
    label: "Instagram",
    titleMax: null,
    captionMax: 2200,
    hashtagsRecommended: 30,
    linkHint: "Caption links aren't clickable — put the link in your profile bio.",
    disclosureControl: "Turn on Instagram's “AI label” in Advanced settings when posting.",
  },
};

export type PublishInput = {
  topic: string;
  script: string;
  link: string;
  /** True when voice/imagery is AI-generated (Vocalis default). */
  aiGenerated: boolean;
  /** Optional chapter lines, one per line: "0:00 Intro". */
  chaptersText: string;
};

export type Chapter = { at: string; seconds: number; label: string };

/** Parse "0:00 Intro" / "1:23:45 Deep dive" lines; junk lines are dropped. */
export function parseChapters(text: string): Chapter[] {
  const out: Chapter[] = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    out.push({ at: formatTimestamp(seconds), seconds, label: m[4]!.slice(0, 120) });
  }
  return out.sort((a, b) => a.seconds - b.seconds);
}

export function formatTimestamp(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

function cleanTopic(topic: string): string {
  return String(topic ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?]+$/, "");
}

function sentenceCase(text: string): string {
  const t = cleanTopic(text);
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

/**
 * Five free, template-based title options from the topic. Deterministic —
 * no AI, no credits. Each is trimmed to the YouTube 100-char guidance.
 */
export function titleOptions(topic: string): string[] {
  const t = cleanTopic(topic);
  if (!t) return [];
  const lower = t.charAt(0).toLowerCase() + t.slice(1);
  const raw = [
    sentenceCase(t),
    `How ${lower} actually works`,
    `${sentenceCase(t)} — the honest walkthrough`,
    `I tried ${lower} (here's what happened)`,
    `${sentenceCase(t)}: what nobody tells you`,
  ];
  const seen = new Set<string>();
  return raw
    .map((title) => (title.length > 100 ? `${title.slice(0, 97).trimEnd()}…` : title))
    .filter((title) => {
      const key = title.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Keyword hashtags from the topic + script head; deduped, capped. */
export function hashtagsFor(input: PublishInput, platform: PublishPlatform): string[] {
  const words = `${input.topic} ${input.script.slice(0, 400)}`
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
  const tags: string[] = [];
  const topicTag = cleanTopic(input.topic)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
  if (topicTag.length >= 4) tags.push(`#${topicTag}`);
  for (const w of words) {
    const tag = `#${w.replace(/-/g, "")}`;
    if (!tags.includes(tag)) tags.push(tag);
    if (tags.length >= PLATFORM_RULES[platform].hashtagsRecommended) break;
  }
  return tags.slice(0, PLATFORM_RULES[platform].hashtagsRecommended);
}

const STOPWORDS = new Set([
  "this",
  "that",
  "with",
  "from",
  "your",
  "youre",
  "what",
  "when",
  "where",
  "which",
  "about",
  "there",
  "their",
  "will",
  "would",
  "have",
  "hasnt",
  "been",
  "were",
  "they",
  "them",
  "then",
  "than",
  "into",
  "over",
  "under",
  "just",
  "like",
  "make",
  "made",
  "using",
  "used",
  "voice",
  "video",
]);

/**
 * The honest AI-disclosure line included in every package when the content
 * is AI-generated. Platform-appropriate wording; never omitted silently.
 */
export function disclosureLine(platform: PublishPlatform, aiGenerated: boolean): string {
  if (!aiGenerated) return "";
  switch (platform) {
    case "youtube":
      return "Disclosure: the narration in this video is AI-generated (made with Vocalis).";
    case "tiktok":
      return "AI-generated voice — labelled with TikTok's AI-generated content tag.";
    case "instagram":
      return "AI-generated voice — labelled with Instagram's AI label.";
  }
}

export type PublishPackage = {
  platform: PublishPlatform;
  titles: string[];
  description: string;
  hashtags: string[];
  pinnedComment: string;
  disclosure: string;
  chapters: Chapter[];
  checklist: string[];
  warnings: string[];
};

export function buildPackage(input: PublishInput, platform: PublishPlatform): PublishPackage {
  const rules = PLATFORM_RULES[platform];
  const titles = titleOptions(input.topic);
  const chapters = parseChapters(input.chaptersText);
  const hashtags = hashtagsFor(input, platform);
  const disclosure = disclosureLine(platform, input.aiGenerated);
  const link = input.link.trim() || "[your link here]";

  const hook = input.script.replace(/\s+/g, " ").trim().slice(0, 280);
  const parts: string[] = [];
  if (hook) parts.push(hook);
  if (platform === "youtube" && chapters.length >= 3) {
    parts.push(["Chapters:", ...chapters.map((c) => `${c.at} ${c.label}`)].join("\n"));
  }
  parts.push(platform === "youtube" ? `More here: ${link}` : `Link in bio: ${link}`);
  if (disclosure) parts.push(disclosure);
  if (hashtags.length) parts.push(hashtags.join(" "));
  const description = parts.join("\n\n");

  const pinnedComment = input.aiGenerated
    ? `Thanks for watching! The voice here is AI-generated with Vocalis — questions about how it was made? Ask below. ${link}`
    : `Thanks for watching! Questions? Ask below. ${link}`;

  const warnings: string[] = [];
  if (rules.titleMax && titles.some((t) => t.length > rules.titleMax!)) {
    warnings.push(`A title is over YouTube's ${rules.titleMax}-character guidance.`);
  }
  if (description.length > rules.captionMax) {
    warnings.push(
      `Description/caption is ${description.length.toLocaleString()} characters — over ${rules.label}'s ${rules.captionMax.toLocaleString()} guidance. Trim before posting.`,
    );
  }
  if (!input.topic.trim()) warnings.push("Add a topic so titles and hashtags can be generated.");
  if (!input.link.trim())
    warnings.push("No link set — the package uses a [your link here] placeholder.");

  const checklist = [
    "Video file exported (captions burned in, or SRT ready to attach)",
    platform === "youtube"
      ? "Title pasted (under 100 characters reads best)"
      : "Caption pasted, hook in the first line",
    rules.linkHint,
    ...(input.aiGenerated
      ? [`AI disclosure set — ${rules.disclosureControl}`]
      : ["No AI disclosure needed (you marked this not AI-generated)"]),
    ...(platform === "youtube"
      ? ["Audience set: “Not made for kids” unless it truly is for kids", "Thumbnail uploaded"]
      : ["Cover/thumbnail frame chosen"]),
    "Pinned comment posted after publishing",
    "Watch the first 10 seconds back before sharing the link",
  ];

  return {
    platform,
    titles,
    description,
    hashtags,
    pinnedComment,
    disclosure,
    chapters,
    checklist,
    warnings,
  };
}

/** Downloadable plain-text package — everything, labelled, copy-ready. */
export function packageText(pkg: PublishPackage, topic: string): string {
  const rules = PLATFORM_RULES[pkg.platform];
  const lines = [
    `PUBLISH PACKAGE — ${rules.label}`,
    `Topic: ${topic.trim() || "(untitled)"}`,
    "Prepared by Vocalis Publish Kit. This file does not post anything — you paste it into the platform yourself.",
    "",
    "TITLE OPTIONS (pick one):",
    ...pkg.titles.map((t, i) => `${i + 1}. ${t}`),
    "",
    pkg.platform === "youtube" ? "DESCRIPTION:" : "CAPTION:",
    pkg.description,
    "",
    "HASHTAGS:",
    pkg.hashtags.join(" ") || "(none)",
    "",
    "PINNED COMMENT:",
    pkg.pinnedComment,
  ];
  if (pkg.chapters.length) {
    lines.push("", "CHAPTERS:", ...pkg.chapters.map((c) => `${c.at} ${c.label}`));
  }
  lines.push("", "CHECKLIST:", ...pkg.checklist.map((c) => `[ ] ${c}`));
  if (pkg.warnings.length) {
    lines.push("", "WARNINGS:", ...pkg.warnings.map((w) => `- ${w}`));
  }
  return lines.join("\n");
}

/** SRT from chapter/caption cues when the user supplied timed lines. */
export function chaptersToSrt(chapters: Chapter[], endSeconds?: number): string {
  return chapters
    .map((c, i) => {
      const next = chapters[i + 1]?.seconds ?? endSeconds ?? c.seconds + 5;
      const end = Math.max(next, c.seconds + 1);
      return `${i + 1}\n${srtTime(c.seconds)} --> ${srtTime(end)}\n${c.label}\n`;
    })
    .join("\n");
}

function srtTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)},000`;
}

/* ---------------- thumbnail layout maths ---------------- */

export type ThumbFormat = "16:9" | "9:16";

export const THUMB_SIZES: Record<ThumbFormat, { width: number; height: number }> = {
  "16:9": { width: 1280, height: 720 },
  "9:16": { width: 1080, height: 1920 },
};

/**
 * Safe zone for thumbnail text: keeps words clear of platform UI
 * (duration badge bottom-right on YouTube, caption/actions on vertical).
 */
export function thumbSafeZone(format: ThumbFormat): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const { width, height } = THUMB_SIZES[format];
  if (format === "16:9") {
    return { x: 64, y: 56, width: width - 128, height: height - 180 };
  }
  return { x: 72, y: 260, width: width - 220, height: height - 760 };
}

/** Wrap thumbnail text (3–5 words ideal) into lines of at most `perLine`. */
export function thumbLines(text: string, perLine = 2): string[] {
  const words = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, 8);
  const lines: string[] = [];
  for (let i = 0; i < words.length; i += perLine) {
    lines.push(words.slice(i, i + perLine).join(" "));
  }
  return lines;
}

export interface ThumbRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Reserved top-right logo corner. The logo is drawn contain-fit inside
 * this rect and thumbnail text never underlaps it.
 */
export function thumbLogoRect(format: ThumbFormat): ThumbRect {
  const { width } = THUMB_SIZES[format];
  return format === "9:16"
    ? { x: width - 48 - 180, y: 48, width: 180, height: 130 }
    : { x: width - 48 - 220, y: 48, width: 220, height: 150 };
}

export interface ThumbLine {
  text: string;
  x: number;
  y: number;
  /** Measured width at the layout font size. */
  width: number;
  /** Width this line was allowed (logo-aware). */
  maxWidth: number;
}

export interface ThumbLayout {
  size: number;
  lineHeight: number;
  lines: ThumbLine[];
  block: ThumbRect;
  zone: ThumbRect;
  logo: ThumbRect;
}

/** Conservative caps-width estimator when no canvas measure is available. */
export function estimateThumbTextWidth(text: string, size: number): number {
  return text.length * size * 0.78;
}

const LOGO_GAP = 28;

/**
 * Measured thumbnail text layout. Wraps by real measured width (the caller
 * passes canvas measureText; tests pass a conservative estimator), shrinks
 * the font until every line fits its logo-aware allowed width and the block
 * fits the safe zone height. Lines whose vertical span reaches the reserved
 * logo corner get a reduced width ending LOGO_GAP before it, so text can
 * never run under the logo or to the canvas edge. A single word longer than
 * the allowed width at the minimum size is hard-split rather than clipped.
 */
export function thumbLayout(
  text: string,
  format: ThumbFormat,
  measure: (text: string, size: number) => number = estimateThumbTextWidth,
): ThumbLayout {
  const zone = thumbSafeZone(format);
  const logo = thumbLogoRect(format);
  const words = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, 8);
  const safeWords = words.length ? words : ["YOUR TITLE HERE"];
  const maxSize = format === "9:16" ? 150 : 130;
  const minSize = 28;
  const maxLines = format === "9:16" ? 6 : 4;

  // Width allowed for a line whose top is at `top` (block top-anchored at
  // zone.y while wrapping; centring afterwards only moves lines down, away
  // from the logo, so top-anchored widths stay safe).
  const allowedWidth = (top: number, size: number) =>
    top < logo.y + logo.height + LOGO_GAP && top + size > logo.y - LOGO_GAP
      ? Math.max(120, logo.x - LOGO_GAP - zone.x)
      : zone.width;

  const wrap = (size: number, limits = true): string[] | null => {
    const lineHeight = size * 1.12;
    const lines: string[] = [];
    let current = "";
    const pushCurrent = () => {
      if (current) lines.push(current);
      current = "";
    };
    for (const word of safeWords) {
      // Shrink before splitting: a word too wide alone fails this size;
      // hard-split only once already at the minimum size.
      if (
        size > minSize &&
        measure(word, size) > allowedWidth(zone.y + lines.length * lineHeight, size)
      ) {
        return null;
      }
      // Hard-split a word that cannot fit alone even at this size.
      const pieces: string[] = [];
      let rest = word;
      while (measure(rest, size) > allowedWidth(zone.y + lines.length * lineHeight, size)) {
        let cut = rest.length - 1;
        while (
          cut > 1 &&
          measure(rest.slice(0, cut), size) >
            allowedWidth(zone.y + (lines.length + pieces.length) * lineHeight, size)
        ) {
          cut -= 1;
        }
        if (cut <= 1) return null;
        pieces.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      pieces.push(rest);
      for (const piece of pieces) {
        const candidate = current ? `${current} ${piece}` : piece;
        const top = zone.y + lines.length * lineHeight;
        if (measure(candidate, size) <= allowedWidth(top, size)) {
          current = candidate;
        } else {
          pushCurrent();
          if (measure(piece, size) > allowedWidth(zone.y + lines.length * lineHeight, size)) {
            return null;
          }
          current = piece;
        }
      }
      if (limits && lines.length > maxLines) return null;
    }
    pushCurrent();
    if (!lines.length || (limits && lines.length > maxLines)) return null;
    if (limits && lines.length * lineHeight > zone.height) return null;
    return lines;
  };

  let size = maxSize;
  let wrapped = wrap(size);
  while (!wrapped && size > minSize) {
    size = Math.max(minSize, size - 4);
    wrapped = wrap(size);
  }
  const finalLines = wrapped ?? wrap(minSize, false) ?? safeWords;
  const lineHeight = size * 1.12;
  const blockHeight = finalLines.length * lineHeight;
  const blockTop = zone.y + Math.max(0, (zone.height - blockHeight) / 2);
  const lines: ThumbLine[] = finalLines.map((line, i) => {
    const topAnchored = zone.y + i * lineHeight;
    return {
      text: line,
      x: zone.x,
      y: blockTop + i * lineHeight,
      width: measure(line, size),
      maxWidth: allowedWidth(topAnchored, size),
    };
  });
  return {
    size,
    lineHeight,
    lines,
    block: {
      x: zone.x,
      y: blockTop,
      width: Math.max(0, ...lines.map((l) => l.width)),
      height: blockHeight,
    },
    zone,
    logo,
  };
}

/** Font size that fits the longest line inside the safe zone (approx). */
export function thumbFontSize(text: string, format: ThumbFormat): number {
  return thumbLayout(text, format).size;
}

/** Instruction for the optional AI titles (askClaude, 2 credits). */
export function aiTitlesInstruction(topic: string, platform: PublishPlatform): string {
  return (
    `Write exactly 5 ${PLATFORM_RULES[platform].label} title options for a video about: ${cleanTopic(topic)}. ` +
    "One title per line, numbered 1-5, each under 100 characters, no clickbait lies, no ALL CAPS, no hashtags. " +
    "Return ONLY the 5 numbered lines."
  );
}

/** Parse AI title output back into clean options (max 5, ≤100 chars). */
export function parseAiTitles(text: string): string[] {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\d+[.)]\s*/, "").trim())
    .filter(Boolean)
    .map((t) => (t.length > 100 ? `${t.slice(0, 97).trimEnd()}…` : t))
    .slice(0, 5);
}
