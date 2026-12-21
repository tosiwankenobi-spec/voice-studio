/** Long-form speech: split scripts over the per-request provider cap and stitch the audio back. */
export const MAX_TTS_REQUEST_CHARS = 5000;
export const MAX_LONG_FORM_CHARS = 50000;

/**
 * Split text into chunks of at most `max` characters, preferring paragraph,
 * then sentence, then clause/word boundaries so prosody survives the joins.
 * A single word longer than `max` is hard-split (the only lossy case).
 */
export function chunkText(text: string, max = MAX_TTS_REQUEST_CHARS): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (max < 1) throw new Error("Chunk size must be positive.");
  if (clean.length <= max) return [clean];

  const units: string[] = [];
  for (const para of clean.split(/\n{2,}/)) {
    const p = para.trim();
    if (!p) continue;
    if (p.length <= max) {
      units.push(p);
      continue;
    }
    const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
    for (const part of segmenter.segment(p)) {
      const sentence = part.segment.trim();
      if (!sentence) continue;
      if (sentence.length <= max) units.push(sentence);
      else units.push(...splitLong(sentence, max));
    }
  }

  const chunks: string[] = [];
  let current = "";
  for (const unit of units) {
    if (!current) current = unit;
    else if (current.length + 1 + unit.length <= max) current += ` ${unit}`;
    else {
      chunks.push(current);
      current = unit;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function splitLong(sentence: string, max: number): string[] {
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    // Prefer the last clause break, then the last space, inside the window.
    let cut = Math.max(
      window.lastIndexOf(", "),
      window.lastIndexOf("; "),
      window.lastIndexOf(" — "),
      window.lastIndexOf(" – "),
    );
    if (cut < max * 0.4) cut = window.lastIndexOf(" ");
    if (cut <= 0) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

type WavParts = { header: Uint8Array; data: Uint8Array; fmt: Uint8Array };

function parseWav(bytes: Uint8Array): WavParts | null {
  if (bytes.length < 44) return null;
  const tag = (o: number) => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fmt: Uint8Array | null = null;
  let data: Uint8Array | null = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > bytes.length) break;
    if (id === "fmt ") fmt = bytes.subarray(start, start + size);
    if (id === "data") data = bytes.subarray(start, start + size);
    offset = start + size + (size % 2);
  }
  if (!fmt || !data) return null;
  return { header: bytes.subarray(0, 44), data, fmt };
}

/**
 * A silent WAV chunk in exactly the format of `like`, so stitchAudio can
 * join it between spoken chunks (emotion-tag [pause] segments). Returns
 * null when `like` isn't a parseable WAV.
 */
export function silenceWavLike(like: Uint8Array, seconds: number): Uint8Array | null {
  const parsed = parseWav(like);
  if (!parsed || !(seconds > 0)) return null;
  const fmt = new DataView(parsed.fmt.buffer, parsed.fmt.byteOffset, parsed.fmt.byteLength);
  const channels = fmt.getUint16(2, true);
  const sampleRate = fmt.getUint32(4, true);
  const bitsPerSample = fmt.getUint16(14, true);
  if (!channels || !sampleRate || !bitsPerSample) return null;
  const bytesPerFrame = channels * Math.ceil(bitsPerSample / 8);
  const dataBytes = Math.round(seconds * sampleRate) * bytesPerFrame;
  const out = new Uint8Array(44 + dataBytes);
  out.set(parsed.header.subarray(0, 44), 0);
  const view = new DataView(out.buffer);
  view.setUint32(4, 36 + dataBytes, true);
  // fmt chunk size may exceed the 16 bytes in the copied 44-byte header;
  // normalize to a plain 16-byte PCM fmt so the header stays truthful.
  view.setUint32(16, 16, true);
  out.set(parsed.fmt.subarray(0, 16), 20);
  out.set([0x64, 0x61, 0x74, 0x61], 36); // "data"
  view.setUint32(40, dataBytes, true);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/**
 * Join provider audio chunks into one file. MP3 frames concatenate directly;
 * WAV chunks must share a format and are re-headed with the summed data size.
 */
export function stitchAudio(chunks: Uint8Array[], mime: string): Uint8Array {
  if (!chunks.length) throw new Error("No audio to stitch.");
  if (chunks.length === 1) return chunks[0]!;
  if (mime.includes("mpeg") || mime.includes("mp3")) return concat(chunks);
  const parsed = chunks.map(parseWav);
  if (parsed.some((p) => !p))
    throw new Error("Long-form audio came back in a format that cannot be joined.");
  const first = parsed[0]!;
  const fmtKey = (p: WavParts) => [...p.fmt].join(",");
  if (parsed.some((p) => fmtKey(p!) !== fmtKey(first)))
    throw new Error("Long-form audio chunks have mismatched formats.");
  const data = concat(parsed.map((p) => p!.data));
  const header = new Uint8Array(first.header);
  const view = new DataView(header.buffer);
  view.setUint32(4, 36 + data.length, true);
  view.setUint32(40, data.length, true);
  return concat([header, data]);
}
