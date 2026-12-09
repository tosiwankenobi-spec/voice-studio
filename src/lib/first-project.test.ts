import { expect, it } from "vitest";
import { FIRST_PROJECTS, activeProjectStep, firstProjectKey, firstProjectSchema, firstProjectSearch, readFirstProject } from "./first-project";
const id = "bc2b36f0-2b80-4bd1-bf3f-16945ecff132";
it("starts making videos in Video Studio with the chosen script and format", () => {
  const p = firstProjectSchema.parse({ id, kind: "video", script: "Welcome to my channel.", format: "9:16" });
  expect(FIRST_PROJECTS[p.kind].destination).toBe("/video");
  expect(readFirstProject(JSON.stringify(p), "video")?.script).toBe("Welcome to my channel.");
  expect(readFirstProject(JSON.stringify(p), "video")?.format).toBe("9:16");
});
it("starts podcast cleanup in the Recording Editor without requiring a script", () => {
  const p = firstProjectSchema.parse({ id, kind: "podcast" });
  expect(FIRST_PROJECTS[p.kind].destination).toBe("/editor");
  expect(readFirstProject(JSON.stringify(p), "podcast")?.kind).toBe("podcast");
});
it("starts business ads with product details and the chosen ad length", () => {
  const p = firstProjectSchema.parse({ id, kind: "ad", title: "Soy candle", description: "Hand poured in Regina.", store: "Verolane", seconds: 15 });
  expect(FIRST_PROJECTS[p.kind].destination).toBe("/ad");
  expect(readFirstProject(JSON.stringify(p), "ad")).toMatchObject({ title: "Soy candle", description: "Hand poured in Regina.", store: "Verolane", seconds: 15 });
});
it("does not apply another path's project or malformed setup", () => {
  expect(readFirstProject(JSON.stringify({ id, kind: "podcast" }), "video")).toBeNull();
  expect(readFirstProject("broken", "ad")).toBeNull();
  expect(firstProjectSchema.safeParse({ id, kind: "video", script: " " }).success).toBe(false);
  expect(firstProjectSchema.safeParse({ id, kind: "ad", title: "Missing details" }).success).toBe(false);
  expect(firstProjectKey("one")).not.toBe(firstProjectKey("two"));
});
it("only advances the guide when the preceding real work is complete", () => {
  expect(activeProjectStep([false, false, false])).toBe(0);
  expect(activeProjectStep([true, false, true])).toBe(1);
  expect(activeProjectStep([true, true, true])).toBe(3);
});
it("preserves only the three supported first-project choices through sign-in", () => {
  expect(firstProjectSearch({ project: "video" })).toEqual({ project: "video" });
  expect(firstProjectSearch({ project: "podcast" })).toEqual({ project: "podcast" });
  expect(firstProjectSearch({ project: "ad" })).toEqual({ project: "ad" });
  expect(firstProjectSearch({ project: "https://outside.example/" })).toEqual({});
});