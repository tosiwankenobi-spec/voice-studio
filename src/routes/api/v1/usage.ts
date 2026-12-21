import { createFileRoute } from "@tanstack/react-router";
import { apiErrorBody } from "@/lib/api-keys";

/** GET /api/v1/usage — plan and credits for the key's owner. Free. */
export const Route = createFileRoute("/api/v1/usage")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { apiJson, requireApiAuth } = await import("@/lib/api-http.server");
        const { auth, response } = await requireApiAuth(request);
        if (!auth) return response;
        const { apiUsageSummary, ApiHttpError } = await import("@/lib/api-keys.server");
        try {
          return apiJson(await apiUsageSummary(auth.userId));
        } catch (e) {
          if (e instanceof ApiHttpError) return apiJson(e.body, e.status);
          return apiJson(apiErrorBody("unavailable", "Couldn't check your usage. Try again."), 503);
        }
      },
    },
  },
});
