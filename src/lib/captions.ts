import { spokenText } from "./emotion-tags";

/** Caption timing and layout helpers. Timings are in seconds. */
export type TimedWord = { w: string; s: number; e: number };
export type CaptionStyle = "none" | "karaoke" | "subtitle" | "bold";
export type Cue = { text: string; s: number; e: number; words: TimedWord[] };

export const CAPTION_STYLES: { value: CaptionStyle; label: string }[] = [
  { value: "none", label: "No captions" },
  { value: "karaoke", label: "Word-by-word highlight" },
  { value: "subtitle", label: "Two-line subtitles" },
  { value: "bold", label: "Big bold centre" },
];

/**
 * Estimates when each word is spoken inside a clip of `seconds`, weighting by word length and
 * adding small pauses after punctuation. Used when the TTS provider gives no word timings.
 */
export function estimateWordTimes(text: string, seconds: number, offset = 0): TimedWord[] {
  // Emotion tags are direction, never caption text.
  const words = spokenText(text).split(/\s+/).filter(Boolean);
  if (!words.length || !(seconds > 0)) return [];
  const weight = (w: string) =>
    Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, "").length) +
    (/[.!?]$/.test(w) ? 4 : /[,;:—-]$/.test(w) ? 2 : 0);
  const total = words.reduce((a, w) => a + weight(w), 0);
  const lead = Math.min(0.15, seconds * 0.03); // TTS clips usually start with a short breath
  const span = Math.max(0.01, seconds - lead * 2);
  let t = offset + lead;
  return words.map((w) => {
    const d = (weight(w) / total) * span;
    const pause = /[.!?]$/.test(w)
      ? (4 / weight(w)) * d
      : /[,;:]$/.test(w)
        ? (2 / weight(w)) * d
        : 0;
    const out = { w, s: t, e: t + d - pause };
    t += d;
    return out;
  });
}

const limits: Record<Exclude<CaptionStyle, "none">, { words: number; chars: number }> = {
  karaoke: { words: 4, chars: 26 },
  subtitle: { words: 14, chars: 80 },
  bold: { words: 3, chars: 18 },
};

/** Groups timed words into on-screen cues, breaking at sentence ends and size limits. */
export function buildCues(words: TimedWord[], style: CaptionStyle): Cue[] {
  if (style === "none" || !words.length) return [];
  const lim = limits[style];
  const cues: Cue[] = [];
  let cur: TimedWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    cues.push({
      text: cur.map((w) => w.w).join(" "),
      s: cur[0]!.s,
      e: cur[cur.length - 1]!.e,
      words: cur,
    });
    cur = [];
  };
  for (const w of words) {
    const len = cur.map((x) => x.w).join(" ").length + w.w.length + 1;
    if (cur.length && (cur.length >= lim.words || len > lim.chars)) flush();
    cur.push(w);
    if (/[.!?]$/.test(w.w)) flush();
  }
  flush();
  // Hold each cue until the next starts so captions don't flicker off between words.
  for (let i = 0; i < cues.length - 1; i++)
    cues[i]!.e = Math.max(cues[i]!.e, Math.min(cues[i + 1]!.s, cues[i]!.e + 0.6));
  return cues;
}

/** Splits text into at most `maxLines` lines of roughly `maxChars`, balancing line lengths. */
export function wrapLines(text: string, maxChars: number, maxLines = 2): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (line && (line + " " + w).length > maxChars && lines.length < maxLines - 1) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines;
}

const srtTime = (t: number) => {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3600000),
    m = Math.floor((ms % 3600000) / 60000),
    s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
};

/** SubRip (.srt) text for a list of cues. */
export function toSrt(cues: { text: string; s: number; e: number }[]) {
  return cues
    .map(
      (c, i) =>
        `${i + 1}\n${srtTime(c.s)} --> ${srtTime(Math.max(c.e, c.s + 0.3))}\n${wrapLines(c.text, 42).join("\n")}\n`,
    )
    .join("\n");
}

/** Cue visible at time t (or null). */
export function cueAt(cues: Cue[], t: number) {
  return cues.find((c) => t >= c.s && t < c.e) ?? null;
}

/** Character-level alignment as returned by ElevenLabs' with-timestamps endpoint. */
export type CharacterAlignment = {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
};

/** Validate an unknown provider alignment payload; returns null when unusable. */
export function normalizeAlignment(value: unknown): CharacterAlignment | null {
  if (!value || typeof value !== "object") return null;
  const a = value as Record<string, unknown>;
  const characters = a["characters"];
  const starts = a["character_start_times_seconds"];
  const ends = a["character_end_times_seconds"];
  if (!Array.isArray(characters) || !Array.isArray(starts) || !Array.isArray(ends)) return null;
  if (!characters.length || characters.length !== starts.length || characters.length !== ends.length)
    return null;
  const out: CharacterAlignment = { characters: [], character_start_times_seconds: [], character_end_times_seconds: [] };
  for (let i = 0; i < characters.length; i++) {
    const ch = characters[i];
    const s = Number(starts[i]);
    const e = Number(ends[i]);
    if (typeof ch !== "string" || !isFinite(s) || !isFinite(e) || s < 0 || e < s) return null;
    out.characters.push(ch);
    out.character_start_times_seconds.push(s);
    out.character_end_times_seconds.push(e);
  }
  return out;
}

/**
 * Group character alignment into word timings. SSML-style tags inserted for
 * delivery (e.g. <break .../>) and HTML entities are stripped from caption text.
 */
export function alignmentToWords(alignment: CharacterAlignment | null | undefined, offset = 0): TimedWord[] {
  const a = normalizeAlignment(alignment);
  if (!a) return [];
  const words: TimedWord[] = [];
  let text = "";
  let start = 0;
  let end = 0;
  let inTag = false;
  const flush = () => {
    const w = text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
    if (w) words.push({ w, s: offset + start, e: offset + Math.max(end, start) });
    text = "";
  };
  a.characters.forEach((ch, i) => {
    if (inTag) {
      if (ch === ">") inTag = false;
      return;
    }
    if (ch === "<") {
      flush();
      inTag = true;
      return;
    }
    if (/\s/.test(ch)) {
      flush();
      return;
    }
    if (!text) start = a.character_start_times_seconds[i]!;
    text += ch;
    end = a.character_end_times_seconds[i]!;
  });
  flush();
  // Keep timings monotonic even if the provider returns a slight overlap.
  for (let i = 1; i < words.length; i++) {
    if (words[i]!.s < words[i - 1]!.e) words[i]!.s = words[i - 1]!.e;
    if (words[i]!.e < words[i]!.s) words[i]!.e = words[i]!.s;
  }
  return words;
}

export function offsetWords(words: readonly TimedWord[], offset: number): TimedWord[] {
  return words.map((w) => ({ ...w, s: w.s + offset, e: w.e + offset }));
}

/** Real word timings when available (ElevenLabs), estimated otherwise (Gemini). */
export function captionWords(opts: {
  text: string;
  seconds?: number;
  words?: readonly TimedWord[] | null | undefined;
  alignment?: CharacterAlignment | null | undefined;
  offset?: number;
}): TimedWord[] {
  const offset = opts.offset ?? 0;
  if (opts.words?.length) return offsetWords(opts.words, offset);
  const fromAlignment = alignmentToWords(opts.alignment, offset);
  if (fromAlignment.length) return fromAlignment;
  return estimateWordTimes(opts.text, opts.seconds ?? 0, offset);
}

const vttTime = (t: number) => srtTime(t).replace(",", ".");

/** WebVTT (.vtt) text for a list of cues. */
export function toVtt(cues: { text: string; s: number; e: number }[]) {
  const body = cues
    .map(
      (c) =>
        `${vttTime(c.s)} --> ${vttTime(Math.max(c.e, c.s + 0.3))}\n${wrapLines(c.text.replace(/-->/g, "->"), 42).join("\n")}\n`,
    )
    .join("\n");
  return `WEBVTT\n\n${body}`;
}

export type CaptionFormat = "srt" | "vtt";

/** Full caption file from timed words (real or estimated), grouped by style. */
export function captionsFromWords(
  words: readonly TimedWord[],
  format: CaptionFormat = "srt",
  style: CaptionStyle = "subtitle",
) {
  const cues = buildCues([...words], style === "none" ? "subtitle" : style);
  return format === "vtt" ? toVtt(cues) : toSrt(cues);
}

/** Caption file for one clip: ElevenLabs alignment/words if present, else estimated. */
export function captionFile(opts: {
  text: string;
  seconds?: number;
  words?: readonly TimedWord[] | null | undefined;
  alignment?: CharacterAlignment | null | undefined;
  format?: CaptionFormat;
  style?: CaptionStyle;
}) {
  return captionsFromWords(captionWords(opts), opts.format ?? "srt", opts.style ?? "subtitle");
}
