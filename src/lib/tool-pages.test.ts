import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STUDIO_TOOLS } from "./tool-finder";
import {
  EXTRA_FREE_TOOLS,
  TOOL_PAGES,
  relatedTools,
  toolBySlug,
  toolPageFaqs,
  toolPageJsonLd,
  toolPagePath,
  toolPageSteps,
} from "./tool-pages";

const sitemap = readFileSync("public/sitemap.xml", "utf8");
const robots = readFileSync("public/robots.txt", "utf8");

describe("Studio Sound tool landing pages (63 free + 1 paid)", () => {
  it("gives every Studio Sound tool a unique slug and page", () => {
    expect(STUDIO_TOOLS).toHaveLength(64);
    const slugs = STUDIO_TOOLS.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const tool of STUDIO_TOOLS) {
      expect(tool.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(toolBySlug(tool.slug)).toBe(tool);
      expect(TOOL_PAGES[tool.id], `page content for ${tool.id}`).toBeDefined();
    }
    expect(Object.keys(TOOL_PAGES)).toHaveLength(STUDIO_TOOLS.length);
    expect(toolBySlug("no-such-tool")).toBeUndefined();
  });

  it("keeps titles and descriptions unique and sane lengths", () => {
    const titles = STUDIO_TOOLS.map((t) => TOOL_PAGES[t.id]!.title);
    const descriptions = STUDIO_TOOLS.map((t) => TOOL_PAGES[t.id]!.description);
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(descriptions).size).toBe(descriptions.length);
    for (const tool of STUDIO_TOOLS) {
      const page = TOOL_PAGES[tool.id]!;
      expect(page.title.length, tool.id).toBeGreaterThan(25);
      expect(page.title.length, tool.id).toBeLessThanOrEqual(75);
      expect(page.description.length, tool.id).toBeGreaterThan(90);
      expect(page.description.length, tool.id).toBeLessThanOrEqual(200);
      expect(page.heading.length, tool.id).toBeGreaterThan(3);
      expect(page.intro.length, tool.id).toBeGreaterThan(120);
      expect(toolPageSteps(tool)).toHaveLength(3);
      const faqs = toolPageFaqs(tool);
      expect(faqs).toHaveLength(4);
      for (const faq of faqs) {
        expect(faq.q.endsWith("?")).toBe(true);
        expect(faq.a.length).toBeGreaterThan(40);
      }
    }
  });

  it("never claims fake proof in page copy", () => {
    for (const tool of STUDIO_TOOLS) {
      const page = TOOL_PAGES[tool.id]!;
      const copy = `${page.title} ${page.description} ${page.intro}`;
      expect(copy).not.toMatch(/aggregateRating|★|testimonial|trusted by \d/i);
    }
  });

  it("related tools are real, distinct and never itself", () => {
    for (const tool of STUDIO_TOOLS) {
      const related = relatedTools(tool);
      expect(related).toHaveLength(3);
      expect(new Set(related.map((t) => t.id)).size).toBe(3);
      expect(related.some((t) => t.id === tool.id)).toBe(false);
    }
  });

  it("JSON-LD is a WebApplication plus FAQ, no ratings; only free tools claim a free offer", () => {
    for (const tool of STUDIO_TOOLS) {
      const [app, faq] = toolPageJsonLd(tool) as unknown as [
        Record<string, unknown>,
        { mainEntity: unknown[] },
      ];
      expect(app["@type"]).toBe("WebApplication");
      expect(app["url"]).toBe(`https://vocalis.verolane.ca${toolPagePath(tool)}`);
      if (tool.paid) expect(app).not.toHaveProperty("offers");
      else expect(app["offers"]).toMatchObject({ price: "0", priceCurrency: "CAD" });
      expect(app).not.toHaveProperty("aggregateRating");
      expect(faq.mainEntity).toHaveLength(4);
    }
  });

  it("the one paid tool is labelled paid everywhere, never free", () => {
    const paid = STUDIO_TOOLS.filter((t) => t.paid);
    expect(paid.map((t) => t.id)).toEqual(["voice-isolation"]);
    const tool = paid[0]!;
    expect(tool.name).toContain("20 credits/min");
    expect(tool.blurb).toMatch(/Paid/);
    const page = TOOL_PAGES[tool.id]!;
    const copy = `${page.title} ${page.description} ${page.heading} ${page.intro}`;
    expect(copy).toContain("20 credits");
    expect(page.title).not.toMatch(/free/i);
    const faqs = toolPageFaqs(tool);
    expect(faqs.some((f) => /Is AI voice isolation free\?/.test(f.q) && /^No/.test(f.a))).toBe(
      true,
    );
    expect(faqs.some((f) => /sent to ElevenLabs/.test(f.a))).toBe(true);
    expect(toolPageSteps(tool).join(" ")).toContain("10 minutes");
    expect(STUDIO_TOOLS.length + EXTRA_FREE_TOOLS.length).toBe(67);
  });

  it("sitemap lists the index, every tool page and the extra free tools", () => {
    expect(sitemap).toContain("<loc>https://vocalis.verolane.ca/tools</loc>");
    for (const tool of STUDIO_TOOLS) {
      expect(sitemap).toContain(`<loc>https://vocalis.verolane.ca/tools/${tool.slug}</loc>`);
    }
    for (const extra of EXTRA_FREE_TOOLS) {
      expect(sitemap).toContain(`<loc>https://vocalis.verolane.ca${extra.path}</loc>`);
    }
    expect(robots).not.toContain("Disallow: /tools");
  });

  it("index count in the title matches the real tool count", () => {
    const index = readFileSync("src/routes/tools.index.tsx", "utf8");
    const total = STUDIO_TOOLS.length + EXTRA_FREE_TOOLS.length;
    expect(index).toContain(`${total} Browser Tools`);
    expect(index).toContain("66 Free");
    const enhance = readFileSync("src/routes/enhance.tsx", "utf8");
    expect(enhance).toContain("64 audio tools");
    expect(enhance).toContain("63 free");
    expect(enhance).toContain("20 credits/min");
  });
});
