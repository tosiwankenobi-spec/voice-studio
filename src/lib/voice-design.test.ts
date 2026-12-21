import { describe, expect, it } from "vitest";
import { matchVoices, parseVoiceBrief } from "./voice-design";
import type { LibraryVoice } from "./voice-library";
import { presetInput } from "./voice-preset";
import { instantAnswer } from "./vera";
import { planFromQuestion } from "./vera-actions";

const library: LibraryVoice[] = [
  {
    id: "AbCdEfGh1234",
    name: "Maren",
    category: "premade",
    description: "Warm Canadian narrator for audiobooks",
    previewUrl: "https://example.com/maren.mp3",
    labels: { gender: "female", accent: "canadian", age: "middle_aged", use_case: "narration" },
  },
  {
    id: "ZyXwVuTs9876",
    name: "Bruno",
    category: "premade",
    description: "Deep gravelly movie trailer voice",
    previewUrl: null,
    labels: { gender: "male", accent: "american", age: "old", use_case: "advertisement" },
  },
];

describe("voice design matching", () => {
  it("parses gender, decade age, accent, traits and use case", () => {
    const brief = parseVoiceBrief("warm Canadian narrator, 40s, calm woman");
    expect(brief.gender).toBe("female");
    expect(brief.age).toBe("middle");
    expect(brief.accent).toBe("canadian");
    expect(brief.traits).toContain("warm");
    expect(brief.traits).toContain("calm");
    expect(brief.useCase).toBe("narration");
  });

  it("ranks the matching premium voice first with reasons", () => {
    const matches = matchVoices("warm Canadian narrator, 40s, calm", library);
    expect(matches[0]!.name).toBe("Maren");
    expect(matches[0]!.kind).toBe("premium");
    expect(matches[0]!.selection).toBe("eleven:AbCdEfGh1234");
    expect(matches[0]!.reasons.join(" ")).toMatch(/canadian/);
    expect(matches[0]!.style).toBe("Say calmly and slowly");
  });

  it("stock voices match without a library and stay honest about accents", () => {
    const matches = matchVoices("deep serious male narrator", []);
    expect(matches[0]!.kind).toBe("stock");
    expect(["Charon", "Orus"]).toContain(matches[0]!.name);
    const accented = matchVoices("warm canadian narrator", []);
    expect(accented[0]!.reasons.join(" ")).toMatch(/accent-neutral/);
  });

  it("designed premium castings save as presets; cloned selections cannot", () => {
    expect(
      presetInput("Maren — warm narrator", { voice: "eleven:AbCdEfGh1234", style: "Say warmly" }),
    ).toEqual({ name: "Maren — warm narrator", voice: "eleven:AbCdEfGh1234", style: "Say warmly" });
    expect(() => presetInput("Mine", { voice: "saved:abc", style: "" })).toThrow();
  });
});

describe("Vera cues for tags and voice design", () => {
  it("'make it whisper the last line' gets emotion-tag guidance, not a plan", () => {
    expect(planFromQuestion("make it whisper the last line")).toBeNull();
    const instant = instantAnswer("make it whisper the last line", "/voice");
    expect(instant?.topicId).toBe("emotion-tags");
    expect(instant?.text).toMatch(/\[whispers\]/);
  });

  it("'find me a warm narrator voice' gets voice design, not a narration plan", () => {
    expect(planFromQuestion("find me a warm narrator voice")).toBeNull();
    const instant = instantAnswer("find me a warm narrator voice", "/voice");
    expect(instant?.topicId).toBe("voice-design");
    expect(instant?.actions.map((a) => a.route)).toContain("/voice");
  });
});
