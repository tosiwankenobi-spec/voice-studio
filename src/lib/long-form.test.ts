import { describe, expect, it } from "vitest";
import { chunkText, stitchAudio } from "./long-form";
import { encodeMp3Samples } from "./mp3";

describe("long-form chunking", () => {
  it("leaves short text as one chunk", () => {
    expect(chunkText("Hello there.")).toEqual(["Hello there."]);
    expect(chunkText("   ")).toEqual([]);
  });
  it("splits over-cap text at sentence boundaries, every chunk within cap", () => {
    const sentence = "The quick brown fox jumps over the lazy dog near Regina. ";
    const text = sentence.repeat(200).trim(); // ~11,600 chars
    const chunks = chunkText(text, 5000);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(5000);
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
    for (const c of chunks.slice(0, -1)) expect(c.endsWith(".")).toBe(true);
  });
  it("hard-splits a single over-long sentence without losing words", () => {
    const text = Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ");
    const chunks = chunkText(text, 500);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(500);
    expect(chunks.join(" ")).toBe(text);
  });
});

function wav(data: number[], sampleRate = 44100) {
  const bytes = new Uint8Array(44 + data.length);
  const view = new DataView(bytes.buffer);
  const tag = (o: number, s: string) =>
    [...s].forEach((c, i) => bytes.set([c.charCodeAt(0)], o + i));
  tag(0, "RIFF");
  view.setUint32(4, 36 + data.length, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, data.length, true);
  bytes.set(data, 44);
  return bytes;
}

describe("audio stitching", () => {
  it("re-heads joined WAV chunks with the summed data size", () => {
    const joined = stitchAudio([wav([1, 2, 3, 4]), wav([5, 6])], "audio/wav");
    expect(joined.length).toBe(50);
    const view = new DataView(joined.buffer);
    expect(view.getUint32(40, true)).toBe(6);
    expect([...joined.subarray(44)]).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it("concatenates MP3 chunks and rejects mismatched WAV formats", () => {
    expect([...stitchAudio([new Uint8Array([1]), new Uint8Array([2, 3])], "audio/mpeg")]).toEqual([
      1, 2, 3,
    ]);
    expect(() => stitchAudio([wav([1, 2]), wav([3, 4], 22050)], "audio/wav")).toThrow("mismatched");
  });
});

describe("mp3 export", () => {
  it("encodes samples to a non-empty MPEG blob with a frame sync", async () => {
    const samples = new Float32Array(44100);
    for (let i = 0; i < samples.length; i++)
      samples[i] = Math.sin((2 * Math.PI * 440 * i) / 44100) * 0.5;
    const blob = encodeMp3Samples([samples], 44100);
    expect(blob.type).toBe("audio/mpeg");
    const bytes = new Uint8Array(
      await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(blob);
      }),
    );
    expect(bytes.length).toBeGreaterThan(1000);
    // ID3 tag or MPEG frame sync (0xFFEx)
    const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
    const isFrame = bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0;
    expect(isId3 || isFrame).toBe(true);
  });
});
