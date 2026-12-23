import { createFileRoute } from "@tanstack/react-router";
import { apiErrorBody, validateApiTtsBody } from "@/lib/api-keys";

/**
 * POST /api/v1/tts — stock-voice speech for developers.
 * Bearer API key auth; spends the key owner's credits through the same
 * ledger as the studios (4 credits per 1,000 spoken characters, min 1).
 * Returns WAV audio; X-Vocalis-Credits-Charged carries the exact charge.
 */
export const Route = createFileRoute("/api/v1/tts")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { apiJson, requireApiAuth } = await import("@/lib/api-http.server");
        const { auth, response } = await requireApiAuth(request);
        if (!auth) return response;

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return apiJson(apiErrorBody("invalid_json", "Request body must be JSON."), 400);
        }
        const validated = validateApiTtsBody(body);
        if (!validated.ok) {
          const first = validated.errors[0]!;
          return apiJson(
            {
              error: {
                code: "validation_error",
                message: first.message,
                field: first.field,
                errors: validated.errors,
              },
            },
            400,
          );
        }

        const { apiSynthesize, ApiHttpError } = await import("@/lib/api-keys.server");
        try {
          const { audio, mime, creditsCharged } = await apiSynthesize(auth.userId, validated.input);
          return new Response(audio as BodyInit, {
            status: 200,
            headers: {
              "Content-Type": mime,
              "Cache-Control": "no-store",
              "X-Vocalis-Credits-Charged": String(creditsCharged),
              "X-Vocalis-Voice": validated.input.voice,
            },
          });
        } catch (e) {
          if (e instanceof ApiHttpError) return apiJson(e.body, e.status);
          return apiJson(apiErrorBody("generation_failed", "Speech generation failed."), 502);
        }
      },
    },
  },
});
