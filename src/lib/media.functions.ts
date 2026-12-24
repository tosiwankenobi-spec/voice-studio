import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { recordAIUsage, refundAIUsage, refundOnProviderFailure } from "@/lib/usage";
import { gatewayFailureError } from "@/lib/provider-error";

const GATEWAY = "https://ai.gateway.lovable.dev";
const VIDEO_MODEL = "google/gemini-omni-1.1-flash";

function key() {
  const k = process.env["LOVABLE_API_KEY"];
  if (!k) throw new Error("AI is not configured.");
  return k;
}

async function failure(res: Response) {
  const body = await res.text();
  let msg = body;
  try {
    const j = JSON.parse(body);
    msg = j?.error?.message ?? j?.message ?? body;
  } catch {
    /* Keep the provider response when it is not JSON. */
  }
  return gatewayFailureError(res.status, String(msg), "Video generation");
}

export type PlannedScene = { narration: string; imagePrompt: string; motion: string };

export const planScenes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { script: string; look?: string }) => {
    const script = String(d.script ?? "").trim();
    if (!script) throw new Error("Write or paste a script first.");
    if (script.length > 60000) throw new Error("Keep scripts under 60,000 characters.");
    return { script, look: String(d.look ?? "").slice(0, 300) };
  })
  .handler(async ({ data, context }) => {
    const { callClaude } = await import("./claude.server");
    const reservation = await recordAIUsage(context, "scene_planning", 1);
    return refundOnProviderFailure(context, reservation, async () => {
      const out = await callClaude({
        maxTokens: 32000,
        system:
          'You turn a voiceover script into video scenes. Split the WHOLE script, word for word, into consecutive scenes of 1-3 sentences (roughly 5-15 seconds of speech each). Never skip, shorten or rewrite narration. For each scene write a vivid, specific image prompt (subject, setting, lighting, camera framing, style) that illustrates it, and a short camera/motion description for animating it. Keep a consistent visual style across scenes. Return ONLY a JSON array: [{"narration":"...","imagePrompt":"...","motion":"..."}]. No markdown.',
        user: `Visual style: ${data.look || "cinematic, photorealistic"}\n\nScript:\n"""\n${data.script}\n"""`,
      });
      const start = out.indexOf("[");
      const end = out.lastIndexOf("]");
      if (start < 0 || end < start) throw new Error("Couldn't plan scenes — try again.");
      const arr = JSON.parse(out.slice(start, end + 1)) as PlannedScene[];
      const scenes = arr
        .filter((s) => s && typeof s.narration === "string" && s.narration.trim())
        .map((s) => ({
          narration: s.narration.trim(),
          imagePrompt: String(s.imagePrompt ?? s.narration).trim(),
          motion: String(s.motion ?? "slow cinematic push-in").trim(),
        }));
      if (!scenes.length) throw new Error("Couldn't plan scenes — try again.");
      return { scenes };
    });
  });

export const startVideo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: { prompt: string; image?: string | undefined; seconds?: number | undefined }) => {
      const prompt = String(d.prompt ?? "")
        .trim()
        .slice(0, 3000);
      if (!prompt) throw new Error("Describe the motion first.");
      const seconds = Math.min(10, Math.max(3, Math.round(Number(d.seconds) || 8)));
      let image: { data: string; mime: string } | null = null;
      if (d.image) {
        const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(d.image);
        if (!m) throw new Error("Unsupported image.");
        if (!m || !m[1] || !m[2]) throw new Error("Unsupported image.");
        if (m[2].length > 20_000_000) throw new Error("Image is too large.");
        image = { mime: m[1], data: m[2] };
      }
      return { prompt, seconds, image };
    },
  )
  .handler(async ({ data, context }) => {
    const reservation = await recordAIUsage(context, "video", data.seconds);
    return refundOnProviderFailure(context, reservation, async () => {
      const text = `${data.prompt}. In a single continuous shot, no scene cuts. No dialogue. Soft ambient sound only.`;
      // fal primary when its key exists (video was gateway-only while
      // Lovable credits are out); gateway fallback on provider failure.
      const { falKey, startFalVideo } = await import("./fal.server");
      if (falKey() !== null) {
        try {
          const id = await startFalVideo({
            prompt: text,
            imageDataUri: data.image ? `data:${data.image.mime};base64,${data.image.data}` : null,
            seconds: data.seconds,
            reservationId: reservation,
          });
          return { id };
        } catch (falError) {
          if (!process.env["LOVABLE_API_KEY"]) throw falError;
          const { isRefundableFailure } = await import("./provider-error");
          if (!isRefundableFailure(falError)) throw falError;
          // fall through to the gateway attempt below
        }
      }
      const input = data.image
        ? [
            { type: "image", data: data.image.data, mime_type: data.image.mime },
            { type: "text", text: `Animate this image <FIRST_FRAME>: ${text}` },
          ]
        : text;
      const res = await fetch(`${GATEWAY}/v1/videos`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: VIDEO_MODEL,
          input,
          response_format: {
            type: "video",
            resolution: "720p",
            duration: `${data.seconds}s`,
            aspect_ratio: "16:9",
          },
        }),
      });
      if (!res.ok) throw await failure(res);
      const job = (await res.json()) as { id: string };
      return { id: job.id };
    });
  });

export const checkVideo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string; prompt?: string }) => {
    const id = String(d.id ?? "");
    if (!/^[\w-]+$/.test(id)) throw new Error("Bad job id.");
    return { id, prompt: String(d.prompt ?? "").slice(0, 2000) };
  })
  .handler(async ({ data, context }) => {
    const { decodeFalVideoId, checkFalVideo } = await import("./fal.server");
    const falJob = decodeFalVideoId(data.id);
    if (falJob) {
      const check = await checkFalVideo(data.id);
      if (check.status === "working") {
        return { status: "working" as const, progress: check.progress, url: null, error: null };
      }
      if (check.status === "failed") {
        // Async provider failure refunds the exact reservation encoded in
        // the job id — the user never pays for a video that didn't render.
        await refundAIUsage(context, falJob.reservationId);
        return {
          status: "failed" as const,
          error: `${check.error} You weren't charged any Vocalis credits for this attempt.`,
          url: null,
          progress: 0,
        };
      }
      const path = `${context.userId}/videos/${data.id}.mp4`;
      const sb = context.supabase;
      const existing = await sb.storage
        .from("clips")
        .list(`${context.userId}/videos`, { search: `${data.id}.mp4` });
      if (!existing.data?.length) {
        const up = await sb.storage
          .from("clips")
          .upload(path, check.bytes, { contentType: "video/mp4", upsert: true });
        if (up.error) throw new Error(up.error.message);
        await sb.from("media").insert({
          kind: "video",
          prompt: data.prompt,
          storage_path: path,
          user_id: context.userId,
        });
      }
      const signed = await sb.storage.from("clips").createSignedUrl(path, 3600 * 6);
      if (signed.error) throw new Error(signed.error.message);
      return { status: "done" as const, url: signed.data.signedUrl, progress: 100, error: null };
    }
    const res = await fetch(`${GATEWAY}/v1/videos/${data.id}`, {
      headers: { Authorization: `Bearer ${key()}` },
    });
    if (!res.ok) throw await failure(res);
    const job = (await res.json()) as {
      status: string;
      progress?: number;
      error?: { message?: string };
    };
    if (job.status === "failed") {
      return {
        status: "failed" as const,
        error: job.error?.message ?? "Video generation failed.",
        url: null,
        progress: 0,
      };
    }
    if (job.status !== "completed") {
      return { status: "working" as const, progress: job.progress ?? 0, url: null, error: null };
    }
    const path = `${context.userId}/videos/${data.id}.mp4`;
    const sb = context.supabase;
    const existing = await sb.storage
      .from("clips")
      .list(`${context.userId}/videos`, { search: `${data.id}.mp4` });
    if (!existing.data?.length) {
      const dl = await fetch(`${GATEWAY}/v1/videos/${data.id}/content`, {
        headers: { Authorization: `Bearer ${key()}` },
      });
      if (!dl.ok) throw await failure(dl);
      const bytes = new Uint8Array(await dl.arrayBuffer());
      const up = await sb.storage
        .from("clips")
        .upload(path, bytes, { contentType: "video/mp4", upsert: true });
      if (up.error) throw new Error(up.error.message);
      await sb.from("media").insert({
        kind: "video",
        prompt: data.prompt,
        storage_path: path,
        user_id: context.userId,
      });
    }
    const signed = await sb.storage.from("clips").createSignedUrl(path, 3600 * 6);
    if (signed.error) throw new Error(signed.error.message);
    return { status: "done" as const, url: signed.data.signedUrl, progress: 100, error: null };
  });

/** Deletes one of the signed-in user's saved voices, including the copy in their ElevenLabs account. */
export const deleteMyVoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => {
    if (!/^[0-9a-f-]{36}$/.test(String(d.id))) throw new Error("Invalid voice.");
    return { id: d.id };
  })
  .handler(async ({ data, context }) => {
    const sb = context.supabase;
    const { data: row, error } = await sb
      .from("voices")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Voice not found.");
    const k = process.env["ELEVENLABS_API_KEY"];
    if (k) {
      const r = await fetch(
        `https://api.elevenlabs.io/v1/voices/${encodeURIComponent(row.eleven_voice_id)}`,
        { method: "DELETE", headers: { "xi-api-key": k } },
      );
      // The provider voice holds the shared clone slot: only delete the row
      // once the provider copy is gone (404 = already gone), so "deleted"
      // always means the slot is actually freed.
      if (!r.ok && r.status !== 404) {
        console.error("ElevenLabs delete failed", r.status, await r.text());
        throw new Error(
          "Couldn't delete the voice from the voice provider, so it's still saved and still uses your clone slot. Please try again.",
        );
      }
    }
    const files = [row.sample_path, row.consent_path].filter((p): p is string => !!p);
    if (files.length) await sb.storage.from("clips").remove(files);
    const del = await sb.from("voices").delete().eq("id", data.id);
    if (del.error) throw new Error(del.error.message);
    // Attestation record stays as audit trail, marked deleted.
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin
        .from("voice_clone_attestations")
        .update({ status: "deleted", updated_at: new Date().toISOString() })
        .eq("voice_row_id", data.id)
        .eq("user_id", context.userId);
    } catch {
      // Best effort; the clone itself is already deleted.
    }
    return { ok: true };
  });
