import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { ReviewCommentInput } from "./review";

/** Finds an active review link by its secret code; privileged read limited to that one link. */
async function activeLink(token: string) {
  const { data, error } = await supabaseAdmin
    .from("review_links")
    .select("id, title, media:media_id(storage_path, kind)")
    .eq("token", token)
    .eq("active", true)
    .maybeSingle();
  if (error) throw new Error("Couldn't open this review. Try again.");
  const media = data?.media as { storage_path: string; kind: string } | null | undefined;
  if (!data || !media || media.kind !== "video") throw new Error("This review link is no longer available.");
  return { id: data.id, title: data.title, path: media.storage_path };
}

export async function loadReview(token: string) {
  const link = await activeLink(token);
  const [signed, comments] = await Promise.all([
    supabaseAdmin.storage.from("clips").createSignedUrl(link.path, 3600),
    supabaseAdmin.from("review_comments").select("id, author_name, at_seconds, body, resolved, created_at").eq("review_id", link.id).order("at_seconds"),
  ]);
  if (signed.error || comments.error) throw new Error("Couldn't load this review. Try again.");
  return {
    title: link.title,
    videoUrl: signed.data.signedUrl,
    comments: comments.data.map((c) => ({ ...c, at_seconds: Number(c.at_seconds) })),
  };
}

export async function addComment(input: ReviewCommentInput) {
  const link = await activeLink(input.token);
  const { error } = await supabaseAdmin
    .from("review_comments")
    .insert({ review_id: link.id, author_name: input.name, at_seconds: input.at, body: input.body });
  if (error) throw new Error("Couldn't save your comment. Try again.");
  return { ok: true };
}
