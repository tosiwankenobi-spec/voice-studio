import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { encodeWavSamples } from "./audio";
import { encodeMp3Samples, type ExportFormat } from "./mp3";
import { normalizeChannels, type LoudnessPresetId, type LoudnessReport } from "./loudness";
import {
  parseTimelineProject,
  timelineExportPlan,
  type TimelineClip,
  type TimelineProject,
} from "./timeline";

/**
 * Timeline Studio storage: projects ride the existing private video_drafts
 * table (look = TIMELINE_MARKER) so no migration is needed; clips store
 * private storage paths and signed URLs are refreshed on open, exactly
 * like video drafts. Media bytes live in the private clips bucket (RLS).
 */
export const TIMELINE_MARKER = "__timeline__";

export type LibraryItem = {
  id: string;
  kind: "voice" | "image" | "video" | "script";
  name: string;
  path?: string;
  url?: string;
  text?: string;
};

export async function listLibraryForTimeline(): Promise<LibraryItem[]> {
  const [scripts, clips, media] = await Promise.all([
    supabase
      .from("scripts")
      .select("id,title,content")
      .order("updated_at", { ascending: false })
      .limit(50),
    supabase
      .from("clips")
      .select("id,voice,text,storage_path")
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("media")
      .select("id,kind,prompt,storage_path")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  if (scripts.error) throw scripts.error;
  if (clips.error) throw clips.error;
  if (media.error) throw media.error;
  const paths = [
    ...clips.data.map((c) => c.storage_path),
    ...media.data.map((m) => m.storage_path),
  ];
  const signed = paths.length
    ? await supabase.storage.from("clips").createSignedUrls(paths, 21600)
    : { data: [] as { path: string | null; signedUrl: string }[] };
  const urls = new Map((signed.data ?? []).map((x) => [x.path, x.signedUrl]));
  return [
    ...clips.data.map((c) => ({
      id: c.id,
      kind: "voice" as const,
      name: `${c.voice} — ${c.text.slice(0, 48)}`,
      path: c.storage_path,
      url: urls.get(c.storage_path) ?? "",
      text: c.text,
    })),
    ...media.data
      .filter((m) => m.kind === "image" || m.kind === "video")
      .map((m) => ({
        id: m.id,
        kind: m.kind as "image" | "video",
        name: m.prompt.slice(0, 60) || m.kind,
        path: m.storage_path,
        url: urls.get(m.storage_path) ?? "",
      })),
    ...scripts.data.map((s) => ({
      id: s.id,
      kind: "script" as const,
      name: s.title || "Script",
      text: s.content,
    })),
  ];
}

/** Probe a media URL's duration in the browser (audio or video). */
export function probeDuration(url: string, kind: "audio" | "video"): Promise<number> {
  return new Promise((resolve) => {
    const el = document.createElement(kind);
    el.preload = "metadata";
    el.onloadedmetadata = () => resolve(Number.isFinite(el.duration) ? el.duration : 5);
    el.onerror = () => resolve(5);
    el.src = url;
  });
}

/** Upload a file to the user's private timeline folder; returns path + signed URL. */
export async function uploadTimelineFile(
  userId: string,
  file: File,
): Promise<{ path: string; url: string }> {
  const ext =
    file.name
      .split(".")
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, "") || "bin";
  const path = `${userId}/timeline/${crypto.randomUUID()}.${ext}`;
  const up = await supabase.storage
    .from("clips")
    .upload(path, file, { contentType: file.type || "application/octet-stream" });
  if (up.error) throw up.error;
  const { data, error } = await supabase.storage.from("clips").createSignedUrl(path, 21600);
  if (error) throw error;
  return { path, url: data.signedUrl };
}

export type TimelineDraftRow = { id: string; revision: number; updated_at: string };

export async function listTimelineDrafts(userId: string) {
  const { data, error } = await supabase
    .from("video_drafts")
    .select("id,title,updated_at,revision")
    .eq("user_id", userId)
    .eq("look", TIMELINE_MARKER)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return data;
}

/**
 * video_drafts.scenes has a CHECK (jsonb_typeof(scenes) = 'array'), so the
 * timeline project rides as a one-element array. Storing the bare object
 * made every Timeline save fail with a constraint violation.
 */
export function timelineDraftScenes(project: TimelineProject): [TimelineProject] {
  return [durableProject(project)];
}

/** Read a stored timeline project (array wrapper; bare object tolerated). */
export function parseTimelineDraftScenes(raw: unknown): TimelineProject | null {
  return parseTimelineProject(Array.isArray(raw) ? raw[0] : raw);
}

/** Strip signed/object URLs for clips that have a durable path before saving. */
function durableProject(project: TimelineProject): TimelineProject {
  return {
    ...project,
    clips: project.clips.map((c) =>
      c.path
        ? { ...c, src: undefined }
        : { ...c, src: c.src?.startsWith("data:") ? c.src : undefined },
    ),
  };
}

export async function saveTimelineDraft(
  project: TimelineProject,
  current: { id: string; revision: number } | null,
  userId?: string,
): Promise<TimelineDraftRow> {
  const title = project.title.trim().slice(0, 80) || "Untitled timeline";
  const values = {
    // Explicit owner: relying on the auth.uid() column default alone made
    // live saves fail opaquely while other tables saved fine.
    ...(userId ? { user_id: userId } : {}),
    title,
    script: "",
    look: TIMELINE_MARKER,
    voice: "",
    scenes: timelineDraftScenes(project) as unknown as NonNullable<Json>,
    settings: {} as NonNullable<Json>,
    revision: (current?.revision ?? 0) + 1,
  };
  const write = (returnRow: boolean) => {
    const query = current
      ? supabase
          .from("video_drafts")
          .update(values)
          .eq("id", current.id)
          .eq("revision", current.revision)
      : supabase.from("video_drafts").insert(values);
    return returnRow ? query.select("id,revision,updated_at").maybeSingle() : query;
  };
  // A write whose response is lost may still have landed; adopt the fresh
  // row instead of duplicating or reporting failure.
  const recover = async (): Promise<TimelineDraftRow | null> => {
    if (!userId) return null;
    try {
      const rows = await listTimelineDrafts(userId);
      const fresh = rows.find(
        (r) =>
          r.title === title &&
          Date.now() - new Date(r.updated_at).getTime() < 180_000 &&
          (!current || r.id === current.id),
      );
      return fresh
        ? { id: fresh.id, revision: fresh.revision, updated_at: fresh.updated_at }
        : null;
    } catch {
      return null;
    }
  };
  const { data, error } = await write(true);
  if (!error && data) return data;
  if (!error && !data)
    throw new Error(
      "This timeline changed on another device. Open the latest version or save a copy.",
    );
  const landed = await recover();
  if (landed) return landed;
  // Retry once without return=representation (the read-back is the part
  // that can fail independently), then confirm by listing.
  const retry = await write(false);
  if (!retry.error) {
    const confirmed = await recover();
    if (confirmed) return confirmed;
  }
  throw error;
}

export async function openTimelineDraft(
  userId: string,
  id: string,
): Promise<{ row: TimelineDraftRow; project: TimelineProject }> {
  const { data, error } = await supabase.from("video_drafts").select("*").eq("id", id).single();
  if (error) throw error;
  if (data.look !== TIMELINE_MARKER) throw new Error("That draft isn't a timeline project.");
  const project = parseTimelineDraftScenes(data.scenes);
  if (!project) throw new Error("This timeline project couldn't be read.");
  project.title = data.title;
  const paths = project.clips.map((c) => c.path).filter((p): p is string => !!p);
  for (const path of paths)
    if (!path.startsWith(`${userId}/`)) throw new Error("This timeline has an unavailable file.");
  const signed = paths.length
    ? await supabase.storage.from("clips").createSignedUrls(paths, 21600)
    : { data: [] as { path: string | null; signedUrl: string }[] };
  const urls = new Map((signed.data ?? []).map((x) => [x.path, x.signedUrl]));
  project.clips = project.clips.map((c: TimelineClip) =>
    c.path ? { ...c, src: urls.get(c.path) ?? "" } : c,
  );
  return {
    row: { id: data.id, revision: data.revision, updated_at: data.updated_at },
    project,
  };
}

/**
 * Audio-only mix (voice + music + effects with fades/ducking) rendered offline in
 * the browser — free, no credits. Reuses the export plan's envelopes.
 */
export async function exportTimelineAudio(
  project: TimelineProject,
  format: ExportFormat,
  loudness: LoudnessPresetId = "off",
): Promise<{ blob: Blob; loudness: LoudnessReport }> {
  const plan = timelineExportPlan(project, "none");
  if (!plan.audio.length) throw new Error("Add a voice, music or effects clip first.");
  const sampleRate = 44100;
  const offline = new OfflineAudioContext(2, Math.ceil(plan.duration * sampleRate), sampleRate);
  for (const track of plan.audio) {
    const response = await fetch(track.src);
    if (!response.ok) throw new Error("Couldn't load a timeline audio clip.");
    const buffer = await offline.decodeAudioData(await response.arrayBuffer());
    const source = offline.createBufferSource();
    source.buffer = buffer;
    const gain = offline.createGain();
    const points = track.envelope.length ? track.envelope : [{ t: track.startAt, gain: 1 }];
    gain.gain.setValueAtTime(points[0]!.gain, points[0]!.t);
    for (const point of points.slice(1)) gain.gain.linearRampToValueAtTime(point.gain, point.t);
    source.connect(gain);
    gain.connect(offline.destination);
    source.start(
      track.startAt,
      track.offset,
      Math.min(track.seconds, Math.max(0, buffer.duration - track.offset)),
    );
  }
  const rendered = await offline.startRendering();
  const normalized = normalizeChannels(
    Array.from({ length: rendered.numberOfChannels }, (_, i) => rendered.getChannelData(i)),
    sampleRate,
    loudness,
  );
  return {
    blob:
      format === "mp3"
        ? encodeMp3Samples(normalized.channels, sampleRate)
        : encodeWavSamples(normalized.channels, sampleRate),
    loudness: normalized,
  };
}
