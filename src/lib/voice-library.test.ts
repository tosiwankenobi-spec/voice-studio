import { describe, expect, it } from "vitest";
import {
  EXPIRING_ELEVEN_VOICE_REPLACEMENTS,
  elevenIdOf,
  elevenSelection,
  filterVoices,
  isPremiumSelection,
  normalizeElevenVoices,
  remapElevenVoiceId,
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
  it("remaps all 19 expiring Default voices to replacements", () => {
    const entries = Object.entries(EXPIRING_ELEVEN_VOICE_REPLACEMENTS);
    expect(entries).toHaveLength(19);
    for (const [oldId, newId] of entries) {
      expect(remapElevenVoiceId(oldId)).toBe(newId);
      expect(elevenIdOf(`eleven:${oldId}`)).toBe(newId);
      expect(elevenSelection(oldId)).toBe(`eleven:${newId}`);
      expect(newId).not.toBe(oldId);
    }
    // Daniel's expiring ID ends F9, not F3.
    expect(remapElevenVoiceId("onwK4e9ZLuTAKqWW03F9")).toBe("fnYMz3F5gMEDGMWcH1ex");
    expect(remapElevenVoiceId("abc1234567")).toBe("abc1234567");
  });
  it("normalize remaps expiring voices and dedupes against replacements", () => {
    const onlyOld = normalizeElevenVoices({
      voices: [{ voice_id: "nPczCjzI2devNBz1zQrb", name: "Brian", category: "premade", labels: {} }],
    });
    expect(onlyOld).toHaveLength(1);
    expect(onlyOld[0]!.id).toBe("8dEUmyPMdDdK91vboYih");

    const both = normalizeElevenVoices({
      voices: [
        { voice_id: "nPczCjzI2devNBz1zQrb", name: "Brian", category: "premade", preview_url: "https://x.test/brian.mp3", labels: {} },
        { voice_id: "8dEUmyPMdDdK91vboYih", name: "Sawyer", category: "premade", preview_url: "https://x.test/sawyer.mp3", labels: {} },
      ],
    });
    expect(both).toHaveLength(1);
    expect(both[0]!.name).toBe("Sawyer");
    expect(both[0]!.previewUrl).toContain("sawyer");

    const reversed = normalizeElevenVoices({
      voices: [
        { voice_id: "8dEUmyPMdDdK91vboYih", name: "Sawyer", category: "premade", labels: {} },
        { voice_id: "nPczCjzI2devNBz1zQrb", name: "Brian", category: "premade", labels: {} },
      ],
    });
    expect(reversed).toHaveLength(1);
    expect(reversed[0]!.name).toBe("Sawyer");
  });
});

describe("isPremiumSelection (all voices in every project picker)", () => {
  it("premium library and copied voices price at the premium rate; stock does not", () => {
    expect(isPremiumSelection(elevenSelection("abc1234567"))).toBe(true);
    expect(isPremiumSelection("saved:11111111-2222-3333-4444-555555555555")).toBe(true);
    expect(isPremiumSelection("Kore")).toBe(false);
  });
});
