import { API_UNAUTHORIZED_BODY } from "./api-keys";

/** Shared HTTP plumbing for /api/v1/* routes. */

export function apiJson(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extraHeaders },
  });
}

/** The uniform 401 — identical for every auth failure. */
export function apiUnauthorized() {
  return apiJson(API_UNAUTHORIZED_BODY, 401);
}

/**
 * Authenticates the request or returns the response to send instead.
 * Imported dynamically by routes so server code stays server-side.
 */
export async function requireApiAuth(request: Request) {
  const { authenticateApiKey, ApiHttpError } = await import("./api-keys.server");
  try {
    const auth = await authenticateApiKey(request);
    if (!auth) return { auth: null, response: apiUnauthorized() };
    return { auth, response: null };
  } catch (e) {
    if (e instanceof ApiHttpError) return { auth: null, response: apiJson(e.body, e.status) };
    return { auth: null, response: apiUnauthorized() };
  }
}
