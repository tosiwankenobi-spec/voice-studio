import { z } from "zod";

export const firstProjectSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["video", "podcast", "ad"]),
  script: z.string().max(60000).default(""),
  format: z.enum(["16:9", "9:16"]).default("16:9"),
  title: z.string().max(200).default(""),
  description: z.string().max(1500).default(""),
  store: z.string().max(80).default(""),
  seconds: z.union([z.literal(15), z.literal(30), z.literal(60)]).default(30),
}).superRefine((p, ctx) => {
  if (p.kind === "video" && !p.script.trim()) ctx.addIssue({ code: "custom", message: "Write or paste your narration first.", path: ["script"] });
  if (p.kind === "ad" && (!p.title.trim() || !p.description.trim())) ctx.addIssue({ code: "custom", message: "Add the product name and what makes it special.", path: ["title"] });
});
export type FirstProject = z.infer<typeof firstProjectSchema>;
export type FirstProjectKind = FirstProject["kind"];
export function firstProjectSearch(search: Record<string, unknown>): { project?: FirstProjectKind } {
  const value = search["project"];
  return value === "video" || value === "podcast" || value === "ad" ? { project: value } : {};
}
export const FIRST_PROJECTS = {
  video: { title: "Make a video", destination: "/video", steps: ["Your script", "Scenes and narration", "Export and save"] },
  podcast: { title: "Clean up a podcast", destination: "/editor", steps: ["Upload your episode", "Clean and listen", "Export and save"] },
  ad: { title: "Create a business ad", destination: "/ad", steps: ["Product and photos", "Review your ad", "Export and save"] },
} as const;

export function firstProjectKey(userId: string) { return `vocalis:first-project:${userId}`; }
export function readFirstProject(raw: string | null, kind: FirstProjectKind): FirstProject | null {
  if (!raw) return null;
  try { const result = firstProjectSchema.safeParse(JSON.parse(raw)); return result.success && result.data.kind === kind ? result.data : null; }
  catch { return null; }
}
export function activeProjectStep(completed: readonly boolean[]): number {
  const next = completed.findIndex((done) => !done);
  return next < 0 ? completed.length : next;
}