import { describe, expect, it } from "vitest";
import {
  STUDIO_TOOLS,
  TOOL_CATEGORIES,
  orderWithFavourites,
  parseToolIds,
  recordRecent,
  searchTools,
  toggleFavourite,
  toolById,
} from "./tool-finder";

describe("tool finder registry", () => {
  it("has unique ids, valid categories and keywords for every tool", () => {
    const ids = STUDIO_TOOLS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(STUDIO_TOOLS.length).toBeGreaterThanOrEqual(20);
    for (const tool of STUDIO_TOOLS) {
      expect(TOOL_CATEGORIES).toContain(tool.category);
      expect(tool.keywords.length).toBeGreaterThan(0);
      expect(tool.blurb.length).toBeGreaterThan(0);
    }
    for (const category of TOOL_CATEGORIES) {
      expect(STUDIO_TOOLS.some((t) => t.category === category)).toBe(true);
    }
  });

  it("search matches names and everyday keywords", () => {
    expect(searchTools("hum")[0]?.id).toBe("hum-remover");
    expect(searchTools("fan noise")[0]?.id).toBe("noise-reduction");
    expect(searchTools("ringtone")[0]?.id).toBe("ringtone");
    expect(searchTools("karaoke").map((t) => t.id)).toContain("vocal-remover");
    expect(searchTools("karaoke").map((t) => t.id)).toContain("lrc-maker");
    expect(searchTools("wav to mp3")[0]?.id).toBe("audio-converter");
    expect(searchTools("zzzznope")).toEqual([]);
    expect(searchTools("")).toHaveLength(STUDIO_TOOLS.length);
  });

  it("category filter narrows and combines with search", () => {
    const analyse = searchTools("", "Analyse");
    expect(analyse.length).toBeGreaterThan(0);
    expect(analyse.every((t) => t.category === "Analyse")).toBe(true);
    expect(searchTools("loudness", "Analyse")[0]?.id).toBe("loudness-timeline");
    expect(searchTools("loudness", "Export").map((t) => t.id)).toEqual([
      "loudness-match",
      "batch-normalize",
    ]);
    expect(searchTools("batch normalize")[0]?.id).toBe("batch-normalize");
  });

  it("favourites toggle, order first, and stored lists parse poison-proof", () => {
    let favs = toggleFavourite([], "hum-remover");
    favs = toggleFavourite(favs, "ringtone");
    expect(favs).toEqual(["ringtone", "hum-remover"]);
    expect(toggleFavourite(favs, "ringtone")).toEqual(["hum-remover"]);
    expect(toggleFavourite(favs, "not-a-tool")).toEqual(favs);
    const ordered = orderWithFavourites(STUDIO_TOOLS, favs);
    expect(ordered[0]?.id).toBe("ringtone");
    expect(ordered[1]?.id).toBe("hum-remover");
    expect(parseToolIds('["hum-remover","bogus","hum-remover",42]')).toEqual(["hum-remover"]);
    expect(parseToolIds("not json")).toEqual([]);
    expect(parseToolIds(null)).toEqual([]);
    expect(parseToolIds({ nope: true })).toEqual([]);
  });

  it("recents are most-recent-first, deduped and capped", () => {
    let recents: string[] = [];
    for (const id of ["eq", "hum-remover", "eq", "ringtone"]) {
      recents = recordRecent(recents, id, 2);
    }
    expect(recents).toEqual(["ringtone", "eq"]);
    expect(recordRecent(recents, "bogus")).toEqual(recents);
    expect(toolById("eq")?.name).toContain("EQ");
  });
});
