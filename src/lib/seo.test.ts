import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  privateSeoHead,
  publicSeoHead,
  vocalisCanonical,
  vocalisStructuredData,
  VOCALIS_TITLE,
} from "./seo";

const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));
const robots = readFileSync("public/robots.txt", "utf8");
const sitemap = readFileSync("public/sitemap.xml", "utf8");
const home = readFileSync("src/routes/index.tsx", "utf8");
const pricing = readFileSync("src/routes/pricing.tsx", "utf8");

describe("Vocalis by Verolane SEO", () => {
  it("uses the canonical subdomain and distinct brand title", () => {
    expect(VOCALIS_TITLE).toBe("Vocalis by Verolane — AI Voice Studio");
    expect(vocalisCanonical("/")).toBe("https://vocalis.verolane.ca/");
    expect(vocalisCanonical("pricing")).toBe("https://vocalis.verolane.ca/pricing");
    const head = publicSeoHead({ structuredData: true });
    expect(head.links).toContainEqual({
      rel: "canonical",
      href: "https://vocalis.verolane.ca/",
    });
    expect(head.meta).toContainEqual({ title: VOCALIS_TITLE });
    expect(head.meta).toContainEqual({
      property: "og:site_name",
      content: "Vocalis by Verolane",
    });
    expect(head.meta).toContainEqual({
      name: "twitter:title",
      content: VOCALIS_TITLE,
    });
    expect(JSON.parse(head.scripts[0]!.children)).toMatchObject({
      "@type": "WebApplication",
      name: "Vocalis by Verolane",
      publisher: { name: "Verolane Digital Solutions" },
    });
    expect(vocalisStructuredData.url).toBe("https://vocalis.verolane.ca/");
    expect(home).toContain("publicSeoHead({ structuredData: true })");
    expect(pricing).toContain('path: "/pricing"');
  });

  it("keeps private routes noindex and out of robots/sitemap", () => {
    const head = privateSeoHead("My Library — Vocalis", "Private library.");
    expect(head.meta).toContainEqual({
      name: "robots",
      content: "noindex, nofollow",
    });
    for (const path of ["/auth", "/library", "/voices", "/usage", "/review/", "/checkout/", "/api/"]) {
      expect(robots).toContain(`Disallow: ${path}`);
      expect(sitemap).not.toContain(`vocalis.verolane.ca${path}`);
    }
    expect(robots).toContain("Sitemap: https://vocalis.verolane.ca/sitemap.xml");
    expect(sitemap).toContain("<loc>https://vocalis.verolane.ca/</loc>");
    expect(sitemap).toContain("<loc>https://vocalis.verolane.ca/pricing</loc>");
  });

  it("brands the installable app without changing its short name", () => {
    expect(manifest.name).toBe("Vocalis by Verolane");
    expect(manifest.short_name).toBe("Vocalis");
    expect(manifest.description).toContain("Vocalis by Verolane");
    expect(manifest.lang).toBe("en-CA");
  });
});
