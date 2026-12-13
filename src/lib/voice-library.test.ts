import { describe, expect, it } from "vitest";
import {
  elevenIdOf,
  elevenSelection,
  filterVoices,
  normalizeElevenVoices,
  voiceFacets,
} from "./voice-library";

const raw = {
  voices: [
    { voice_id: "abc1234567", name: "Rachel", category: "premade", description: "Calm narrator", preview_url: "https://x.test/r.mp3", labels: { gender: "female", accent: "american", age: "young" } },
    { voice_id: "def1234567", name: "Adam", category: "premade", labels: { gender: "male", accent: "british", age: "middle_aged" } },
    { voice_id: "ghi1234567", name: "Mine", category: "cloned", labels: {} },
    { voice_id: "bad", name: "Nope", category: "premade" },
  ],
};

describe("voice library", () => {
  it("normalizes and drops cloned/invalid", () => {
    const v = normalizeElevenVoices(raw);
    expect(v.map((x) => x.name)).toEqual(["Adam", "Rachel"]);
    expect(v[1]!.previewUrl).toContain("https://");
  });
  it("searches and filters", () => {
    const v = normalizeElevenVoices(raw);
    expect(filterVoices(v, { query: "calm female" }).map((x) => x.name)).toEqual(["Rachel"]);
    expect(filterVoices(v, { accent: "british" }).map((x) => x.name)).toEqual(["Adam"]);
    expect(voiceFacets(v, "gender")).toEqual(["female", "male"]);
  });
  it("selection encoding", () => {
    expect(elevenIdOf(elevenSelection("abc1234567"))).toBe("abc1234567");
    expect(elevenIdOf("Kore")).toBeNull();
  });
});
