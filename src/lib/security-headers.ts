/**
 * Security response headers, applied to every response in src/server.ts.
 *
 * CSP notes (each allowance is load-bearing — do not tighten blindly):
 * - script-src 'unsafe-inline': TanStack Start hydration + the Lovable
 *   events script are inline/same-origin; there is no nonce plumbing.
 * - style/font: Google Fonts stylesheet + font files, inline styles.
 * - img/media/connect https: (+ wss:): Supabase signed URLs and realtime,
 *   ElevenLabs preview audio, and user-supplied product photos in Product
 *   Ad are arbitrary https origins; data:/blob: carry generated media.
 * - frame-ancestors: the app itself is 'self' only (clickjacking guard,
 *   mirrored by X-Frame-Options: SAMEORIGIN), but /share/<token> is a
 *   public player people may embed, so share pages allow any ancestor
 *   and omit X-Frame-Options. The share page has no account actions.
 */
export function isSharePath(pathname: string): boolean {
  return pathname === "/share" || pathname.startsWith("/share/");
}

export function securityHeaders(pathname: string): Record<string, string> {
  const share = isSharePath(pathname);
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "connect-src 'self' data: blob: https: wss:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://checkout.stripe.com https://billing.stripe.com",
    share ? "frame-ancestors *" : "frame-ancestors 'self'",
  ].join("; ");
  const headers: Record<string, string> = {
    "Content-Security-Policy": csp,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
  if (!share) headers["X-Frame-Options"] = "SAMEORIGIN";
  return headers;
}

/** Return a copy of `response` with the security headers set. */
export function withSecurityHeaders(response: Response, requestUrl: string): Response {
  let pathname = "/";
  try {
    pathname = new URL(requestUrl).pathname;
  } catch {
    // Keep the strict default for unparseable URLs.
  }
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(securityHeaders(pathname))) {
    headers.set(name, value);
  }
  if (isSharePath(pathname)) headers.delete("X-Frame-Options");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
