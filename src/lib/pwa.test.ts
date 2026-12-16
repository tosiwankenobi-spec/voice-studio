import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));
const sw = readFileSync("public/sw.js", "utf8");
const root = readFileSync("src/routes/__root.tsx", "utf8");
const runtime = readFileSync("src/components/PwaRuntime.tsx", "utf8");

describe("Vocalis PWA", () => {
  it("is installable and opens to projects with useful shortcuts", () => {
    expect(manifest.name).toContain("Vocalis");
    expect(manifest.start_url).toBe("/?source=pwa");
    expect(manifest.scope).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sizes: "192x192", purpose: "any maskable" }),
        expect.objectContaining({ sizes: "512x512", purpose: "any maskable" }),
      ]),
    );
    expect(manifest.shortcuts.map((s: { url: string }) => s.url)).toEqual([
      "/",
      "/voice",
      "/dialogue",
      "/library",
    ]);
  });

  it("caches only public shell/static assets and never private or payment routes", () => {
    for (const path of ["/api/", "/auth", "/checkout", "/library", "/voices", "/usage", "/review/"])
      expect(sw).toContain(`"${path}"`);
    expect(sw).toContain('request.mode === "navigate"');
    expect(sw).toContain('caches.match("/offline.html")');
    expect(sw).toContain("url.origin !== self.location.origin");
    expect(sw).toContain('request.method !== "GET"');
    expect(sw).not.toMatch(/SHELL = \[[^\]]*(?:library|auth|checkout|api)/);
  });

  it("registers in production and exposes media-session controls", () => {
    expect(root).toContain("<PwaRuntime />");
    expect(root).toContain('rel: "manifest"');
    expect(runtime).toContain('navigator.serviceWorker.register("/sw.js"');
    expect(runtime).toContain("import.meta.env.PROD");
    expect(runtime).toContain("MediaMetadata");
    expect(runtime).toContain('"seekbackward"');
  });
});
