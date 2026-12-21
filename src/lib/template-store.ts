import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { parsePersonalTemplate, type PersonalTemplate } from "./templates";

/**
 * Personal templates ride the existing private video_drafts table
 * (look = TEMPLATE_MARKER, scenes = one-element array for the CHECK
 * constraint), exactly like Timeline projects — no migration. RLS keeps
 * rows own-user only; structure-only payloads carry no media references.
 */
export const TEMPLATE_MARKER = "__template__";

export type PersonalTemplateRow = { id: string; template: PersonalTemplate };

export async function listPersonalTemplates(userId: string): Promise<PersonalTemplateRow[]> {
  const { data, error } = await supabase
    .from("video_drafts")
    .select("id,title,scenes")
    .eq("user_id", userId)
    .eq("look", TEMPLATE_MARKER)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return data.flatMap((row) => {
    const template = parsePersonalTemplate(Array.isArray(row.scenes) ? row.scenes[0] : row.scenes);
    return template ? [{ id: row.id, template }] : [];
  });
}

export async function savePersonalTemplate(
  template: PersonalTemplate,
  userId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("video_drafts")
    .insert({
      user_id: userId,
      title: template.name.slice(0, 80),
      script: "",
      look: TEMPLATE_MARKER,
      voice: "",
      scenes: [template] as unknown as NonNullable<Json>,
      settings: {} as NonNullable<Json>,
      revision: 1,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export async function deletePersonalTemplate(id: string): Promise<void> {
  const { error } = await supabase.from("video_drafts").delete().eq("id", id);
  if (error) throw error;
}
