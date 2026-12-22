import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { parseTaggedScript, segmentDelivery } from "./emotion-tags";
import { chunkText, silenceWavLike, stitchAudio, MAX_TTS_REQUEST_CHARS } from "./long-form";
import { deliveryPrompt, type Delivery } from "./take-delivery";
import { gatewayFailureError, isRefundableFailure } from "./provider-error";
import { refundAIUsage } from "./usage";

/**
 * Shared stock-voice (Gemini) speech synthesis. The Voice studio server
 * function and the Developer API both call this, so emotion tags, the
 * pronunciation dictionary and chunking behave identically everywhere.
 * Usage reservation is the caller's job via `reserve`, which receives the
 * exact spoken text (tags excluded, dictionary substituted) BEFORE any
 * provider call — fail closed there and nothing spends.
 */

const GATEWAY = "https://ai.gateway.lovable.dev";
const TTS_MODEL = "google/gemini-3.1-flash-tts-preview";

type Ctx = { supabase: SupabaseClient<Database>; userId: string };

function gatewayKey() {
  const k = process.env["LOVABLE_API_KEY"];
  if (!k) throw new Error("AI is not configured.");
  return k;
}

async function gatewayFailure(res: Response) {
  const body = await res.text();
  let msg = body;
  try {
    const j = JSON.parse(body);
    msg = j?.error?.message ?? j?.message ?? body;
  } catch {
    /* Keep the provider response when it is not JSON. */
  }
  return gatewayFailureError(res.status, String(msg));
}

export async function synthesizeStockSpeech(
  context: Ctx,
  input: {
    text: string;
    voiceName: string;
    style?: string;
    delivery?: Delivery | null;
    useDictionary?: boolean;
    /** Reserve usage for the exact spoken text; throw to abort before spend. */
    reserve: (spoken: string) => Promise<string | null | void>;
  },
): Promise<{ audio: Uint8Array; mime: string; spoken: string }> {
  const style = input.style ?? "";
  // Emotion tags are direction, never speech: segment first, then voice
  // each segment with its own style prompt. Tags don't count as characters.
  const segments = parseTaggedScript(input.text);
  // Pronunciation dictionary substitutes the SPOKEN text only (scripts and
  // Library text keep the original spelling) and credits are counted on
  // the substituted text, exactly as estimates show.
  const { loadPronunciationDictionary, pronounceSegments } = await import("./pronunciation.server");
  const dictionary =
    input.useDictionary === false
      ? []
      : await loadPronunciationDictionary(context.supabase, context.userId);
  const { pronounced, spoken } = pronounceSegments(
    segments.map((s) => s.text),
    dictionary,
  );
  const reservation = await input.reserve(spoken);
  try {
    const parts: Uint8Array[] = [];
    let mime = "audio/wav";
    for (const [si, segment] of segments.entries()) {
      const delivery = segmentDelivery(input.delivery ?? null, segment);
      const segmentStyle = [
        style,
        delivery ? deliveryPrompt({ ...delivery, pause: 0 }) : "",
        ...segment.tags.map((t) => t.prompt ?? "").filter(Boolean),
      ]
        .filter(Boolean)
        .join(". ");
      // Long-form: chunk to the per-request cap (leaving room for the style
      // prompt), voice each chunk in order, then stitch into one file.
      const chunks = chunkText(pronounced[si]!, MAX_TTS_REQUEST_CHARS - segmentStyle.length - 2);
      for (const [ci, chunk] of chunks.entries()) {
        // The delivery end-pause belongs only on the very final chunk.
        const isFinal = si === segments.length - 1 && ci === chunks.length - 1;
        const chunkStyle =
          isFinal && delivery?.pause
            ? [style, deliveryPrompt(delivery)].filter(Boolean).join(". ")
            : segmentStyle;
        const text = chunkStyle ? `${chunkStyle}: ${chunk}` : chunk;
        // Phase 1: GEMINI_API_KEY present -> direct to Google; absent ->
        // Lovable gateway exactly as before.
        const { geminiKey, synthesizeGeminiDirect } = await import("./gemini.server");
        if (geminiKey()) {
          const direct = await synthesizeGeminiDirect(text, input.voiceName);
          mime = direct.mime;
          if (segment.pauseBefore > 0 && parts.length && chunk === chunks[0]) {
            const silence = silenceWavLike(parts[parts.length - 1]!, segment.pauseBefore);
            if (silence) parts.push(silence);
          }
          parts.push(direct.audio);
          continue;
        }
        const res = await fetch(`${GATEWAY}/v1/audio/speech`, {
          method: "POST",
          headers: { Authorization: `Bearer ${gatewayKey()}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: TTS_MODEL,
            contents: [{ role: "user", parts: [{ text }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: input.voiceName } },
              },
            },
            stream_format: "audio",
          }),
        });
        if (!res.ok) throw await gatewayFailure(res);
        mime = res.headers.get("content-type") || mime;
        const audio = new Uint8Array(await res.arrayBuffer());
        // [pause] becomes real silence in the same WAV format, inserted
        // before this segment's first chunk.
        if (segment.pauseBefore > 0 && parts.length && chunk === chunks[0]) {
          const silence = silenceWavLike(parts[parts.length - 1]!, segment.pauseBefore);
          if (silence) parts.push(silence);
        }
        parts.push(audio);
      }
    }
    return { audio: stitchAudio(parts, mime), mime, spoken };
  } catch (e) {
    // Provider-side failure (e.g. gateway out of credits): the user got no
    // audio, so the reservation is refunded — no Vocalis credits deducted.
    if (isRefundableFailure(e)) await refundAIUsage(context, reservation ?? null);
    throw e;
  }
}
