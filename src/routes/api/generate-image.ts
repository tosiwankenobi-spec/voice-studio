import { createFileRoute } from "@tanstack/react-router";
import { generateImage } from "@/lib/image-gateway.server";
import { recordAIUsage, refundAIUsage, UsageLimitError } from "@/lib/usage";
import { gatewayFailureError, isRefundableFailure } from "@/lib/provider-error";

export const Route = createFileRoute("/api/generate-image")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateImageRequest } = await import("@/lib/image-auth.server");
        const context = await authenticateImageRequest(request);
        if (!context) {
          return new Response("Sign in to create images.", { status: 401 });
        }
        const { prompt, stream = true } = (await request.json()) as {
          prompt?: string;
          stream?: boolean;
        };
        const text = String(prompt ?? "")
          .trim()
          .slice(0, 4000);
        if (!text) return new Response("Describe the image first.", { status: 400 });
        const { geminiKey, generateGeminiImage } = await import("@/lib/gemini.server");
        const { falKey, generateFalImage } = await import("@/lib/fal.server");
        // fal primary when its key exists (Gemini images are quota-blocked
        // on the free-tier Google project); Gemini stays the fallback on a
        // provider-side fal failure, gateway only when neither key exists.
        const useFal = falKey() !== null;
        const direct = useFal || geminiKey() !== null;
        const apiKey = process.env["LOVABLE_API_KEY"];
        if (!direct && !apiKey) return new Response("AI is not configured.", { status: 500 });
        let reservation: string;
        try {
          reservation = await recordAIUsage(context, "image", 1);
        } catch (e) {
          return new Response(e instanceof Error ? e.message : "Couldn't check AI usage.", {
            status: e instanceof UsageLimitError ? 429 : 503,
            headers: { "Cache-Control": "no-store" },
          });
        }
        if (direct) {
          try {
            let img: { b64: string; mime: string };
            if (useFal) {
              try {
                img = await generateFalImage(text);
              } catch (falError) {
                // Provider-side fal failure: one Gemini attempt before
                // giving up (content refusals don't fall through — the
                // same prompt would be judged again). If Gemini also
                // fails, surface the fal error: fal is the primary.
                if (!isRefundableFailure(falError) || geminiKey() === null) throw falError;
                try {
                  img = await generateGeminiImage(text);
                } catch {
                  throw falError;
                }
              }
            } else {
              img = await generateGeminiImage(text);
            }
            if (stream) {
              const body =
                `event: image_generation.completed\n` +
                `data: ${JSON.stringify({ type: "image_generation.completed", b64_json: img.b64 })}\n\n`;
              return new Response(body, {
                headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" },
              });
            }
            return Response.json(
              { data: [{ b64_json: img.b64 }] },
              { headers: { "Cache-Control": "no-store" } },
            );
          } catch (e) {
            if (isRefundableFailure(e)) await refundAIUsage(context, reservation);
            return new Response(
              e instanceof Error
                ? e.message
                : "Vocalis's image provider failed. You weren't charged any Vocalis credits for this attempt.",
              { status: 502, headers: { "Cache-Control": "no-store" } },
            );
          }
        }
        let upstream: Response;
        try {
          upstream = await generateImage(apiKey as string, text, stream);
        } catch (e) {
          if (isRefundableFailure(e)) await refundAIUsage(context, reservation);
          return new Response(
            "Vocalis's AI provider couldn't be reached. You weren't charged any Vocalis credits for this attempt. Try again in a few minutes.",
            { status: 502, headers: { "Cache-Control": "no-store" } },
          );
        }
        if (!upstream.ok) {
          const failure = gatewayFailureError(upstream.status, undefined, "Image generation");
          if (isRefundableFailure(failure)) await refundAIUsage(context, reservation);
          return new Response(failure.message, {
            status: 502,
            headers: { "Cache-Control": "no-store" },
          });
        }
        return new Response(upstream.body, {
          status: upstream.status,
          headers: {
            "Content-Type": upstream.headers.get("Content-Type") ?? "application/json",
            "Cache-Control": "no-store",
          },
        });
      },
    },
  },
});
