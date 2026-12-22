import { describe, expect, it } from "vitest";
import {
  EMPTY_TAGS,
  applyTags,
  detectTagFormat,
  hasAnyTag,
  mp3AudioBytes,
  parseMp3Tags,
  parseWavTags,
  readTags,
  sanitizeTags,
  stripTags,
  tagSummary,
  taggedFileName,
  writeMp3Tags,
  writeWavTags,
  type AudioTags,
} from "./tag-editor";

/** Fake MP3: a few MPEG frame-sync-ish bytes as "audio". */
function fakeMp3(): Uint8Array {
  const audio = new Uint8Array(256);
  for (let i = 0; i < audio.length; i++) audio[i] = i % 64 === 0 ? 0xff : i % 64 === 1 ? 0xfb : i;
  return audio;
}

/** Minimal WAV: fmt + data chunks. */
function fakeWav(): Uint8Array {
  const data = new Uint8Array([0, 0, 100, 0, 0, 0, 200, 255, 0, 0, 50, 0]);
  const fmt = new Uint8Array(24);
  fmt.set([0x66, 0x6d, 0x74, 0x20], 0); // "fmt "
  fmt[4] = 16;
  fmt[8] = 1; // PCM
  fmt[10] = 1; // mono
  const dataChunk = new Uint8Array(8 + data.length);
  dataChunk.set([0x64, 0x61, 0x74, 0x61], 0); // "data"
  dataChunk[4] = data.length;
  dataChunk.set(data, 8);
  const body = 4 + fmt.length + dataChunk.length;
  const out = new Uint8Array(8 + body);
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  out[4] = body & 0xff;
  out[5] = (body >> 8) & 0xff;
  out.set([0x57, 0x41, 0x56, 0x45], 8);
  out.set(fmt, 12);
  out.set(dataChunk, 12 + fmt.length);
  return out;
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);

const TAGS: AudioTags = {
  title: "Café del Mar — Tëst",
  artist: "Jeff Tuttosi",
  album: "Verolane Sessions",
  track: "3/12",
  year: "2026",
  genre: "Podcast",
  comment: "Recorded in Regina",
  cover: { mime: "image/jpeg", data: JPEG },
};

describe("tag-editor detection + sanitize", () => {
  it("detects mp3/wav and rejects junk", () => {
    expect(detectTagFormat(fakeMp3())).toBe("mp3");
    expect(detectTagFormat(fakeWav())).toBe("wav");
    expect(detectTagFormat(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(readTags(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(applyTags(new Uint8Array([1, 2, 3]), TAGS)).toBeNull();
  });

  it("sanitizes fields and cover", () => {
    const clean = sanitizeTags({
      title: "  Hi\0there  ",
      cover: { mime: "image/gif", data: PNG },
    });
    expect(clean.title).toBe("Hithere");
    expect(clean.cover?.mime).toBe("image/png"); // sniffed, not claimed
    expect(
      sanitizeTags({ cover: { mime: "image/jpeg", data: new Uint8Array([1]) } }).cover,
    ).toBeNull();
    expect(hasAnyTag(EMPTY_TAGS)).toBe(false);
    expect(hasAnyTag(TAGS)).toBe(true);
  });
});

describe("MP3 ID3v2.3", () => {
  it("write/parse roundtrip incl. unicode + cover", () => {
    const tagged = writeMp3Tags(fakeMp3(), TAGS);
    expect(tagged.slice(0, 3)).toEqual(new Uint8Array([0x49, 0x44, 0x33]));
    expect(tagged[3]).toBe(3); // v2.3
    const parsed = parseMp3Tags(tagged);
    expect(parsed.title).toBe(TAGS.title);
    expect(parsed.artist).toBe(TAGS.artist);
    expect(parsed.album).toBe(TAGS.album);
    expect(parsed.track).toBe("3/12");
    expect(parsed.year).toBe("2026");
    expect(parsed.genre).toBe("Podcast");
    expect(parsed.comment).toBe("Recorded in Regina");
    expect(parsed.cover?.mime).toBe("image/jpeg");
    expect(parsed.cover?.data).toEqual(JPEG);
  });

  it("preserves audio frames byte-exact and re-tagging replaces", () => {
    const audio = fakeMp3();
    const once = writeMp3Tags(audio, TAGS);
    expect(mp3AudioBytes(once)).toEqual(audio);
    const twice = writeMp3Tags(once, { ...EMPTY_TAGS, title: "New" });
    expect(mp3AudioBytes(twice)).toEqual(audio);
    expect(parseMp3Tags(twice).title).toBe("New");
    expect(parseMp3Tags(twice).artist).toBe("");
  });

  it("strip removes ID3v2 and ID3v1, leaving only audio", () => {
    const audio = fakeMp3();
    const v1 = new Uint8Array(128);
    v1.set([0x54, 0x41, 0x47], 0); // TAG
    v1.set(new TextEncoder().encode("Old Title"), 3);
    const withBoth = new Uint8Array([...writeMp3Tags(audio, TAGS), ...v1]);
    expect(stripTags(withBoth)).toEqual(audio);
    // ID3v1-only file still reads.
    const v1Only = new Uint8Array([...audio, ...v1]);
    expect(parseMp3Tags(v1Only).title).toBe("Old Title");
    expect(stripTags(v1Only)).toEqual(audio);
  });

  it("empty tags write a bare header that parses empty", () => {
    const tagged = writeMp3Tags(fakeMp3(), EMPTY_TAGS);
    expect(hasAnyTag(parseMp3Tags(tagged))).toBe(false);
    expect(tagSummary(parseMp3Tags(tagged))).toBe("No tags");
  });
});

describe("WAV INFO", () => {
  it("write/parse roundtrip, other chunks byte-exact", () => {
    const wav = fakeWav();
    const tagged = writeWavTags(wav, { ...TAGS, cover: null });
    const parsed = parseWavTags(tagged);
    expect(parsed.title).toBe(TAGS.title);
    expect(parsed.artist).toBe(TAGS.artist);
    expect(parsed.album).toBe(TAGS.album);
    expect(parsed.track).toBe("3/12");
    expect(parsed.year).toBe("2026");
    expect(parsed.genre).toBe("Podcast");
    expect(parsed.comment).toBe("Recorded in Regina");
    expect(parsed.cover).toBeNull();
    // RIFF size matches file length.
    const riffSize =
      (tagged[4] ?? 0) |
      ((tagged[5] ?? 0) << 8) |
      ((tagged[6] ?? 0) << 16) |
      ((tagged[7] ?? 0) << 24);
    expect(riffSize).toBe(tagged.length - 8);
    // fmt + data survive verbatim.
    expect(tagged.slice(tagged.length - 20)).toEqual(wav.slice(wav.length - 20));
  });

  it("re-tagging replaces INFO once; strip restores original bytes", () => {
    const wav = fakeWav();
    const once = writeWavTags(wav, { ...TAGS, cover: null });
    const twice = writeWavTags(once, { ...EMPTY_TAGS, title: "Only" });
    expect(parseWavTags(twice).title).toBe("Only");
    expect(parseWavTags(twice).artist).toBe("");
    expect(stripTags(twice)).toEqual(wav);
    expect(stripTags(wav)).toEqual(wav);
  });

  it("dispatch + filename + summary", () => {
    const read = readTags(writeWavTags(fakeWav(), { ...TAGS, cover: null }));
    expect(read?.format).toBe("wav");
    expect(taggedFileName("song.mp3", TAGS, "mp3")).toBe("Jeff Tuttosi - Café del Mar — Tëst.mp3");
    expect(taggedFileName("my/file.wav", EMPTY_TAGS, "wav")).toBe("file.wav");
    expect(tagSummary(TAGS)).toContain("Cover art: image/jpeg");
  });
});
