import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import {
  mergePronunciationMeta,
  type PronunciationMeta,
  parsePronunciationSettings,
  PRONUNCIATION_MARKER,
  type Pronunciation,
  type PronunciationSettings,
} from "./pronunciation";

/**
 * Client store for the pronunciation dictionary. Term/say_as rows live in
 * the `pronunciations` table; metadata + the global switch live in one
 * private video_drafts settings row (look = PRONUNCIATION_MARKER, scenes =
 * one-element array for the CHECK constraint) — no migration, RLS own-row.
 */
export type PronunciationRow = Pronunciation & { id: string };

export async function loadPronunciationState(userId: string): Promise<{
  rows: PronunciationRow[];
  settings: PronunciationSettings;
  settingsRowId: string | null;
}> {
  const [entriesRes, settingsRes] = await Promise.all([
    supabase.from("pronunciations").select("id, term, say_as").order("term"),
    supabase
      .from("video_drafts")
      .select("id, scenes")
      .eq("user_id", userId)
      .eq("look", PRONUNCIATION_MARKER)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (entriesRes.error) throw entriesRes.error;
  if (settingsRes.error) throw settingsRes.error;
  const raw = settingsRes.data?.scenes;
  const settings = parsePronunciationSettings(Array.isArray(raw) ? raw[0] : raw);
  const rows = mergePronunciationMeta(entriesRes.data ?? [], settings) as PronunciationRow[];
  return { rows, settings, settingsRowId: settingsRes.data?.id ?? null };
}

export async function savePronunciationSettings(
  userId: string,
  settings: PronunciationSettings,
  settingsRowId: string | null,
): Promise<string> {
  const scenes = [settings] as unknown as NonNullable<Json>;
  if (settingsRowId) {
    const { error } = await supabase
      .from("video_drafts")
      .update({ scenes, updated_at: new Date().toISOString() })
      .eq("id", settingsRowId);
    if (error) throw error;
    return settingsRowId;
  }
  const { data, error } = await supabase
    .from("video_drafts")
    .insert({
      user_id: userId,
      title: "Pronunciation settings",
      script: "",
      look: PRONUNCIATION_MARKER,
      voice: "",
      scenes,
      settings: {} as NonNullable<Json>,
      revision: 1,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

/** Settings with one entry's metadata replaced (empty metadata removes the key). */
export function withEntryMeta(
  settings: PronunciationSettings,
  term: string,
  meta: {
    note?: string | undefined;
    caseSensitive?: boolean | undefined;
    enabled?: boolean | undefined;
  },
): PronunciationSettings {
  const key = term.trim().toLowerCase();
  const next = { ...settings, meta: { ...settings.meta } };
  const clean: PronunciationMeta = {};
  if (meta.note?.trim()) clean.note = meta.note.trim();
  if (meta.caseSensitive) clean.caseSensitive = true;
  if (meta.enabled === false) clean.enabled = false;
  if (Object.keys(clean).length) next.meta[key] = clean;
  else delete next.meta[key];
  return next;
}
