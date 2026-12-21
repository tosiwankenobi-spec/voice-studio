import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  applyPronunciationsDetailed,
  mergePronunciationMeta,
  parsePronunciationSettings,
  PRONUNCIATION_MARKER,
  type Pronunciation,
} from "./pronunciation";

/**
 * Load the user's dictionary (table entries + settings-row metadata/global
 * switch) once per speech request. Fails closed: if the dictionary cannot
 * load, generation stops before any spend rather than speaking it wrong.
 * Returns [] when the global switch is off.
 */
export async function loadPronunciationDictionary(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<Pronunciation[]> {
  const [entriesRes, settingsRes] = await Promise.all([
    supabase.from("pronunciations").select("term, say_as").eq("user_id", userId),
    supabase
      .from("video_drafts")
      .select("scenes")
      .eq("user_id", userId)
      .eq("look", PRONUNCIATION_MARKER)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (entriesRes.error || settingsRes.error)
    throw new Error("Could not load your pronunciations. Please try again.");
  const raw = settingsRes.data?.scenes;
  const settings = parsePronunciationSettings(Array.isArray(raw) ? raw[0] : raw);
  if (!settings.enabled) return [];
  return mergePronunciationMeta(entriesRes.data ?? [], settings);
}

/** Substitute every segment; returns pronounced segment texts + joined spoken text. */
export function pronounceSegments(
  segmentTexts: string[],
  dictionary: Pronunciation[],
): { pronounced: string[]; spoken: string; count: number } {
  let count = 0;
  const pronounced = segmentTexts.map((text) => {
    const result = applyPronunciationsDetailed(text, dictionary);
    count += result.count;
    return result.text;
  });
  return { pronounced, spoken: pronounced.join(" "), count };
}

export async function spokenPronunciation(
  supabase: SupabaseClient<Database>,
  userId: string,
  text: string,
) {
  const dictionary = await loadPronunciationDictionary(supabase, userId);
  return applyPronunciationsDetailed(text, dictionary).text;
}
