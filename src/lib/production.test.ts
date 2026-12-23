import { describe, expect, it } from "vitest";
import {
  estimatedSceneCount,
  estimateProduction,
  productionCostLabel,
} from "./production";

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
      maxScenes: 2,
      credits: 44,
      maxCredits: 44,
      exact: false,
    });
  });

  it("allows for planners splitting at sentence and clause boundaries", () => {
    const script = "A garden wakes at sunrise. A child waters the flowers, and the neighborhood blooms.";
    const estimate = estimateProduction(script, [], false);
    expect(estimate).toEqual({
      scenes: 1,
      maxScenes: 3,
      credits: 23,
      maxCredits: 65,
      exact: false,
    });
    expect(productionCostLabel(estimate)).toBe("≈ 23–65 credits");
  });

  it("uses cloned-voice pricing for a new production", () => {
    const script = Array(50).fill("extraordinary").join(" ");
    expect(estimateProduction(script, [], true)).toEqual({
      scenes: 2,
      maxScenes: 2,
      credits: 52,
      maxCredits: 52,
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
      maxScenes: 3,
      credits: 24,
      maxCredits: 24,
      exact: true,
    });
  });

  it("makes exporting an already finished production free", () => {
    const scenes = [{ narration: "Done", audio: "ready", image: "ready" }];
    const estimate = estimateProduction("", scenes, false);
    expect(estimate).toEqual({
      scenes: 1,
      maxScenes: 1,
      credits: 0,
      maxCredits: 0,
      exact: true,
    });
    expect(productionCostLabel(estimate)).toBe("Free");
  });
});
