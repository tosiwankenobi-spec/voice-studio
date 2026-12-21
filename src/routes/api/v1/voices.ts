import { createFileRoute } from "@tanstack/react-router";
import { API_VOICES } from "@/lib/api-keys";

/** GET /api/v1/voices — stock voices available through the API. Free. */
export const Route = createFileRoute("/api/v1/voices")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { apiJson, requireApiAuth } = await import("@/lib/api-http.server");
        const { auth, response } = await requireApiAuth(request);
        if (!auth) return response;
        return apiJson({
          voices: API_VOICES.map((v) => ({
            id: v.id,
            name: v.name,
            type: v.type,
            credits_per_1000_chars: 1,
          })),
        });
      },
    },
  },
});
