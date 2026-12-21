import { supabase } from "@/integrations/supabase/client";
import type { CharacterAlignment } from "./captions";
import type { Json } from "@/integrations/supabase/types";

export async function saveScript(content: string, id?: string | null) {
  const title = content.trim().split(/\s+/).slice(0, 8).join(" ").slice(0, 80) || "Untitled script";
  if (id) {
    const { error } = await supabase.from("scripts").update({ content, title }).eq("id", id);
    if (error) throw error;
    return id;
  }
  const { data, error } = await supabase
    .from("scripts")
    .insert({ content, title })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export async function saveClip(opts: {
  dataUrl: string;
  voice: string;
  text: string;
  scriptId?: string | null;
  alignment?: CharacterAlignment | null;
}) {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("Sign in to save clips.");
  const blob = await (await fetch(opts.dataUrl)).blob();
  const ext = blob.type.includes("mpeg") ? "mp3" : "wav";
  const path = `${u.user.id}/${crypto.randomUUID()}.${ext}`;
  const up = await supabase.storage.from("clips").upload(path, blob, { contentType: blob.type });
  if (up.error) throw up.error;
  const row = {
    voice: opts.voice,
    text: opts.text.slice(0, 5000),
    storage_path: path,
    script_id: opts.scriptId ?? null,
  };
  let { error } = await supabase
    .from("clips")
    .insert({ ...row, alignment: (opts.alignment ?? null) as Json | null });
  // Tolerate a database where the alignment migration hasn't landed yet.
  if (error && /alignment/.test(error.message))
    ({ error } = await supabase.from("clips").insert(row));
  if (error) throw error;
  // Batch studio needs the private path (zip/Timeline handoff); existing
  // callers ignore the return value.
  return { path, ext };
}

/** Saves a browser recording (audio → clips, video → media) to private storage. */
export async function saveRecording(blob: Blob, name: string) {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("Sign in to save recordings.");
  const ext = (name.split(".").pop() || "webm").toLowerCase().replace(/[^a-z0-9]/g, "") || "webm";
  const isVideo = blob.type.startsWith("video/");
  const path = `${u.user.id}/${isVideo ? "videos/" : ""}${crypto.randomUUID()}.${ext}`;
  const up = await supabase.storage
    .from("clips")
    .upload(path, blob, { contentType: blob.type || "application/octet-stream" });
  if (up.error) throw up.error;
  const { error } = isVideo
    ? await supabase
        .from("media")
        .insert({ kind: "video", prompt: name.slice(0, 2000), storage_path: path })
    : await supabase
        .from("clips")
        .insert({ voice: "Recording", text: name.slice(0, 5000), storage_path: path });
  if (error) {
    await supabase.storage.from("clips").remove([path]);
    throw error;
  }
}

/** Saves a built-in sound/music bed (free, procedurally rendered WAV) to My Library. */
export async function saveSound(blob: Blob, name: string) {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("Sign in to save sounds.");
  const path = `${u.user.id}/sounds/${crypto.randomUUID()}.wav`;
  const up = await supabase.storage.from("clips").upload(path, blob, { contentType: "audio/wav" });
  if (up.error) throw up.error;
  const { error } = await supabase
    .from("clips")
    .insert({ voice: "Built-in sound", text: name.slice(0, 5000), storage_path: path });
  if (error) {
    await supabase.storage.from("clips").remove([path]);
    throw error;
  }
}

/** Saves an exported video without blocking its download if storage is unavailable. */
export async function saveVideo(blob: Blob, prompt: string) {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("Sign in to save videos.");
  const ext = blob.type.includes("mp4") ? "mp4" : "webm";
  const path = `${u.user.id}/videos/${crypto.randomUUID()}.${ext}`;
  const up = await supabase.storage
    .from("clips")
    .upload(path, blob, { contentType: blob.type || `video/${ext}` });
  if (up.error) throw up.error;
  const { error } = await supabase.from("media").insert({
    kind: "video",
    prompt: prompt.trim().slice(0, 2000) || "Vocalis video",
    storage_path: path,
  });
  if (error) {
    await supabase.storage.from("clips").remove([path]);
    throw error;
  }
}
