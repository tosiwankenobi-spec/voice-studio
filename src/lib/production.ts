import { requestCredits } from "./costs";

export type ProductionScene = {
  narration: string;
  audio?: string | undefined;
  image?: string | undefined;
};

export type ProductionEstimate = {
  scenes: number;
  credits: number;
  exact: boolean;
};

/** Scene planning aims for roughly 5–15 seconds, or about 25 spoken words, per scene. */
export function estimatedSceneCount(script: string) {
  const words = script.trim() ? script.trim().split(/\s+/).length : 0;
  return Math.max(1, Math.ceil(words / 25));
}

/**
 * Estimates a new production, or exactly prices the remaining work in an existing one.
 * Finished narration and pictures cost nothing again; every provider request is rounded separately.
 */
export function estimateProduction(
  script: string,
  scenes: readonly ProductionScene[],
  clonedVoice: boolean,
): ProductionEstimate {
  const kind = clonedVoice ? "cloned_tts" : "tts";
  if (scenes.length) {
    const speech = scenes.filter((s) => !s.audio).map((s) => s.narration.length);
    const images = scenes.filter((s) => !s.image).length;
    return {
      scenes: scenes.length,
      credits: requestCredits(kind, speech) + requestCredits("image", images),
      exact: true,
    };
  }

  const count = estimatedSceneCount(script);
  let remaining = script.length;
  const speech = Array.from({ length: count }, (_, index) => {
    const characters = index === count - 1 ? remaining : Math.floor(script.length / count);
    remaining -= characters;
    return characters;
  });
  return {
    scenes: count,
    credits:
      requestCredits("scene_planning", 1) +
      requestCredits(kind, speech) +
      requestCredits("image", count),
    exact: false,
  };
}
