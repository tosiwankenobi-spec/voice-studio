import { z } from "zod";

export const draftSceneSchema = z.object({
  id: z.string(), narration: z.string(), imagePrompt: z.string(), motion: z.string(),
  image: z.string().optional(), audio: z.string().optional(), video: z.string().optional(),
  imageFinal: z.boolean().optional(), seconds: z.number().optional(), jobId: z.string().optional(),
});
export type DraftScene = z.infer<typeof draftSceneSchema> & { busy?: string | undefined };
export const draftSettingsSchema = z.object({
  format: z.enum(["16:9", "9:16", "1:1"]).default("16:9"),
  captions: z.enum(["none", "karaoke", "subtitle", "bold"]).catch("karaoke"),
  useBrand: z.boolean().default(true), aiLabel: z.boolean().default(true),
  dubLang: z.string().default("fr"),
});
export type DraftSettings = z.infer<typeof draftSettingsSchema>;
export type DraftContent = { script: string; look: string; voice: string; scenes: DraftScene[]; settings: DraftSettings };

/** Only finished pictures and durable media paths belong in a synced snapshot. */
export async function durableScenes(scenes: DraftScene[], store: (url: string) => Promise<string>) {
  const result: z.infer<typeof draftSceneSchema>[] = [];
  for (const scene of scenes) {
    const clean = draftSceneSchema.parse(scene);
    delete clean.image; delete clean.audio; delete clean.video;
    if (scene.image && scene.imageFinal) clean.image = await store(scene.image);
    if (scene.audio) clean.audio = await store(scene.audio);
    if (scene.video) clean.video = await store(scene.video);
    result.push(clean);
  }
  return result;
}

export function assertDraftRevision(saved: boolean) {
  if (!saved) throw new Error("This draft changed on another device. Open the latest version or save a copy.");
}

export function draftLink(origin: string, id: string) {
  const url = new URL("/video", origin);
  url.searchParams.set("draft", id);
  return url.href;
}

export function draftSearch(search: Record<string, unknown>): { draft?: string } {
  const id = search["draft"];
  return typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? { draft: id } : {};
}

/** Stable snapshot: temporary progress and refreshed signed URLs never imply an edit. */
export function draftFingerprint(title: string, content: DraftContent, pathFor: (url: string) => string) {
  return JSON.stringify({
    title: title.trim().slice(0, 80) || "Untitled video",
    script: content.script, look: content.look, voice: content.voice,
    settings: draftSettingsSchema.parse(content.settings),
    scenes: content.scenes.map((scene) => {
      const clean = draftSceneSchema.parse(scene);
      delete clean.image; delete clean.audio; delete clean.video;
      if (scene.image && scene.imageFinal) clean.image = pathFor(scene.image);
      if (scene.audio) clean.audio = pathFor(scene.audio);
      if (scene.video) clean.video = pathFor(scene.video);
      return clean;
    }),
  });
}