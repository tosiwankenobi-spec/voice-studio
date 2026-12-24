import { falEnvKey } from "./env.server";
import { ProviderFailureError, providerFailureError } from "./provider-error";

/**
 * fal.ai backup provider (Jeff approved 2026-12-24). Presence-switch like
 * the direct Gemini/Anthropic keys: when FAL_KEY (or FAL_API_KEY) exists in
 * Lovable secrets, images and video go to fal first; without it, behaviour
 * is exactly as before (Gemini images, Lovable-gateway video), so publishing
 * before Jeff creates the fal account is safe.
 *
 * Why fal primary rather than fallback-only: Gemini images are quota-blocked
 * on Jeff's free-tier Google project (paid-tier-only model, limit 0) and
 * video was gateway-only while Lovable credits are out. fal Nano Banana is
 * US$0.0398/image and MiniMax H3 Max video US$0.08/s at 768p (fal model
 * pages, verified 2026-12-24) against Vocalis prices of 20 credits/image
 * and 25 credits/second — margins stay healthy. Gemini/gateway remain the
 * fallback when fal itself fails provider-side.
 *
 * Queue API (docs.fal.ai): POST https://queue.fal.run/<endpoint> with
 * `Authorization: Key $FAL_KEY` returns request_id + status_url +
 * response_url; poll status_url while IN_QUEUE/IN_PROGRESS; at COMPLETED
 * check error/error_type (COMPLETED also covers failed runs), then GET
 * response_url. Status/response URLs contain only owner/app, not the full
 * endpoint path — use the returned URLs, validated to queue.fal.run.
 */

export const FAL_IMAGE_ENDPOINT = "fal-ai/nano-banana";
export const FAL_VIDEO_T2V_ENDPOINT = "minimax/h3-max/text-to-video";
export const FAL_VIDEO_I2V_ENDPOINT = "minimax/h3-max/image-to-video";
const FAL_QUEUE_BASE = "https://queue.fal.run";

export function falKey(): string | null {
  return falEnvKey();
}

type FalSubmit = { requestId: string; statusUrl: string; responseUrl: string };

function queueUrl(value: unknown, fallback: string): string {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && url.hostname === "queue.fal.run") return value;
    } catch {
      /* fall through to the constructed URL */
    }
  }
  return fallback;
}

/** owner/app prefix fal uses in status/response URLs. */
function queuePrefix(endpoint: string): string {
  return endpoint.split("/").slice(0, 2).join("/");
}

async function falFailure(res: Response, feature: string): Promise<Error> {
  const body = await res.text().catch(() => "");
  let detail = body;
  try {
    const j = JSON.parse(body);
    detail = String(
      j?.detail?.[0]?.msg ?? j?.error?.message ?? j?.message ?? j?.detail ?? body,
    );
  } catch {
    /* Keep the provider response when it is not JSON. */
  }
  return providerFailureError("fal", res.status, detail, feature);
}

async function falSubmit(
  endpoint: string,
  input: Record<string, unknown>,
  feature: string,
): Promise<FalSubmit> {
  const key = falKey();
  if (!key) throw new Error("AI is not configured.");
  const res = await fetch(`${FAL_QUEUE_BASE}/${endpoint}`, {
    method: "POST",
    headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await falFailure(res, feature);
  const j = (await res.json()) as {
    request_id?: string;
    status_url?: string;
    response_url?: string;
  };
  if (!j.request_id) {
    throw new ProviderFailureError(
      `Vocalis's image/video provider (fal.ai) accepted the request but returned no job id. You weren't charged any Vocalis credits for this attempt.`,
      "fal",
      502,
    );
  }
  const prefix = queuePrefix(endpoint);
  return {
    requestId: j.request_id,
    statusUrl: queueUrl(
      j.status_url,
      `${FAL_QUEUE_BASE}/${prefix}/requests/${j.request_id}/status`,
    ),
    responseUrl: queueUrl(
      j.response_url,
      `${FAL_QUEUE_BASE}/${prefix}/requests/${j.request_id}`,
    ),
  };
}

type FalStatus = { status: string; error?: string | null; error_type?: string | null };

async function falStatus(statusUrl: string, feature: string): Promise<FalStatus> {
  const key = falKey();
  if (!key) throw new Error("AI is not configured.");
  const res = await fetch(statusUrl, { headers: { Authorization: `Key ${key}` } });
  if (!res.ok) throw await falFailure(res, feature);
  return (await res.json()) as FalStatus;
}

async function falResult<T>(responseUrl: string, feature: string): Promise<T> {
  const key = falKey();
  if (!key) throw new Error("AI is not configured.");
  const res = await fetch(responseUrl, { headers: { Authorization: `Key ${key}` } });
  if (!res.ok) throw await falFailure(res, feature);
  return (await res.json()) as T;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * One image from fal Nano Banana. Polls the queue inline (images finish in
 * seconds; bounded at ~2 minutes) and returns base64 in the same shape as
 * generateGeminiImage so the route's SSE/JSON/refund handling is unchanged.
 * Provider-side failures throw refundable ProviderFailureErrors naming
 * fal.ai; content refusals surface as plain errors with fal's detail.
 */
export async function generateFalImage(
  prompt: string,
  options?: { sleepMs?: (ms: number) => Promise<void>; maxPolls?: number },
): Promise<{ b64: string; mime: string }> {
  const wait = options?.sleepMs ?? sleep;
  const maxPolls = options?.maxPolls ?? 60;
  const job = await falSubmit(
    FAL_IMAGE_ENDPOINT,
    { prompt, num_images: 1, output_format: "png", sync_mode: true, limit_generations: true },
    "Image generation",
  );
  for (let poll = 0; poll < maxPolls; poll++) {
    const status = await falStatus(job.statusUrl, "Image generation");
    if (status.status === "COMPLETED") {
      if (status.error || status.error_type) {
        throw new ProviderFailureError(
          `Vocalis's image provider (fal.ai) couldn't generate that image${status.error ? `: ${String(status.error).slice(0, 200)}` : ""}. You weren't charged any Vocalis credits for this attempt. Try a different description.`,
          "fal",
          502,
        );
      }
      const result = await falResult<{
        images?: { url?: string; content_type?: string }[];
      }>(job.responseUrl, "Image generation");
      const image = result.images?.[0];
      if (!image?.url) {
        throw new ProviderFailureError(
          "Vocalis's image provider (fal.ai) returned no image. You weren't charged any Vocalis credits for this attempt. Try a different description.",
          "fal",
          502,
        );
      }
      const dataUri = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(image.url);
      if (dataUri) return { b64: dataUri[2] as string, mime: dataUri[1] as string };
      const dl = await fetch(image.url);
      if (!dl.ok) throw await falFailure(dl, "Image generation");
      const bytes = new Uint8Array(await dl.arrayBuffer());
      return { b64: bytesToBase64(bytes), mime: image.content_type || "image/png" };
    }
    if (status.status !== "IN_QUEUE" && status.status !== "IN_PROGRESS") {
      throw new ProviderFailureError(
        `Vocalis's image provider (fal.ai) reported an unexpected job state (${status.status}). You weren't charged any Vocalis credits for this attempt.`,
        "fal",
        502,
      );
    }
    await wait(2000);
  }
  throw new ProviderFailureError(
    "Vocalis's image provider (fal.ai) timed out generating that image. You weren't charged any Vocalis credits for this attempt. Try again in a few minutes.",
    "fal",
    408,
  );
}

/**
 * Video job ids carry the provider, mode and the usage reservation so an
 * async failure can refund the exact reservation (the gateway path never
 * could). Shape: fal--<t2v|i2v>--<request_id>--<reservation_id>, all
 * word/hyphen characters so existing id validation keeps working.
 */
export function encodeFalVideoId(
  mode: "t2v" | "i2v",
  requestId: string,
  reservationId: string,
): string {
  return `fal--${mode}--${requestId}--${reservationId}`;
}

export function decodeFalVideoId(
  id: string,
): { mode: "t2v" | "i2v"; requestId: string; reservationId: string } | null {
  const m = /^fal--(t2v|i2v)--([\w-]+)--([0-9a-f-]{36})$/.exec(id);
  if (!m) return null;
  return { mode: m[1] as "t2v" | "i2v", requestId: m[2] as string, reservationId: m[3] as string };
}

/** Submit a fal MiniMax H3 Max video job; returns the encoded job id. */
export async function startFalVideo(options: {
  prompt: string;
  imageDataUri?: string | null;
  seconds: number;
  reservationId: string;
}): Promise<string> {
  const mode = options.imageDataUri ? "i2v" : "t2v";
  const endpoint = mode === "i2v" ? FAL_VIDEO_I2V_ENDPOINT : FAL_VIDEO_T2V_ENDPOINT;
  const input: Record<string, unknown> = {
    prompt: options.prompt,
    duration: options.seconds,
    resolution: "768P",
    prompt_expansion_mode: "disabled",
    generate_audio: true,
  };
  if (mode === "i2v") input["image_url"] = options.imageDataUri;
  else input["aspect_ratio"] = "16:9";
  const job = await falSubmit(endpoint, input, "Video generation");
  return encodeFalVideoId(mode, job.requestId, options.reservationId);
}

export type FalVideoCheck =
  | { status: "working"; progress: number }
  | { status: "failed"; error: string }
  | { status: "done"; bytes: Uint8Array };

/** Poll a fal video job once; downloads the MP4 bytes when complete. */
export async function checkFalVideo(id: string): Promise<FalVideoCheck> {
  const decoded = decodeFalVideoId(id);
  if (!decoded) throw new Error("Bad job id.");
  const endpoint = decoded.mode === "i2v" ? FAL_VIDEO_I2V_ENDPOINT : FAL_VIDEO_T2V_ENDPOINT;
  const prefix = queuePrefix(endpoint);
  const status = await falStatus(
    `${FAL_QUEUE_BASE}/${prefix}/requests/${decoded.requestId}/status`,
    "Video generation",
  );
  if (status.status === "IN_QUEUE") return { status: "working", progress: 5 };
  if (status.status === "IN_PROGRESS") return { status: "working", progress: 50 };
  if (status.status !== "COMPLETED") {
    return {
      status: "failed",
      error: `Vocalis's video provider (fal.ai) reported an unexpected job state (${status.status}).`,
    };
  }
  if (status.error || status.error_type) {
    return {
      status: "failed",
      error: `Video generation failed at Vocalis's video provider (fal.ai)${status.error ? `: ${String(status.error).slice(0, 200)}` : ""}.`,
    };
  }
  const result = await falResult<{ video?: { url?: string } }>(
    `${FAL_QUEUE_BASE}/${prefix}/requests/${decoded.requestId}`,
    "Video generation",
  );
  if (!result.video?.url) {
    return {
      status: "failed",
      error: "Vocalis's video provider (fal.ai) finished without returning a video.",
    };
  }
  const dl = await fetch(result.video.url);
  if (!dl.ok) throw await falFailure(dl, "Video generation");
  return { status: "done", bytes: new Uint8Array(await dl.arrayBuffer()) };
}
