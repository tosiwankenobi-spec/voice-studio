import { supabase } from "@/integrations/supabase/client";
import { draftSceneSchema, draftSettingsSchema, durableScenes, assertDraftRevision, type DraftContent } from "./video-draft";

// Session-local lookup avoids uploading unchanged media at each autosave. Rows contain paths, not signed URLs.
const mediaPaths = new Map<string, string>();

export async function saveDraft(userId: string, title: string, content: DraftContent, current: { id: string; revision: number } | null) {
  const uploaded: string[] = [];
  const newMappings: string[] = [];
  try {
    const scenes = await durableScenes(content.scenes, async (url) => {
      const known = mediaPaths.get(`${userId}:${url}`);
      if (known) return known;
      const response = await fetch(url);
      if (!response.ok) throw new Error("Couldn’t save a scene file. Try again.");
      const blob = await response.blob();
      const path = `${userId}/drafts/${crypto.randomUUID()}`;
      const { error } = await supabase.storage.from("clips").upload(path, blob, { contentType: blob.type || "application/octet-stream" });
      if (error) throw error;
      uploaded.push(path);
      newMappings.push(`${userId}:${url}`);
      mediaPaths.set(`${userId}:${url}`, path);
      return path;
    });
    const values = { title: title.trim().slice(0,80) || "Untitled video", script: content.script, look: content.look, voice: content.voice, scenes, settings: content.settings, revision: (current?.revision ?? 0) + 1 };
    const query = current
      ? supabase.from("video_drafts").update(values).eq("id",current.id).eq("revision",current.revision)
      : supabase.from("video_drafts").insert(values);
    const { data, error } = await query.select("id,revision").maybeSingle();
    if (error) throw error;
    assertDraftRevision(!!data);
    if (!data) throw new Error("Couldn’t save draft.");
    return data;
  } catch (error) {
    newMappings.forEach((key)=>mediaPaths.delete(key));
    if (uploaded.length) await supabase.storage.from("clips").remove(uploaded);
    throw error;
  }
}

export async function openDraft(userId: string, id: string) {
  const { data, error } = await supabase.from("video_drafts").select("*").eq("id",id).single();
  if (error) throw error;
  const scenes = await Promise.all(draftSceneSchema.array().parse(data.scenes).map(async (scene) => {
    for (const kind of ["image", "audio", "video"] as const) {
      const path = scene[kind];
      if (!path) continue;
      if (!path.startsWith(`${userId}/`)) throw new Error("This draft has an unavailable scene file.");
      const { data: file, error: fileError } = await supabase.storage.from("clips").createSignedUrl(path, 21600);
      if (fileError) throw fileError;
      mediaPaths.set(`${userId}:${file.signedUrl}`, path);
      scene[kind] = file.signedUrl;
    }
    return scene;
  }));
  return { id: data.id, revision: data.revision, title: data.title, content: { script: data.script, look: data.look, voice: data.voice, scenes, settings: draftSettingsSchema.parse(data.settings) } };
}