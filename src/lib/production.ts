import { costLabel, requestCredits } from "./costs";

export type ProductionScene = {
  narration: string;
  audio?: string | undefined;
  image?: string | undefined;
};

export type ProductionEstimate = {
  scenes: number;
  maxScenes: number;
  credits: number;
  maxCredits: number;
  exact: boolean;
};

/** Scene planning aims for roughly 5–15 seconds, or about 25 spoken words, per scene. */
export function estimatedSceneCount(script: string) {
  const words = script.trim() ? script.trim().split(/\s+/).length : 0;
  return Math.max(1, Math.ceil(words / 25));
}

function estimatedSceneMaximum(script: string, minimum: number) {
  // Planners may break long sentences at commas or semicolons, so clauses form a useful upper guide.
  const clauses = script.trim() ? script.split(/[.!?…]+|[,;:]+/).filter((s) => s.trim()).length : 0;
  return Math.max(minimum, clauses);
}

function estimateNewScenes(script: string, count: number, kind: "tts" | "cloned_tts") {
  let remaining = script.length;
  const speech = Array.from({ length: count }, (_, index) => {
    const characters = index === count - 1 ? remaining : Math.floor(script.length / count);
    remaining -= characters;
    return characters;
  });
  return (
    requestCredits("scene_planning", 1) +
    requestCredits(kind, speech) +
    requestCredits("image", count)
  );
}

/**
 * Estimates a new production as a range, or exactly prices remaining work in an existing one.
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
    const credits = requestCredits(kind, speech) + requestCredits("image", images);
    return { scenes: scenes.length, maxScenes: scenes.length, credits, maxCredits: credits, exact: true };
  }

  const count = estimatedSceneCount(script);
  const maximum = estimatedSceneMaximum(script, count);
  return {
    scenes: count,
    maxScenes: maximum,
    credits: estimateNewScenes(script, count, kind),
    maxCredits: estimateNewScenes(script, maximum, kind),
    exact: false,
  };
}

export function productionCostLabel(estimate: ProductionEstimate) {
  if (estimate.exact || estimate.credits === estimate.maxCredits) return costLabel(estimate.credits);
  return `≈ ${estimate.credits}–${estimate.maxCredits} credits`;
}
