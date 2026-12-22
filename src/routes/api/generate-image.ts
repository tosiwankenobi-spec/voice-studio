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
        const apiKey = process.env["LOVABLE_API_KEY"];
        if (!apiKey) return new Response("AI is not configured.", { status: 500 });
        let reservation: string;
        try {
          reservation = await recordAIUsage(context, "image", 1);
        } catch (e) {
          return new Response(e instanceof Error ? e.message : "Couldn't check AI usage.", {
            status: e instanceof UsageLimitError ? 429 : 503,
            headers: { "Cache-Control": "no-store" },
          });
        }
        let upstream: Response;
        try {
          upstream = await generateImage(apiKey, text, stream);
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
