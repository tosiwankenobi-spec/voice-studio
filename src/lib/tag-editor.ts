/**
 * Metadata tag editor (Studio Sound panel under the Karaoke lyrics /
 * LRC maker). Pure byte logic, free and browser-local: read and write
 * ID3v2.3 tags on MP3 (audio frames preserved byte-exact after the
 * tag) and LIST INFO chunks on WAV (every other chunk preserved
 * byte-exact). Only MP3 and WAV are supported, and some players
 * ignore WAV INFO tags — the UI says so.
 */

export type CoverArt = { mime: string; data: Uint8Array };

export type AudioTags = {
  title: string;
  artist: string;
  album: string;
  track: string;
  year: string;
  genre: string;
  comment: string;
  cover: CoverArt | null;
};

export type TagFormat = "mp3" | "wav";

export const EMPTY_TAGS: AudioTags = {
  title: "",
  artist: "",
  album: "",
  track: "",
  year: "",
  genre: "",
  comment: "",
  cover: null,
};

const MAX_FIELD = 500;
const MAX_COVER_BYTES = 5 * 1024 * 1024;

export function sanitizeTags(tags: Partial<AudioTags> | null | undefined): AudioTags {
  const field = (value: unknown) =>
    typeof value === "string" ? value.replace(/\0/g, "").trim().slice(0, MAX_FIELD) : "";
  let cover: CoverArt | null = null;
  const raw = tags?.cover;
  if (raw && raw.data instanceof Uint8Array && raw.data.length > 0) {
    const mime = sniffImageMime(raw.data);
    if (mime && raw.data.length <= MAX_COVER_BYTES) {
      cover = { mime, data: raw.data };
    }
  }
  return {
    title: field(tags?.title),
    artist: field(tags?.artist),
    album: field(tags?.album),
    track: field(tags?.track),
    year: field(tags?.year),
    genre: field(tags?.genre),
    comment: field(tags?.comment),
    cover,
  };
}

export function sniffImageMime(data: Uint8Array): string | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    data.length >= 8 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  ) {
    return "image/png";
  }
  return null;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = 0; i < length && start + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[start + i] ?? 0);
  }
  return out;
}

export function detectTagFormat(bytes: Uint8Array): TagFormat | null {
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") {
    return "wav";
  }
  if (bytes.length >= 3 && ascii(bytes, 0, 3) === "ID3") return "mp3";
  // MPEG audio frame sync: 11 set bits, not reserved layer/version.
  if (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    ((bytes[1] ?? 0) & 0xe0) === 0xe0 &&
    ((bytes[1] ?? 0) & 0x18) !== 0x08 &&
    ((bytes[1] ?? 0) & 0x06) !== 0x00
  ) {
    return "mp3";
  }
  return null;
}

/* ------------------------------- MP3 / ID3 ------------------------------ */

function syncsafe(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) & 0x7f) << 21) |
    (((bytes[offset + 1] ?? 0) & 0x7f) << 14) |
    (((bytes[offset + 2] ?? 0) & 0x7f) << 7) |
    ((bytes[offset + 3] ?? 0) & 0x7f)
  );
}

function writeSyncsafe(out: Uint8Array, offset: number, value: number) {
  out[offset] = (value >> 21) & 0x7f;
  out[offset + 1] = (value >> 14) & 0x7f;
  out[offset + 2] = (value >> 7) & 0x7f;
  out[offset + 3] = value & 0x7f;
}

/** Byte length of the ID3v2 tag at the start, or 0 when absent/invalid. */
export function id3v2Length(bytes: Uint8Array): number {
  if (bytes.length < 10 || ascii(bytes, 0, 3) !== "ID3") return 0;
  const major = bytes[3] ?? 0;
  if (major < 2 || major > 4) return 0;
  const size = syncsafe(bytes, 6);
  const footer = major === 4 && ((bytes[5] ?? 0) & 0x10) !== 0 ? 10 : 0;
  const total = 10 + size + footer;
  return total <= bytes.length ? total : 0;
}

function hasId3v1(bytes: Uint8Array): boolean {
  return bytes.length >= 128 && ascii(bytes, bytes.length - 128, 3) === "TAG";
}

/** The MP3 audio itself: ID3v2 header and ID3v1 trailer removed. */
export function mp3AudioBytes(bytes: Uint8Array): Uint8Array {
  const start = id3v2Length(bytes);
  const end = hasId3v1(bytes) ? bytes.length - 128 : bytes.length;
  return bytes.slice(start, Math.max(start, end));
}

function decodeText(data: Uint8Array): string {
  if (!data.length) return "";
  const encoding = data[0];
  const body = data.slice(1);
  try {
    if (encoding === 1) {
      // UTF-16 with BOM; TextDecoder honours the BOM for "utf-16le".
      return new TextDecoder("utf-16le").decode(body).replace(/\0+$/g, "").trim();
    }
    if (encoding === 2) {
      return new TextDecoder("utf-16be").decode(body).replace(/\0+$/g, "").trim();
    }
    if (encoding === 3) {
      return new TextDecoder("utf-8").decode(body).replace(/\0+$/g, "").trim();
    }
  } catch {
    /* fall through to latin1 */
  }
  let out = "";
  for (const byte of body) {
    if (byte === 0) break;
    out += String.fromCharCode(byte);
  }
  return out.trim();
}

function decodeLatin1(data: Uint8Array): string {
  let out = "";
  for (const byte of data) {
    if (byte === 0) break;
    out += String.fromCharCode(byte);
  }
  return out.trim();
}

const ID3_TEXT_FRAMES: Record<string, keyof AudioTags> = {
  TIT2: "title",
  TT2: "title",
  TPE1: "artist",
  TP1: "artist",
  TALB: "album",
  TAL: "album",
  TRCK: "track",
  TRK: "track",
  TYER: "year",
  TDRC: "year",
  TYE: "year",
  TCON: "genre",
  TCO: "genre",
};

export function parseMp3Tags(bytes: Uint8Array): AudioTags {
  const tags: AudioTags = { ...EMPTY_TAGS };
  const tagLength = id3v2Length(bytes);
  if (tagLength > 10) {
    const major = bytes[3] ?? 3;
    let offset = 10;
    // Extended header (v2.3/v2.4 flag 0x40) — skip it.
    if (major >= 3 && ((bytes[5] ?? 0) & 0x40) !== 0 && offset + 4 <= tagLength) {
      const extSize =
        major === 4
          ? syncsafe(bytes, offset)
          : ((bytes[offset] ?? 0) << 24) |
            ((bytes[offset + 1] ?? 0) << 16) |
            ((bytes[offset + 2] ?? 0) << 8) |
            (bytes[offset + 3] ?? 0);
      offset += major === 4 ? extSize : extSize + 4;
    }
    while (offset < tagLength) {
      if (major === 2) {
        if (offset + 6 > tagLength) break;
        const id = ascii(bytes, offset, 3);
        if (!/^[A-Z0-9]{3}$/.test(id)) break;
        const size =
          ((bytes[offset + 3] ?? 0) << 16) |
          ((bytes[offset + 4] ?? 0) << 8) |
          (bytes[offset + 5] ?? 0);
        const body = bytes.slice(offset + 6, Math.min(tagLength, offset + 6 + size));
        readId3Frame(tags, id, body);
        offset += 6 + size;
      } else {
        if (offset + 10 > tagLength) break;
        const id = ascii(bytes, offset, 4);
        if (!/^[A-Z0-9]{4}$/.test(id)) break;
        const size =
          major === 4
            ? syncsafe(bytes, offset + 4)
            : ((bytes[offset + 4] ?? 0) << 24) |
              ((bytes[offset + 5] ?? 0) << 16) |
              ((bytes[offset + 6] ?? 0) << 8) |
              (bytes[offset + 7] ?? 0);
        const body = bytes.slice(offset + 10, Math.min(tagLength, offset + 10 + size));
        readId3Frame(tags, id, body);
        offset += 10 + size;
      }
    }
    return sanitizeTags(tags);
  }
  if (hasId3v1(bytes)) {
    const base = bytes.length - 128;
    tags.title = decodeLatin1(bytes.slice(base + 3, base + 33));
    tags.artist = decodeLatin1(bytes.slice(base + 33, base + 63));
    tags.album = decodeLatin1(bytes.slice(base + 63, base + 93));
    tags.year = decodeLatin1(bytes.slice(base + 93, base + 97));
    tags.comment = decodeLatin1(bytes.slice(base + 97, base + 125));
    // ID3v1.1: zero separator then track number.
    if (bytes[base + 125] === 0 && (bytes[base + 126] ?? 0) !== 0) {
      tags.track = String(bytes[base + 126]);
      tags.comment = decodeLatin1(bytes.slice(base + 97, base + 125));
    }
  }
  return sanitizeTags(tags);
}

function readId3Frame(tags: AudioTags, id: string, body: Uint8Array) {
  const field = ID3_TEXT_FRAMES[id];
  if (field && field !== "cover") {
    const value = decodeText(body);
    if (value && !tags[field]) tags[field] = value;
    return;
  }
  if ((id === "COMM" || id === "COM") && body.length > 4) {
    // encoding + language(3) + description (terminated) + text
    const encoding = body[0];
    let start = 4;
    if (encoding === 1 || encoding === 2) {
      while (start + 1 < body.length && !(body[start] === 0 && body[start + 1] === 0)) start += 2;
      start += 2;
    } else {
      while (start < body.length && body[start] !== 0) start += 1;
      start += 1;
    }
    if (start < body.length) {
      const value = decodeText(new Uint8Array([encoding ?? 0, ...body.slice(start)]));
      if (value && !tags.comment) tags.comment = value;
    }
    return;
  }
  if ((id === "APIC" || id === "PIC") && body.length > 4 && !tags.cover) {
    const encoding = body[0];
    let start: number;
    let mime: string;
    if (id === "PIC") {
      mime = ascii(body, 1, 3).toUpperCase() === "PNG" ? "image/png" : "image/jpeg";
      start = 4; // encoding + format(3); picture type follows
    } else {
      let end = 1;
      while (end < body.length && body[end] !== 0) end += 1;
      mime = decodeLatin1(body.slice(1, end)).toLowerCase();
      start = end + 1;
    }
    start += 1; // picture type byte
    // Description, terminated per encoding.
    if (encoding === 1 || encoding === 2) {
      while (start + 1 < body.length && !(body[start] === 0 && body[start + 1] === 0)) start += 2;
      start += 2;
    } else {
      while (start < body.length && body[start] !== 0) start += 1;
      start += 1;
    }
    const data = body.slice(start);
    if (data.length) {
      tags.cover = { mime: sniffImageMime(data) ?? mime, data };
    }
  }
}

function encodeTextFrame(id: string, value: string): Uint8Array {
  // UTF-16LE with BOM (encoding 1): widest player compatibility in v2.3.
  const body = new Uint8Array(1 + 2 + value.length * 2);
  body[0] = 1;
  body[1] = 0xff;
  body[2] = 0xfe;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    body[3 + i * 2] = code & 0xff;
    body[4 + i * 2] = code >> 8;
  }
  return frame(id, body);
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

function commentFrame(value: string): Uint8Array {
  const text = encodeTextFrame("COMM", value).slice(10);
  const body = new Uint8Array(4 + 2 + (text.length - 1));
  body[0] = 1;
  body.set([0x65, 0x6e, 0x67], 1); // "eng"
  // Empty description: two zero bytes (UTF-16 terminator).
  body.set(text.slice(1), 6);
  return frame("COMM", body);
}

function coverFrame(cover: CoverArt): Uint8Array {
  const mimeBytes = new TextEncoder().encode(cover.mime);
  const body = new Uint8Array(1 + mimeBytes.length + 1 + 1 + 1 + cover.data.length);
  body[0] = 0; // latin1 description encoding
  body.set(mimeBytes, 1);
  let offset = 1 + mimeBytes.length;
  body[offset++] = 0; // mime terminator
  body[offset++] = 3; // picture type: front cover
  body[offset++] = 0; // empty description terminator
  body.set(cover.data, offset);
  return frame("APIC", body);
}

export function buildId3v23(tags: AudioTags): Uint8Array {
  const clean = sanitizeTags(tags);
  const frames: Uint8Array[] = [];
  if (clean.title) frames.push(encodeTextFrame("TIT2", clean.title));
  if (clean.artist) frames.push(encodeTextFrame("TPE1", clean.artist));
  if (clean.album) frames.push(encodeTextFrame("TALB", clean.album));
  if (clean.track) frames.push(encodeTextFrame("TRCK", clean.track));
  if (clean.year) frames.push(encodeTextFrame("TYER", clean.year));
  if (clean.genre) frames.push(encodeTextFrame("TCON", clean.genre));
  if (clean.comment) frames.push(commentFrame(clean.comment));
  if (clean.cover) frames.push(coverFrame(clean.cover));
  const bodyLength = frames.reduce((sum, f) => sum + f.length, 0);
  const out = new Uint8Array(10 + bodyLength);
  out.set([0x49, 0x44, 0x33, 3, 0, 0], 0); // "ID3" v2.3.0, no flags
  writeSyncsafe(out, 6, bodyLength);
  let offset = 10;
  for (const f of frames) {
    out.set(f, offset);
    offset += f.length;
  }
  return out;
}

/** MP3 with a fresh ID3v2.3 tag; audio frames preserved byte-exact. */
export function writeMp3Tags(bytes: Uint8Array, tags: AudioTags): Uint8Array {
  const audio = mp3AudioBytes(bytes);
  const tag = buildId3v23(tags);
  const out = new Uint8Array(tag.length + audio.length);
  out.set(tag, 0);
  out.set(audio, tag.length);
  return out;
}

export function stripMp3Tags(bytes: Uint8Array): Uint8Array {
  return mp3AudioBytes(bytes);
}

/* ------------------------------ WAV / INFO ------------------------------ */

type WavChunk = { id: string; start: number; size: number; total: number };

function wavChunks(bytes: Uint8Array): WavChunk[] {
  const chunks: WavChunk[] = [];
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset, 4);
    const size =
      (bytes[offset + 4] ?? 0) |
      ((bytes[offset + 5] ?? 0) << 8) |
      ((bytes[offset + 6] ?? 0) << 16) |
      ((bytes[offset + 7] ?? 0) << 24);
    const total = 8 + size + (size % 2);
    if (size < 0 || offset + 8 + size > bytes.length) break;
    chunks.push({ id, start: offset, size, total });
    offset += total;
  }
  return chunks;
}

function isInfoList(bytes: Uint8Array, chunk: WavChunk): boolean {
  return chunk.id === "LIST" && chunk.size >= 4 && ascii(bytes, chunk.start + 8, 4) === "INFO";
}

const INFO_FIELDS: Record<string, keyof AudioTags> = {
  INAM: "title",
  IART: "artist",
  IPRD: "album",
  ITRK: "track",
  ICRD: "year",
  IGNR: "genre",
  ICMT: "comment",
};

export function parseWavTags(bytes: Uint8Array): AudioTags {
  const tags: AudioTags = { ...EMPTY_TAGS };
  for (const chunk of wavChunks(bytes)) {
    if (!isInfoList(bytes, chunk)) continue;
    let offset = chunk.start + 12;
    const end = chunk.start + 8 + chunk.size;
    while (offset + 8 <= end) {
      const id = ascii(bytes, offset, 4);
      const size =
        (bytes[offset + 4] ?? 0) |
        ((bytes[offset + 5] ?? 0) << 8) |
        ((bytes[offset + 6] ?? 0) << 16) |
        ((bytes[offset + 7] ?? 0) << 24);
      if (size < 0 || offset + 8 + size > end) break;
      const field = INFO_FIELDS[id];
      if (field && field !== "cover" && !tags[field]) {
        const raw = bytes.slice(offset + 8, offset + 8 + size);
        // INFO text is usually latin1/UTF-8; decode UTF-8, fall back latin1.
        let value = "";
        try {
          value = new TextDecoder("utf-8", { fatal: true }).decode(raw);
        } catch {
          value = decodeLatin1(raw);
        }
        tags[field] = value.replace(/\0+$/g, "").trim();
      }
      offset += 8 + size + (size % 2);
    }
  }
  return sanitizeTags(tags);
}

function infoChunk(tags: AudioTags): Uint8Array | null {
  const entries: Array<[string, string]> = [
    ["INAM", tags.title],
    ["IART", tags.artist],
    ["IPRD", tags.album],
    ["ITRK", tags.track],
    ["ICRD", tags.year],
    ["IGNR", tags.genre],
    ["ICMT", tags.comment],
  ];
  const present = entries.filter(([, value]) => value);
  if (!present.length) return null;
  const subChunks = present.map(([id, value]) => {
    const text = new TextEncoder().encode(value);
    const size = text.length + 1; // null-terminated
    const chunk = new Uint8Array(8 + size + (size % 2));
    for (let i = 0; i < 4; i++) chunk[i] = id.charCodeAt(i);
    chunk[4] = size & 0xff;
    chunk[5] = (size >> 8) & 0xff;
    chunk[6] = (size >> 16) & 0xff;
    chunk[7] = (size >> 24) & 0xff;
    chunk.set(text, 8);
    return chunk;
  });
  const bodyLength = 4 + subChunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(8 + bodyLength + (bodyLength % 2));
  out.set([0x4c, 0x49, 0x53, 0x54], 0); // LIST
  out[4] = bodyLength & 0xff;
  out[5] = (bodyLength >> 8) & 0xff;
  out[6] = (bodyLength >> 16) & 0xff;
  out[7] = (bodyLength >> 24) & 0xff;
  out.set([0x49, 0x4e, 0x46, 0x4f], 8); // INFO
  let offset = 12;
  for (const chunk of subChunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function rebuildWav(bytes: Uint8Array, info: Uint8Array | null): Uint8Array {
  const chunks = wavChunks(bytes);
  const parts: Uint8Array[] = [];
  let inserted = false;
  for (const chunk of chunks) {
    if (isInfoList(bytes, chunk)) {
      if (info && !inserted) {
        parts.push(info);
        inserted = true;
      }
      continue; // old INFO dropped (replaced above, or stripped)
    }
    if (chunk.id === "data" && info && !inserted) {
      parts.push(info);
      inserted = true;
    }
    parts.push(bytes.slice(chunk.start, chunk.start + chunk.total));
  }
  if (info && !inserted) parts.push(info);
  const bodyLength = 4 + parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(8 + bodyLength);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  out[4] = bodyLength & 0xff;
  out[5] = (bodyLength >> 8) & 0xff;
  out[6] = (bodyLength >> 16) & 0xff;
  out[7] = (bodyLength >> 24) & 0xff;
  out.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  let offset = 12;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** WAV with LIST INFO tags; every other chunk preserved byte-exact. */
export function writeWavTags(bytes: Uint8Array, tags: AudioTags): Uint8Array {
  return rebuildWav(bytes, infoChunk(sanitizeTags(tags)));
}

export function stripWavTags(bytes: Uint8Array): Uint8Array {
  return rebuildWav(bytes, null);
}

/* ------------------------------- Dispatch ------------------------------- */

export function readTags(bytes: Uint8Array): { format: TagFormat; tags: AudioTags } | null {
  const format = detectTagFormat(bytes);
  if (!format) return null;
  return { format, tags: format === "mp3" ? parseMp3Tags(bytes) : parseWavTags(bytes) };
}

export function applyTags(bytes: Uint8Array, tags: AudioTags): Uint8Array | null {
  const format = detectTagFormat(bytes);
  if (format === "mp3") return writeMp3Tags(bytes, tags);
  if (format === "wav") return writeWavTags(bytes, tags);
  return null;
}

export function stripTags(bytes: Uint8Array): Uint8Array | null {
  const format = detectTagFormat(bytes);
  if (format === "mp3") return stripMp3Tags(bytes);
  if (format === "wav") return stripWavTags(bytes);
  return null;
}

export function hasAnyTag(tags: AudioTags): boolean {
  return Boolean(
    tags.title ||
    tags.artist ||
    tags.album ||
    tags.track ||
    tags.year ||
    tags.genre ||
    tags.comment ||
    tags.cover,
  );
}

export function tagSummary(tags: AudioTags): string {
  const parts = [
    tags.title && `Title: ${tags.title}`,
    tags.artist && `Artist: ${tags.artist}`,
    tags.album && `Album: ${tags.album}`,
    tags.track && `Track: ${tags.track}`,
    tags.year && `Year: ${tags.year}`,
    tags.genre && `Genre: ${tags.genre}`,
    tags.comment && `Comment: ${tags.comment}`,
    tags.cover && `Cover art: ${tags.cover.mime} (${Math.round(tags.cover.data.length / 1024)} KB)`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "No tags";
}

export function taggedFileName(originalName: string, tags: AudioTags, format: TagFormat): string {
  const base = (originalName.split(/[\\/]/).pop() ?? "").replace(/\.[^.]+$/, "").trim();
  const fromTags = [tags.artist, tags.title].filter(Boolean).join(" - ");
  const name = (fromTags || base || "audio").replace(/[\\/:*?"<>|]/g, "").trim() || "audio";
  return `${name.slice(0, 120)}.${format}`;
}
