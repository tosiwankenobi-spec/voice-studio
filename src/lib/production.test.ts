import { describe, expect, it } from "vitest";
import { estimatedSceneCount, estimateProduction } from "./production";

describe("one-click video production", () => {
  it("estimates about 25 spoken words per scene, with at least one scene", () => {
    expect(estimatedSceneCount("")).toBe(1);
    expect(estimatedSceneCount("One short sentence.")).toBe(1);
    expect(estimatedSceneCount(Array(50).fill("word").join(" "))).toBe(2);
  });

  it("includes planning, per-scene speech and pictures in a new stock-voice estimate", () => {
    const script = Array(50).fill("word").join(" ");
    expect(estimateProduction(script, [], false)).toEqual({
      scenes: 2,
      credits: 12,
      exact: false,
    });
  });

  it("uses cloned-voice pricing for a new production", () => {
    const script = Array(50).fill("extraordinary").join(" ");
    expect(estimateProduction(script, [], true)).toEqual({
      scenes: 2,
      credits: 14,
      exact: false,
    });
  });

  it("charges only for missing narration and pictures after planning", () => {
    const scenes = [
      { narration: "a".repeat(1000), audio: "ready", image: "ready" },
      { narration: "b".repeat(1000), audio: undefined, image: "ready" },
      { narration: "c".repeat(1001), audio: "ready", image: undefined },
    ];
    expect(estimateProduction("ignored", scenes, false)).toEqual({
      scenes: 3,
      credits: 5,
      exact: true,
    });
  });

  it("makes exporting an already finished production free", () => {
    const scenes = [{ narration: "Done", audio: "ready", image: "ready" }];
    expect(estimateProduction("", scenes, false)).toEqual({ scenes: 1, credits: 0, exact: true });
  });
});
