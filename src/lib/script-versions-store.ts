import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import {
  parseScriptVersions,
  SCRIPT_VERSIONS_MARKER,
  type ScriptVersionsState,
} from "./script-versions";

/**
 * Client store for script version history: one private video_drafts
 * marker row (look = SCRIPT_VERSIONS_MARKER, scenes = one-element array
 * for the CHECK constraint) — no migration, RLS own-row. Signed-out
 * scripts aren't saved at all, so there is no local fallback.
 */
export async function loadScriptVersions(
  userId: string,
): Promise<{ state: ScriptVersionsState; rowId: string | null }> {
  const { data, error } = await supabase
    .from("video_drafts")
    .select("id, scenes")
    .eq("user_id", userId)
    .eq("look", SCRIPT_VERSIONS_MARKER)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const raw = data?.scenes;
  return {
    state: parseScriptVersions(Array.isArray(raw) ? raw[0] : raw),
    rowId: data?.id ?? null,
  };
}

export async function saveScriptVersions(
  userId: string,
  state: ScriptVersionsState,
  rowId: string | null,
): Promise<string> {
  const scenes = [state] as unknown as NonNullable<Json>;
  if (rowId) {
    const { error } = await supabase
      .from("video_drafts")
      .update({ scenes, updated_at: new Date().toISOString() })
      .eq("id", rowId);
    if (error) throw error;
    return rowId;
  }
  const { data, error } = await supabase
    .from("video_drafts")
    .insert({
      user_id: userId,
      title: "Script versions",
      script: "",
      look: SCRIPT_VERSIONS_MARKER,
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
