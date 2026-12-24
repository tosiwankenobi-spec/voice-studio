import { describe, expect, it } from "vitest";
import { isSharePath, securityHeaders, withSecurityHeaders } from "./security-headers";

describe("security headers", () => {
  it("locks framing to self on app pages", () => {
    const h = securityHeaders("/voice");
    expect(h["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'self'");
    expect(h["Content-Security-Policy"]).toContain("object-src 'none'");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
  });

  it("keeps the public share player embeddable", () => {
    expect(isSharePath("/share/abc123")).toBe(true);
    expect(isSharePath("/share")).toBe(true);
    expect(isSharePath("/shared")).toBe(false);
    const h = securityHeaders("/share/abc123");
    expect(h["X-Frame-Options"]).toBeUndefined();
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors *");
  });

  it("allows the origins the app actually uses", () => {
    const csp = securityHeaders("/")["Content-Security-Policy"]!;
    for (const bit of [
      "script-src 'self' 'unsafe-inline'",
      "https://fonts.googleapis.com",
      "https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob: https:",
      "connect-src 'self' data: blob: https: wss:",
      "worker-src 'self' blob:",
    ])
      expect(csp).toContain(bit);
  });

  it("stamps headers onto a response without touching status/body", async () => {
    const res = withSecurityHeaders(
      new Response("hello", { status: 201, headers: { "x-frame-options": "DENY" } }),
      "https://vocalis.verolane.ca/share/token1",
    );
    expect(res.status).toBe(201);
    expect(await res.text()).toBe("hello");
    expect(res.headers.get("x-frame-options")).toBeNull();
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors *");
  });
});
