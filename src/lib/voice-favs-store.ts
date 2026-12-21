import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { parseVoiceFavs, VOICE_FAVS_MARKER, type VoiceFavsState } from "./voice-favs";

/**
 * Client store for voice favourites/recents. Signed in: one private
 * video_drafts marker row (look = VOICE_FAVS_MARKER, scenes = one-element
 * array for the CHECK constraint) — no migration, RLS own-row. Signed out:
 * localStorage. On sign-in the account copy wins; signed-out favourites
 * are not merged (UI copy says favourites save to your account).
 */
const LOCAL_KEY = "vocalis:voice-favs";

export function loadLocalVoiceFavs(): VoiceFavsState {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return parseVoiceFavs(raw ? (JSON.parse(raw) as unknown) : null);
  } catch {
    return parseVoiceFavs(null);
  }
}

export function saveLocalVoiceFavs(state: VoiceFavsState): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable — favourites just won't persist signed-out */
  }
}

export async function loadVoiceFavs(
  userId: string,
): Promise<{ state: VoiceFavsState; rowId: string | null }> {
  const { data, error } = await supabase
    .from("video_drafts")
    .select("id, scenes")
    .eq("user_id", userId)
    .eq("look", VOICE_FAVS_MARKER)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const raw = data?.scenes;
  return {
    state: parseVoiceFavs(Array.isArray(raw) ? raw[0] : raw),
    rowId: data?.id ?? null,
  };
}

export async function saveVoiceFavs(
  userId: string,
  state: VoiceFavsState,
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
      title: "Voice favourites",
      script: "",
      look: VOICE_FAVS_MARKER,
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
