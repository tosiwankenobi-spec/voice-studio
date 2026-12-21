import { describe, expect, it } from "vitest";
import {
  MAX_TAG_SEGMENTS,
  hasEmotionTags,
  parseTaggedScript,
  previewSlice,
  segmentDelivery,
  spokenChars,
  spokenText,
} from "./emotion-tags";
import { silenceWavLike, stitchAudio } from "./long-form";
import { parseDialogue } from "./dialogue";
import { DEFAULT_DELIVERY } from "./take-delivery";

describe("emotion tag parser", () => {
  it("segments by tag and never includes tags in spoken text", () => {
    const segs = parseTaggedScript("[calm] Welcome back. [whispers] A secret. [excited] Go!");
    expect(segs.map((s) => s.text)).toEqual(["Welcome back.", "A secret.", "Go!"]);
    expect(segs.map((s) => s.tags.map((t) => t.tag))).toEqual([
      ["calm"],
      ["whispers"],
      ["excited"],
    ]);
    expect(spokenText("[calm] Welcome back. [whispers] A secret.")).toBe("Welcome back. A secret.");
  });

  it("tags do not count toward spoken characters / credits", () => {
    expect(spokenChars("[whispers] Hello there")).toBe("Hello there".length);
    expect(spokenChars("[excited] [pause] [slow] Hi")).toBe(2);
  });

  it("strips unknown short stage directions instead of speaking them", () => {
    expect(spokenText("[dramatic sigh] Well then. [door creaks] Come in.")).toBe(
      "Well then. Come in.",
    );
  });

  it("keeps long bracketed script text", () => {
    const script = "[see the appendix for the full list of sources] Thanks.";
    expect(spokenText(script)).toContain("appendix");
  });

  it("handles nested/double brackets and aliases", () => {
    const segs = parseTaggedScript("[[whisper]] Quiet now. [happy] Yay!");
    expect(segs[0]!.tags.map((t) => t.tag)).toEqual(["whispers"]);
    expect(segs[1]!.tags.map((t) => t.tag)).toEqual(["cheerful"]);
  });

  it("pause becomes silence before the next segment; trailing pause drops", () => {
    const segs = parseTaggedScript("Wait. [pause] Go. [long pause]");
    expect(segs).toHaveLength(2);
    expect(segs[1]!.pauseBefore).toBeCloseTo(0.7);
    const long = parseTaggedScript("Wait. [long pause] Go.");
    expect(long[1]!.pauseBefore).toBeCloseTo(1.5);
  });

  it("[natural] resets emotion and pace", () => {
    const segs = parseTaggedScript("[excited] [fast] Wow! [natural] Back to normal.");
    expect(segs[1]!.tags).toEqual([]);
    expect(segmentDelivery({ ...DEFAULT_DELIVERY, emotion: "warm" }, segs[1]!)?.emotion).toBe(
      "warm",
    );
  });

  it("segment delivery merges tag emotion/pace over base", () => {
    const [seg] = parseTaggedScript("[sad] [slow] Oh no.");
    const d = segmentDelivery(DEFAULT_DELIVERY, seg!);
    expect(d?.emotion).toBe("sad");
    expect(d?.pace).toBe("slower");
  });

  it("caps segments so tag spam cannot blow up provider calls", () => {
    const script = Array.from({ length: MAX_TAG_SEGMENTS + 5 }, (_, i) =>
      i % 2 ? `[calm] Line ${i}.` : `[excited] Line ${i}.`,
    ).join(" ");
    expect(() => parseTaggedScript(script)).toThrow(/Too many emotion tags/);
  });

  it("injection-ish brackets cannot smuggle direction or speech", () => {
    // A fake break/SSML tag is short bracket text: stripped, never spoken,
    // and never passed through as provider markup.
    expect(spokenText('[break time] Hello <break time="9s"/> world')).toBe(
      'Hello <break time="9s"/> world',
    );
    expect(hasEmotionTags("plain script")).toBe(false);
    expect(hasEmotionTags("[whispers] hi")).toBe(true);
  });

  it("preview slice keeps leading tags but caps spoken chars", () => {
    const p = previewSlice("[whispers] This is a secret first line. Second line here.", 200);
    expect(p).toBe("[whispers] This is a secret first line.");
    expect(spokenChars(p)).toBeLessThanOrEqual(200);
  });
});

describe("pause silence WAV", () => {
  function wav(seconds: number, sampleRate = 24000, channels = 1, bits = 16): Uint8Array {
    const bytesPerFrame = channels * (bits / 8);
    const data = Math.round(seconds * sampleRate) * bytesPerFrame;
    const out = new Uint8Array(44 + data);
    const v = new DataView(out.buffer);
    const put = (o: number, s: string) =>
      [...s].forEach((c, i) => out.set([c.charCodeAt(0)], o + i));
    put(0, "RIFF");
    v.setUint32(4, 36 + data, true);
    put(8, "WAVE");
    put(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, channels, true);
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * bytesPerFrame, true);
    v.setUint16(32, bytesPerFrame, true);
    v.setUint16(34, bits, true);
    put(36, "data");
    v.setUint32(40, data, true);
    out.fill(7, 44);
    return out;
  }

  it("builds silence in the same format that stitches between chunks", () => {
    const a = wav(1);
    const silence = silenceWavLike(a, 0.7)!;
    expect(silence).not.toBeNull();
    expect(silence.length).toBe(44 + Math.round(0.7 * 24000) * 2);
    expect(silence.slice(44).every((b) => b === 0)).toBe(true);
    const joined = stitchAudio([a, silence, wav(1)], "audio/wav");
    const view = new DataView(joined.buffer, joined.byteOffset, joined.byteLength);
    expect(view.getUint32(40, true)).toBe(joined.length - 44);
  });

  it("returns null for non-WAV audio", () => {
    expect(silenceWavLike(new Uint8Array([1, 2, 3]), 1)).toBeNull();
  });
});

describe("dialogue + emotion tags", () => {
  it("a line starting with an emotion tag is not a new speaker", () => {
    const lines = parseDialogue(
      "HOST: Welcome.\n[whispers] This is secret.\nGUEST: [excited] Wow!",
    );
    expect(lines.map((l) => l.speaker)).toEqual(["Host", "Host", "Guest"]);
    expect(lines[1]!.text).toBe("[whispers] This is secret.");
    expect(spokenText(lines[2]!.text)).toBe("Wow!");
  });
});
