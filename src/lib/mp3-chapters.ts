/**
 * MP3 chapter markers (Studio Sound panel under Voice leveller).
 * Pure byte logic, free and browser-local: write ID3v2.3 CHAP + CTOC
 * frames into an MP3 so podcast/audiobook players can jump between
 * chapters inside ONE file — closing the chapter splitter's old
 * "chapters.txt only" omission. Existing ID3v2.3/v2.4 frames are
 * carried over raw (except old CHAP/CTOC, which are replaced);
 * older/absent tags are rebuilt from the parsed tag-editor fields.
 * Audio frames are preserved byte-exact. Honest limit: some players
 * ignore embedded chapters entirely — the UI says so.
 */

import {
  buildId3v23,
  detectTagFormat,
  id3v2Length,
  mp3AudioBytes,
  parseMp3Tags,
} from "./tag-editor";
import { formatYoutubeTime } from "./chapters";

export type Mp3Chapter = {
  /** Start in seconds from the beginning of the file. */
  start: number;
  title: string;
};

export const MAX_MP3_CHAPTERS = 200;
const MAX_TITLE = 200;

const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);

export function sanitizeMp3Chapters(
  chapters: readonly Partial<Mp3Chapter>[] | null | undefined,
): Mp3Chapter[] {
  if (!Array.isArray(chapters)) return [];
  return chapters.slice(0, MAX_MP3_CHAPTERS).map((c, i) => ({
    start: Math.max(0, finite(c?.start ?? 0, 0)),
    title:
      (typeof c?.title === "string" ? c.title : "")
        .replace(/\0/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_TITLE) || `Chapter ${i + 1}`,
  }));
}

/**
 * Validation messages for a chapter list (empty = ready to embed).
 * Rules: at least one chapter, first at 0:00, strictly increasing
 * starts, every start inside the file when duration is known.
 */
export function validateMp3Chapters(
  chapters: readonly Mp3Chapter[],
  durationSeconds?: number | null,
): string[] {
  const errors: string[] = [];
  if (!chapters.length) return ["Add at least one chapter."];
  if (chapters.length > MAX_MP3_CHAPTERS)
    errors.push(`Too many chapters — the cap is ${MAX_MP3_CHAPTERS}.`);
  if (chapters[0]!.start > 0.5)
    errors.push(
      `The first chapter must start at 00:00 (yours starts at ${formatYoutubeTime(chapters[0]!.start)}) — players expect a chapter covering the opening.`,
    );
  for (let i = 0; i < chapters.length; i++) {
    const c = chapters[i]!;
    if (!Number.isFinite(c.start) || c.start < 0)
      errors.push(`Chapter ${i + 1} has an invalid start time.`);
    if (i > 0 && c.start <= chapters[i - 1]!.start)
      errors.push(
        `Chapter ${i + 1} (${formatYoutubeTime(c.start)}) must start after chapter ${i} (${formatYoutubeTime(chapters[i - 1]!.start)}).`,
      );
    if (
      durationSeconds != null &&
      Number.isFinite(durationSeconds) &&
      durationSeconds > 0 &&
      c.start >= durationSeconds
    )
      errors.push(
        `Chapter ${i + 1} starts at ${formatYoutubeTime(c.start)}, past the end of the file (${formatYoutubeTime(durationSeconds)}).`,
      );
  }
  return errors;
}

/** Parse "mm:ss", "h:mm:ss", "mm:ss.s" or plain seconds. Null = junk. */
export function parseChapterTime(text: string): number | null {
  const t = text
    .trim()
    .replace(/^\[|\]$/g, "")
    .trim();
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  const m = t.match(/^(?:(\d+):)?([0-5]?\d):([0-5]\d)(?:\.(\d{1,3}))?$/);
  if (!m) return null;
  const hours = m[1] ? Number(m[1]) : 0;
  const minutes = Number(m[2]);
  const seconds = Number(m[3]);
  const frac = m[4] ? Number(`0.${m[4]}`) : 0;
  return hours * 3600 + minutes * 60 + seconds + frac;
}

export type ParsedChapterText = { chapters: Mp3Chapter[]; errors: string[] };

/**
 * Parse pasted/imported chapter lines — YouTube / chapters.txt format:
 * "00:00 Intro", "04:35 - Topic", "[1:02:03] Finale". Blank lines
 * and #-comments are skipped; unparseable lines are reported, never
 * silently dropped.
 */
export function parseChapterText(text: string): ParsedChapterText {
  const chapters: Mp3Chapter[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const m = line.match(/^\[?((?:\d+:)?[0-5]?\d:[0-5]\d(?:\.\d{1,3})?)\]?\s*[-–—:]?\s*(.*)$/);
    const start = m ? parseChapterTime(m[1]!) : null;
    if (!m || start === null) {
      errors.push(`Line ${i + 1} isn't a timestamp line: "${line.slice(0, 60)}"`);
      return;
    }
    chapters.push({ start, title: m[2]!.trim() || `Chapter ${chapters.length + 1}` });
  });
  return { chapters: sanitizeMp3Chapters(chapters), errors };
}

export function chaptersToText(chapters: readonly Mp3Chapter[]): string {
  return chapters.length
    ? `${chapters.map((c) => `${formatYoutubeTime(c.start)} ${c.title}`).join("\n")}\n`
    : "";
}

/* --------------------------- ID3 frame plumbing -------------------------- */

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = 0; i < length && start + i < bytes.length; i++)
    out += String.fromCharCode(bytes[start + i] ?? 0);
  return out;
}

function syncsafe(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) & 0x7f) << 21) |
    (((bytes[offset + 1] ?? 0) & 0x7f) << 14) |
    (((bytes[offset + 2] ?? 0) & 0x7f) << 7) |
    ((bytes[offset + 3] ?? 0) & 0x7f)
  );
}

type RawFrame = { id: string; body: Uint8Array };

/** Raw ID3v2.3/v2.4 frames (id + body). Empty for v2.2/absent/invalid. */
function rawFrames(bytes: Uint8Array): RawFrame[] {
  const tagLength = id3v2Length(bytes);
  if (tagLength <= 10) return [];
  const major = bytes[3] ?? 0;
  if (major < 3 || major > 4) return [];
  let offset = 10;
  if (((bytes[5] ?? 0) & 0x40) !== 0 && offset + 4 <= tagLength) {
    const extSize =
      major === 4
        ? syncsafe(bytes, offset)
        : (((bytes[offset] ?? 0) << 24) |
            ((bytes[offset + 1] ?? 0) << 16) |
            ((bytes[offset + 2] ?? 0) << 8) |
            (bytes[offset + 3] ?? 0)) >>>
          0;
    offset += major === 4 ? extSize : extSize + 4;
  }
  const frames: RawFrame[] = [];
  while (offset + 10 <= tagLength) {
    const id = ascii(bytes, offset, 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const size =
      major === 4
        ? syncsafe(bytes, offset + 4)
        : (((bytes[offset + 4] ?? 0) << 24) |
            ((bytes[offset + 5] ?? 0) << 16) |
            ((bytes[offset + 6] ?? 0) << 8) |
            (bytes[offset + 7] ?? 0)) >>>
          0;
    if (size < 0 || offset + 10 + size > tagLength) break;
    frames.push({ id, body: bytes.slice(offset + 10, offset + 10 + size) });
    offset += 10 + size;
  }
  return frames;
}

function frame(id: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(10 + body.length);
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
  out[4] = (body.length >> 24) & 0xff;
  out[5] = (body.length >> 16) & 0xff;
  out[6] = (body.length >> 8) & 0xff;
  out[7] = body.length & 0xff;
  out.set(body, 10);
  return out;
}

/** UTF-16LE-with-BOM text frame body (encoding 1, widest v2.3 support). */
function textFrameBody(value: string): Uint8Array {
  const body = new Uint8Array(1 + 2 + value.length * 2);
  body[0] = 1;
  body[1] = 0xff;
  body[2] = 0xfe;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    body[3 + i * 2] = code & 0xff;
    body[4 + i * 2] = code >> 8;
  }
  return body;
}

function decodeTextBody(data: Uint8Array): string {
  if (!data.length) return "";
  const encoding = data[0];
  const body = data.slice(1);
  try {
    if (encoding === 1) return new TextDecoder("utf-16le").decode(body).replace(/\0+$/g, "").trim();
    if (encoding === 2) return new TextDecoder("utf-16be").decode(body).replace(/\0+$/g, "").trim();
    if (encoding === 3) return new TextDecoder("utf-8").decode(body).replace(/\0+$/g, "").trim();
  } catch {
    /* latin1 below */
  }
  let out = "";
  for (const byte of body) {
    if (byte === 0) break;
    out += String.fromCharCode(byte);
  }
  return out.trim();
}

function uint32(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function writeUint32(out: Uint8Array, offset: number, value: number) {
  const v = Math.max(0, Math.min(0xffffffff, Math.round(value)));
  out[offset] = (v >> 24) & 0xff;
  out[offset + 1] = (v >> 16) & 0xff;
  out[offset + 2] = (v >> 8) & 0xff;
  out[offset + 3] = v & 0xff;
}

const elementId = (i: number) => `chp${i}`;

function chapFrame(chapter: Mp3Chapter, index: number, endSeconds: number): Uint8Array {
  const id = elementId(index);
  const title = frame("TIT2", textFrameBody(chapter.title));
  const body = new Uint8Array(id.length + 1 + 16 + title.length);
  for (let i = 0; i < id.length; i++) body[i] = id.charCodeAt(i);
  let offset = id.length + 1; // null terminator already zero
  writeUint32(body, offset, chapter.start * 1000);
  writeUint32(body, offset + 4, Math.max(chapter.start, endSeconds) * 1000);
  writeUint32(body, offset + 8, 0xffffffff); // start offset: unused
  writeUint32(body, offset + 12, 0xffffffff); // end offset: unused
  offset += 16;
  body.set(title, offset);
  return frame("CHAP", body);
}

function ctocFrame(count: number): Uint8Array {
  const ids = Array.from({ length: count }, (_, i) => elementId(i));
  const title = frame("TIT2", textFrameBody("Chapters"));
  const idsLength = ids.reduce((sum, id) => sum + id.length + 1, 0);
  const body = new Uint8Array(4 + 1 + 1 + idsLength + title.length);
  body.set([0x74, 0x6f, 0x63, 0], 0); // "toc\0"
  body[4] = 0x03; // top-level + ordered
  body[5] = Math.min(255, count);
  let offset = 6;
  for (const id of ids) {
    for (let i = 0; i < id.length; i++) body[offset + i] = id.charCodeAt(i);
    offset += id.length + 1;
  }
  body.set(title, offset);
  return frame("CTOC", body);
}

/** Frames to keep from the existing tag: raw v2.3/v2.4 minus old chapters. */
function preservedFrames(bytes: Uint8Array): Uint8Array[] {
  const raw = rawFrames(bytes);
  if (raw.length) {
    return raw.filter((f) => f.id !== "CHAP" && f.id !== "CTOC").map((f) => frame(f.id, f.body));
  }
  // No usable v2.3/v2.4 tag: rebuild from parsed fields (covers v2.2/ID3v1).
  const rebuilt = buildId3v23(parseMp3Tags(bytes));
  return rebuilt.length > 10 ? [rebuilt.slice(10)] : [];
}

function assembleMp3(bytes: Uint8Array, frames: Uint8Array[]): Uint8Array {
  const audio = mp3AudioBytes(bytes);
  const bodyLength = frames.reduce((sum, f) => sum + f.length, 0);
  const out = new Uint8Array(10 + bodyLength + audio.length);
  out.set([0x49, 0x44, 0x33, 3, 0, 0], 0); // "ID3" v2.3.0
  out[6] = (bodyLength >> 21) & 0x7f;
  out[7] = (bodyLength >> 14) & 0x7f;
  out[8] = (bodyLength >> 7) & 0x7f;
  out[9] = bodyLength & 0x7f;
  let offset = 10;
  for (const f of frames) {
    out.set(f, offset);
    offset += f.length;
  }
  out.set(audio, offset);
  return out;
}

/**
 * Embed chapters into an MP3: CTOC table of contents + one CHAP per
 * chapter (end = next start; last chapter ends at durationSeconds
 * when known). Existing tags preserved, audio byte-exact. Returns
 * null when the bytes aren't MP3 or the list doesn't validate.
 */
export function writeMp3Chapters(
  bytes: Uint8Array,
  rawChapters: readonly Mp3Chapter[],
  durationSeconds?: number | null,
): Uint8Array | null {
  if (detectTagFormat(bytes) !== "mp3") return null;
  const chapters = sanitizeMp3Chapters(rawChapters);
  if (validateMp3Chapters(chapters, durationSeconds).length) return null;
  const frames = preservedFrames(bytes);
  frames.push(ctocFrame(chapters.length));
  chapters.forEach((chapter, i) => {
    const end =
      i + 1 < chapters.length
        ? chapters[i + 1]!.start
        : durationSeconds != null && durationSeconds > chapter.start
          ? durationSeconds
          : chapter.start;
    frames.push(chapFrame(chapter, i, end));
  });
  return assembleMp3(bytes, frames);
}

/** Remove embedded CHAP/CTOC frames, keeping every other tag + audio. */
export function stripMp3Chapters(bytes: Uint8Array): Uint8Array | null {
  if (detectTagFormat(bytes) !== "mp3") return null;
  return assembleMp3(bytes, preservedFrames(bytes));
}

export type EmbeddedChapter = Mp3Chapter & { end: number };

/**
 * Read embedded chapters back out of an MP3 (CHAP frames, ordered by
 * the CTOC table of contents when present, else by start time).
 */
export function parseMp3Chapters(bytes: Uint8Array): EmbeddedChapter[] {
  const frames = rawFrames(bytes);
  const byElement = new Map<string, EmbeddedChapter>();
  let tocOrder: string[] = [];
  for (const f of frames) {
    if (f.id === "CTOC") {
      let offset = 0;
      while (offset < f.body.length && f.body[offset] !== 0) offset++;
      offset += 1; // element id terminator
      offset += 1; // flags
      const count = f.body[offset] ?? 0;
      offset += 1;
      const ids: string[] = [];
      for (let i = 0; i < count && offset < f.body.length; i++) {
        let end = offset;
        while (end < f.body.length && f.body[end] !== 0) end++;
        ids.push(ascii(f.body, offset, end - offset));
        offset = end + 1;
      }
      if (ids.length > tocOrder.length) tocOrder = ids;
      continue;
    }
    if (f.id !== "CHAP") continue;
    let offset = 0;
    while (offset < f.body.length && f.body[offset] !== 0) offset++;
    const id = ascii(f.body, 0, offset);
    offset += 1;
    if (offset + 16 > f.body.length) continue;
    const start = uint32(f.body, offset) / 1000;
    const end = uint32(f.body, offset + 4) / 1000;
    offset += 16;
    let title = "";
    while (offset + 10 <= f.body.length) {
      const subId = ascii(f.body, offset, 4);
      if (!/^[A-Z0-9]{4}$/.test(subId)) break;
      const size = uint32(f.body, offset + 4);
      if (offset + 10 + size > f.body.length) break;
      if (subId === "TIT2") title = decodeTextBody(f.body.slice(offset + 10, offset + 10 + size));
      offset += 10 + size;
    }
    byElement.set(id, { start, end, title: title || `Chapter ${byElement.size + 1}` });
  }
  const ordered = tocOrder
    .map((id) => byElement.get(id))
    .filter((c): c is EmbeddedChapter => Boolean(c));
  const rest = [...byElement.entries()]
    .filter(([id]) => !tocOrder.includes(id))
    .map(([, c]) => c)
    .sort((a, b) => a.start - b.start);
  return [...ordered, ...rest];
}

export function mp3ChaptersSummary(chapters: readonly Mp3Chapter[]): string {
  if (!chapters.length) return "No chapters";
  const first = chapters[0]!;
  const last = chapters[chapters.length - 1]!;
  return `${chapters.length} chapter${chapters.length === 1 ? "" : "s"} · ${formatYoutubeTime(first.start)} ${first.title} → ${formatYoutubeTime(last.start)} ${last.title}`;
}

export function chapteredFileName(originalName: string): string {
  const base = (originalName.split(/[\\/]/).pop() ?? "")
    .replace(/\.[^.]+$/, "")
    .replace(/[\\/:*?"<>|]/g, "")
    .trim();
  return `${(base || "audio").slice(0, 110)} - chapters.mp3`;
}
