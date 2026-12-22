/**
 * Karaoke lyrics / LRC maker — pure logic.
 *
 * Lines carry an optional start time (seconds). Stamping, nudging,
 * even distribution, LRC/SRT/VTT formatting and parsing all live here
 * so the panel stays a thin shell. Free and browser-local; word-level
 * timing in enhanced LRC is an ESTIMATE (words spread across the line
 * by length) and is labelled as such everywhere it surfaces.
 */

export type LyricLine = {
  id: string;
  text: string;
  /** Start time in seconds, or null when not stamped yet. */
  start: number | null;
};

export type LrcMeta = {
  title: string;
  artist: string;
  album: string;
};

export const MAX_LYRIC_LINES = 500;
export const MAX_LINE_CHARS = 500;

let idCounter = 0;
export function lyricLineId(): string {
  idCounter += 1;
  return `line-${idCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Split pasted lyrics into lines; blank lines kept as section breaks. */
export function lyricsToLines(text: string): LyricLine[] {
  const raw = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const lines: LyricLine[] = [];
  for (const entry of raw) {
    if (lines.length >= MAX_LYRIC_LINES) break;
    lines.push({ id: lyricLineId(), text: entry.slice(0, MAX_LINE_CHARS), start: null });
  }
  // Trim leading/trailing blank lines only; inner blanks are breaks.
  while (lines.length && !lines[0]?.text.trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1]?.text.trim()) lines.pop();
  return lines;
}

export function clampStart(value: number, duration: number): number {
  const max = Number.isFinite(duration) && duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, value));
}

/**
 * Stamp the first unstamped non-blank line at `time`. Returns the
 * stamped index, or -1 when every line is already stamped.
 */
export function stampNextLine(
  lines: readonly LyricLine[],
  time: number,
  duration: number,
): { lines: LyricLine[]; stampedIndex: number } {
  const index = lines.findIndex((l) => l.text.trim() && l.start === null);
  if (index < 0) return { lines: [...lines], stampedIndex: -1 };
  const next = lines.map((l, i) => (i === index ? { ...l, start: clampStart(time, duration) } : l));
  return { lines: next, stampedIndex: index };
}

/** Remove the most recent stamp (highest stamped index). */
export function undoLastStamp(lines: readonly LyricLine[]): LyricLine[] {
  let last = -1;
  lines.forEach((l, i) => {
    if (l.start !== null) last = i;
  });
  if (last < 0) return [...lines];
  return lines.map((l, i) => (i === last ? { ...l, start: null } : l));
}

/** Nudge one line's start, clamped to [0, duration]; unstamped stays. */
export function nudgeLine(
  lines: readonly LyricLine[],
  index: number,
  deltaSeconds: number,
  duration: number,
): LyricLine[] {
  return lines.map((l, i) =>
    i === index && l.start !== null
      ? { ...l, start: clampStart(l.start + deltaSeconds, duration) }
      : l,
  );
}

export function setLineStart(
  lines: readonly LyricLine[],
  index: number,
  start: number | null,
  duration: number,
): LyricLine[] {
  return lines.map((l, i) =>
    i === index ? { ...l, start: start === null ? null : clampStart(start, duration) } : l,
  );
}

/**
 * Spread non-blank lines evenly across [from, to]. Blank section
 * breaks stay unstamped. A rough starting point to refine by ear.
 */
export function distributeEvenly(
  lines: readonly LyricLine[],
  from: number,
  to: number,
): LyricLine[] {
  const sung = lines.filter((l) => l.text.trim());
  if (!sung.length) return [...lines];
  const lo = Math.max(0, Math.min(from, to));
  const hi = Math.max(lo, Math.max(from, to));
  const step = sung.length > 1 ? (hi - lo) / sung.length : 0;
  let n = 0;
  return lines.map((l) => {
    if (!l.text.trim()) return { ...l, start: null };
    const start = lo + step * n;
    n += 1;
    return { ...l, start };
  });
}

/** Stamped non-blank lines sorted by start (stable for equal times). */
export function timedLines(lines: readonly LyricLine[]): { text: string; start: number }[] {
  return lines
    .filter((l) => l.text.trim() && l.start !== null)
    .map((l, i) => ({ text: l.text.trim(), start: l.start as number, i }))
    .sort((a, b) => a.start - b.start || a.i - b.i)
    .map(({ text, start }) => ({ text, start }));
}

/** Index (into `lines`) of the line active at `time`, or -1. */
export function activeLineIndex(lines: readonly LyricLine[], time: number): number {
  let active = -1;
  let best = -Infinity;
  lines.forEach((l, i) => {
    if (l.text.trim() && l.start !== null && l.start <= time && l.start >= best) {
      best = l.start;
      active = i;
    }
  });
  return active;
}

/* ---------------- Formatting ---------------- */

/** [mm:ss.xx] — minutes may exceed 59 for long recordings. */
export function formatLrcTime(seconds: number): string {
  const total = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(total / 60);
  const secs = total - minutes * 60;
  const whole = Math.floor(secs);
  const centis = Math.round((secs - whole) * 100);
  const carry = centis === 100 ? 1 : 0;
  const mm = String(minutes + (carry && whole === 59 ? 1 : 0)).padStart(2, "0");
  const ss = String(carry ? (whole + 1) % 60 : whole).padStart(2, "0");
  const xx = String(carry ? 0 : centis).padStart(2, "0");
  return `${mm}:${ss}.${xx}`;
}

/** Parse "mm:ss.xx", "m:ss", or plain seconds. Null on junk. */
export function parseTimeInput(value: string): number | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const colon = /^(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?$/.exec(text);
  if (colon) {
    const frac = colon[3] ? Number(`0.${colon[3]}`) : 0;
    return Number(colon[1]) * 60 + Number(colon[2]) + frac;
  }
  const plain = Number(text);
  return Number.isFinite(plain) && plain >= 0 ? plain : null;
}

function metaTag(tag: string, value: string): string | null {
  const clean = value
    .replace(/[\[\]\n\r]/g, "")
    .trim()
    .slice(0, 120);
  return clean ? `[${tag}:${clean}]` : null;
}

/**
 * Estimate word start times inside a line by spreading words across
 * [start, end] weighted by word length. Estimate only — labelled.
 */
export function estimateWordTimes(
  text: string,
  start: number,
  end: number,
): { word: string; start: number }[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const span = Math.max(0.1, end - start);
  const weights = words.map((w) => w.length + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  let cursor = start;
  return words.map((word, i) => {
    const at = cursor;
    cursor += (span * (weights[i] ?? 1)) / total;
    return { word, start: at };
  });
}

export function buildLrc(
  lines: readonly LyricLine[],
  meta: LrcMeta,
  options: { duration: number; enhancedWords?: boolean },
): string {
  const timed = timedLines(lines);
  const out: string[] = [];
  for (const tag of [
    metaTag("ti", meta.title),
    metaTag("ar", meta.artist),
    metaTag("al", meta.album),
  ]) {
    if (tag) out.push(tag);
  }
  out.push("[by:Vocalis by Verolane]");
  if (options.enhancedWords) {
    out.push("[re:Word timings are estimated by Vocalis, not measured]");
  }
  timed.forEach((line, i) => {
    const stamp = `[${formatLrcTime(line.start)}]`;
    if (!options.enhancedWords) {
      out.push(`${stamp}${line.text}`);
      return;
    }
    const end = timed[i + 1]?.start ?? Math.max(line.start + 2, options.duration || 0);
    const words = estimateWordTimes(line.text, line.start, end);
    const body = words.map((w) => `<${formatLrcTime(w.start)}>${w.word}`).join(" ");
    out.push(`${stamp}${body}`);
  });
  return `${out.join("\n")}\n`;
}

function formatSrtTime(seconds: number, separator: "," | "."): string {
  const total = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = Math.floor(total % 60);
  const millis = Math.round((total - Math.floor(total)) * 1000);
  const carry = millis === 1000 ? 1 : 0;
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(secs + carry)}${separator}${pad(carry ? 0 : millis, 3)}`;
}

/** Cue end = next line start, else start + defaultHold, capped. */
export function lyricCues(
  lines: readonly LyricLine[],
  duration: number,
  defaultHold = 4,
): { start: number; end: number; text: string }[] {
  const timed = timedLines(lines);
  return timed.map((line, i) => {
    const nextStart = timed[i + 1]?.start;
    let end = nextStart !== undefined ? nextStart : line.start + defaultHold;
    if (duration > 0) end = Math.min(end, duration);
    if (end <= line.start) end = line.start + 0.5;
    return { start: line.start, end, text: line.text };
  });
}

export function buildSrt(lines: readonly LyricLine[], duration: number): string {
  return lyricCues(lines, duration)
    .map(
      (cue, i) =>
        `${i + 1}\n${formatSrtTime(cue.start, ",")} --> ${formatSrtTime(cue.end, ",")}\n${cue.text}`,
    )
    .join("\n\n")
    .concat("\n");
}

export function buildVtt(lines: readonly LyricLine[], duration: number): string {
  const body = lyricCues(lines, duration)
    .map(
      (cue) => `${formatSrtTime(cue.start, ".")} --> ${formatSrtTime(cue.end, ".")}\n${cue.text}`,
    )
    .join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}

/* ---------------- Parsing (import) ---------------- */

const LRC_STAMP = /\[(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
const LRC_META = /^\[(ti|ar|al):([^\]]*)\]\s*$/i;

export function parseLrc(text: string): { lines: LyricLine[]; meta: LrcMeta } {
  const meta: LrcMeta = { title: "", artist: "", album: "" };
  const lines: LyricLine[] = [];
  for (const rawLine of String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")) {
    if (lines.length >= MAX_LYRIC_LINES) break;
    const metaMatch = LRC_META.exec(rawLine.trim());
    if (metaMatch) {
      const key = (metaMatch[1] ?? "").toLowerCase();
      const value = (metaMatch[2] ?? "").trim();
      if (key === "ti") meta.title = value;
      if (key === "ar") meta.artist = value;
      if (key === "al") meta.album = value;
      continue;
    }
    // Other metadata tags ([by:], [re:], [offset:], [length:]…) carry
    // no lyrics — skip them rather than importing as a line.
    if (/^\[[a-zA-Z#]+:[^\]]*\]\s*$/.test(rawLine.trim())) continue;
    const stamps: number[] = [];
    let match: RegExpExecArray | null;
    LRC_STAMP.lastIndex = 0;
    while ((match = LRC_STAMP.exec(rawLine)) !== null) {
      const frac = match[3] ? Number(`0.${match[3]}`) : 0;
      stamps.push(Number(match[1]) * 60 + Number(match[2]) + frac);
    }
    // Strip line stamps and enhanced <mm:ss.xx> word tags.
    const body = rawLine
      .replace(LRC_STAMP, "")
      .replace(/<\d+:[0-5]?\d(?:[.:]\d{1,3})?>/g, "")
      .trim()
      .slice(0, MAX_LINE_CHARS);
    if (!stamps.length) {
      if (body) lines.push({ id: lyricLineId(), text: body, start: null });
      continue;
    }
    for (const start of stamps) {
      if (lines.length >= MAX_LYRIC_LINES) break;
      lines.push({ id: lyricLineId(), text: body, start });
    }
  }
  lines.sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
  return { lines, meta };
}

const SRT_TIME = /(\d+):([0-5]\d):([0-5]\d)[,.](\d{1,3})/;

export function parseSrt(text: string): LyricLine[] {
  const blocks = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/^WEBVTT.*\n/, "")
    .split(/\n\s*\n/);
  const lines: LyricLine[] = [];
  for (const block of blocks) {
    if (lines.length >= MAX_LYRIC_LINES) break;
    const rows = block.split("\n").filter((r) => r.trim());
    const timeRow = rows.find((r) => r.includes("-->"));
    if (!timeRow) continue;
    const startMatch = SRT_TIME.exec(timeRow.split("-->")[0] ?? "");
    if (!startMatch) continue;
    const start =
      Number(startMatch[1]) * 3600 +
      Number(startMatch[2]) * 60 +
      Number(startMatch[3]) +
      Number(`0.${startMatch[4]}`);
    const body = rows
      .filter((r) => r !== timeRow && !/^\d+$/.test(r.trim()))
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .trim()
      .slice(0, MAX_LINE_CHARS);
    if (body) lines.push({ id: lyricLineId(), text: body, start });
  }
  lines.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  return lines;
}

export function lrcFileName(meta: LrcMeta, ext: string): string {
  const base = [meta.artist, meta.title]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" - ")
    .replace(/[\\/:*?"<>|]/g, "")
    .slice(0, 80)
    .trim();
  return `${base || "lyrics"}.${ext}`;
}

export function stampedCount(lines: readonly LyricLine[]): { stamped: number; sung: number } {
  const sung = lines.filter((l) => l.text.trim());
  return { stamped: sung.filter((l) => l.start !== null).length, sung: sung.length };
}

/* ---------------- Timeline captions handoff ---------------- */

export type LrcTimelineHandoff = {
  title: string;
  captions: { start: number; end: number; text: string }[];
};

export function lrcTimelineKey(userId: string) {
  return `vocalis:lrc-timeline:${userId}`;
}

/** Validate a captions-only session handoff (no media paths inside). */
export function readLrcTimelineHandoff(raw: string | null): LrcTimelineHandoff | null {
  if (!raw) return null;
  try {
    const e = JSON.parse(raw) as Partial<LrcTimelineHandoff>;
    if (typeof e.title !== "string" || !Array.isArray(e.captions) || !e.captions.length)
      return null;
    if (e.captions.length > MAX_LYRIC_LINES) return null;
    const captions: LrcTimelineHandoff["captions"] = [];
    for (const c of e.captions) {
      if (
        typeof c?.text !== "string" ||
        typeof c?.start !== "number" ||
        typeof c?.end !== "number" ||
        !Number.isFinite(c.start) ||
        !Number.isFinite(c.end) ||
        c.start < 0 ||
        c.end <= c.start ||
        c.end > 4 * 3600
      )
        return null;
      captions.push({ start: c.start, end: c.end, text: c.text.slice(0, MAX_LINE_CHARS) });
    }
    return { title: e.title.slice(0, 120), captions };
  } catch {
    return null;
  }
}
