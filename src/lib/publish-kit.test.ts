import { describe, expect, it } from "vitest";
import {
  PLATFORM_RULES,
  aiTitlesInstruction,
  buildPackage,
  chaptersToSrt,
  disclosureLine,
  hashtagsFor,
  packageText,
  parseAiTitles,
  parseChapters,
  estimateThumbTextWidth,
  thumbFontSize,
  thumbLayout,
  thumbLines,
  thumbLogoRect,
  thumbSafeZone,
  type ThumbFormat,
  titleOptions,
  type PublishInput,
} from "./publish-kit";

const input: PublishInput = {
  topic: "Vocalis exact-cost voice studio",
  script: "Welcome to Vocalis, where the exact credit cost shows before you spend.",
  link: "https://vocalis.verolane.ca",
  aiGenerated: true,
  chaptersText: "0:00 Intro\n0:42 Exact costs\n2:10 Timeline tour",
};

describe("platform rules", () => {
  it("carries real guidance limits per platform", () => {
    expect(PLATFORM_RULES.youtube.titleMax).toBe(100);
    expect(PLATFORM_RULES.youtube.captionMax).toBe(5000);
    expect(PLATFORM_RULES.tiktok.captionMax).toBe(2200);
    expect(PLATFORM_RULES.instagram.hashtagsRecommended).toBe(30);
  });

  it("warns when the caption exceeds platform guidance", () => {
    const pkg = buildPackage(
      { ...input, link: `https://example.com/${"x".repeat(2300)}` },
      "tiktok",
    );
    expect(pkg.warnings.some((w) => w.includes("2,200"))).toBe(true);
  });
});

describe("titles", () => {
  it("makes five free template options within YouTube guidance", () => {
    const titles = titleOptions(input.topic);
    expect(titles).toHaveLength(5);
    expect(titles[0]).toBe("Vocalis exact-cost voice studio");
    for (const t of titles) expect(t.length).toBeLessThanOrEqual(100);
  });

  it("returns none without a topic and trims very long topics", () => {
    expect(titleOptions("  ")).toEqual([]);
    for (const t of titleOptions("x".repeat(200))) expect(t.length).toBeLessThanOrEqual(100);
  });

  it("parses AI titles back to at most five clean lines", () => {
    expect(parseAiTitles("1. One\n2) Two\n\n3. Three\n4. Four\n5. Five\n6. Six")).toEqual([
      "One",
      "Two",
      "Three",
      "Four",
      "Five",
    ]);
    expect(aiTitlesInstruction(input.topic, "youtube")).toContain("exactly 5 YouTube title");
  });
});

describe("disclosure", () => {
  it("is included automatically for AI content, per platform", () => {
    for (const platform of ["youtube", "tiktok", "instagram"] as const) {
      const pkg = buildPackage(input, platform);
      expect(pkg.disclosure).toContain("AI-generated");
      expect(pkg.description).toContain(pkg.disclosure);
      expect(pkg.checklist.some((c) => c.startsWith("AI disclosure set"))).toBe(true);
    }
  });

  it("is empty only when the user marks content not AI-generated", () => {
    expect(disclosureLine("youtube", false)).toBe("");
    const pkg = buildPackage({ ...input, aiGenerated: false }, "youtube");
    expect(pkg.description).not.toContain("AI-generated");
  });
});

describe("package", () => {
  it("builds chapters, hashtags, pinned comment and checklist", () => {
    const pkg = buildPackage(input, "youtube");
    expect(pkg.chapters).toHaveLength(3);
    expect(pkg.description).toContain("0:42 Exact costs");
    expect(pkg.hashtags[0]).toBe("#vocalisexactcostvoicestudio");
    expect(pkg.pinnedComment).toContain("AI-generated");
    expect(pkg.checklist.some((c) => c.includes("Not made for kids"))).toBe(true);
  });

  it("uses a link placeholder and warns when no link is set", () => {
    const pkg = buildPackage({ ...input, link: "" }, "tiktok");
    expect(pkg.description).toContain("[your link here]");
    expect(pkg.warnings.some((w) => w.includes("placeholder"))).toBe(true);
  });

  it("exports a labelled plain-text package that never claims to post", () => {
    const text = packageText(buildPackage(input, "instagram"), input.topic);
    expect(text).toContain("PUBLISH PACKAGE — Instagram");
    expect(text).toContain("does not post anything");
    expect(text).toContain("[ ] ");
    expect(text).toContain("PINNED COMMENT:");
  });

  it("caps hashtags at the platform recommendation", () => {
    const many = { ...input, script: Array.from({ length: 60 }, (_, i) => `topic${i}`).join(" ") };
    expect(hashtagsFor(many, "tiktok").length).toBeLessThanOrEqual(8);
  });
});

describe("chapters and SRT", () => {
  it("parses, sorts and drops junk lines", () => {
    const chapters = parseChapters("2:10 Later\njunk line\n0:00 Start\n1:02:03 Deep");
    expect(chapters.map((c) => c.at)).toEqual(["0:00", "2:10", "1:02:03"]);
  });

  it("renders SRT cues ending at the next chapter", () => {
    const srt = chaptersToSrt(parseChapters(input.chaptersText));
    expect(srt).toContain("00:00:00,000 --> 00:00:42,000");
    expect(srt).toContain("Exact costs");
  });
});

describe("thumbnail maths", () => {
  it("keeps text inside safe zones for both formats", () => {
    const wide = thumbSafeZone("16:9");
    expect(wide.x + wide.width).toBeLessThanOrEqual(1280);
    expect(wide.y + wide.height).toBeLessThan(720);
    const tall = thumbSafeZone("9:16");
    expect(tall.y).toBeGreaterThanOrEqual(200);
    expect(tall.x + tall.width).toBeLessThan(1080);
  });

  it("wraps 3–5 words and shrinks type for long lines", () => {
    expect(thumbLines("EXACT COSTS NO SURPRISES", 2)).toEqual(["EXACT COSTS", "NO SURPRISES"]);
    expect(thumbFontSize("OK", "16:9")).toBeGreaterThan(
      thumbFontSize("EXTRAORDINARY CLAIMS", "16:9"),
    );
    expect(thumbFontSize("EXACT COSTS", "9:16")).toBeLessThanOrEqual(150);
  });

  // Regression (live 2026-12-21): "EXACT COSTS. NO SURPRISES." at 1280×720
  // ran to the edge and "NO" sat under the top-right logo. Every line must
  // fit its logo-aware allowed width and clear the reserved logo rect.
  it.each(["16:9", "9:16"] as ThumbFormat[])(
    "keeps 'EXACT COSTS. NO SURPRISES.' clear of the logo at %s",
    (format) => {
      const layout = thumbLayout("EXACT COSTS. NO SURPRISES.", format);
      const logo = thumbLogoRect(format);
      expect(layout.logo).toEqual(logo);
      expect(layout.lines.length).toBeGreaterThan(1);
      for (const line of layout.lines) {
        expect(line.width).toBeLessThanOrEqual(line.maxWidth);
        expect(line.width).toBeCloseTo(estimateThumbTextWidth(line.text, layout.size));
        // Inside the safe zone with margin from the canvas edge.
        expect(line.x).toBeGreaterThanOrEqual(layout.zone.x);
        expect(line.x + line.width).toBeLessThanOrEqual(layout.zone.x + layout.zone.width);
        // No overlap with the reserved logo corner.
        const overlapsLogo =
          line.x < logo.x + logo.width &&
          line.x + line.width > logo.x &&
          line.y < logo.y + logo.height &&
          line.y + layout.size > logo.y;
        expect(overlapsLogo).toBe(false);
      }
      expect(layout.block.y + layout.block.height).toBeLessThanOrEqual(
        layout.zone.y + layout.zone.height,
      );
    },
  );

  it("shrinks and hard-splits very long words instead of clipping", () => {
    for (const format of ["16:9", "9:16"] as ThumbFormat[]) {
      const layout = thumbLayout("EXTRAORDINARYCHARACTERISTICS SURPRISES", format);
      for (const line of layout.lines) {
        expect(line.width).toBeLessThanOrEqual(line.maxWidth);
        expect(line.x + line.width).toBeLessThanOrEqual(layout.zone.x + layout.zone.width);
      }
    }
    const many = thumbLayout("ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT", "16:9");
    for (const line of many.lines) expect(line.width).toBeLessThanOrEqual(line.maxWidth);
    expect(thumbLayout("", "16:9").lines[0]?.text).toContain("YOUR");
  });
});
