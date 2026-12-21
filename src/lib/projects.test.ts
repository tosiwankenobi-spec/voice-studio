import { describe, expect, it } from "vitest";
import {
  builtinTemplateItems,
  clipItems,
  draftItems,
  filterProjects,
  formatDuration,
  isInternalDraftLook,
  matchesProjectSearch,
  projectStats,
  projectTarget,
  recentActivity,
  relativeTime,
  scriptItems,
  sortProjects,
  validDraftId,
  type ProjectItem,
} from "./projects";

const draft = (look: string | null, extra: object = {}) => ({
  id: `id-${look ?? "plain"}`,
  title: "A saved row",
  look,
  updated_at: "2026-12-21T10:00:00Z",
  ...extra,
});

describe("draftItems marker filtering", () => {
  it("surfaces only timeline and personal-template marker rows", () => {
    const items = draftItems([
      draft("__timeline__"),
      draft("__template__"),
      draft("__pronunciation__"),
      draft("cinematic"),
      draft(null),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["timeline", "template"]);
    expect(items.some((i) => i.title.includes("__"))).toBe(false);
  });

  it("builds timeline detail from caption look, clips and duration", () => {
    const [item] = draftItems([
      draft("__timeline__", { captionLookLabel: "Karaoke", clipCount: 1, durationSeconds: 65 }),
    ]);
    expect(item?.detail).toBe("Karaoke captions · 1 clip · 1:05");
  });

  it("flags pronunciation settings as internal", () => {
    expect(isInternalDraftLook("__pronunciation__")).toBe(true);
    expect(isInternalDraftLook("__timeline__")).toBe(false);
    expect(isInternalDraftLook(null)).toBe(false);
  });
});

describe("item builders", () => {
  it("scripts carry char counts and searchable content", () => {
    const [item] = scriptItems([
      { id: "s1", title: "Intro", content: "hello world", updated_at: "2026-12-21T09:00:00Z" },
    ]);
    expect(item).toMatchObject({ kind: "script", detail: "11 characters", body: "hello world" });
  });

  it("clips use the voice label as title so 'French' finds the dub", () => {
    const items = clipItems([
      {
        id: "c1",
        voice: "Dubbed · French · Kore (AI-generated)",
        text: "Bienvenue dans l'émission.",
        created_at: "2026-12-21T11:10:00Z",
      },
    ]);
    expect(items[0]?.title).toContain("French");
    expect(matchesProjectSearch(items[0]!, "french")).toBe(true);
    expect(matchesProjectSearch(items[0]!, "bienvenue")).toBe(true);
  });

  it("built-in templates are dateless and flagged builtin", () => {
    const [item] = builtinTemplateItems([
      {
        id: "podcast",
        title: "Podcast episode",
        tagline: "Warm intro",
        studioLabel: "Timeline",
        aspect: "16:9",
        sampleCredits: 1,
      },
    ]);
    expect(item).toMatchObject({ kind: "template", builtin: true, updatedAt: "" });
    expect(item?.detail).toContain("sample ≈ 1 credit");
  });
});

const item = (partial: Partial<ProjectItem>): ProjectItem => ({
  key: "k",
  kind: "script",
  id: "1",
  title: "Title",
  detail: "",
  body: "",
  updatedAt: "2026-12-21T10:00:00Z",
  ...partial,
});

describe("search / filter / sort", () => {
  const items = [
    item({ key: "a", kind: "timeline", title: "Ad cut", updatedAt: "2026-12-21T08:00:00Z" }),
    item({
      key: "b",
      kind: "script",
      title: "ad script",
      body: "buy now",
      updatedAt: "2026-12-21T12:00:00Z",
    }),
    item({
      key: "c",
      kind: "clip",
      title: "Kore",
      body: "welcome",
      updatedAt: "2026-12-20T12:00:00Z",
    }),
    item({ key: "d", kind: "template", title: "Podcast", builtin: true, updatedAt: "" }),
  ];

  it("filters by kind and multi-word search across fields", () => {
    expect(filterProjects(items, "script", "").map((i) => i.key)).toEqual(["b"]);
    expect(filterProjects(items, "all", "ad").map((i) => i.key)).toEqual(["a", "b"]);
    expect(filterProjects(items, "all", "ad buy").map((i) => i.key)).toEqual(["b"]);
    expect(filterProjects(items, "all", "  ").length).toBe(4);
  });

  it("sorts recent first with dateless built-ins last", () => {
    expect(sortProjects(items, "recent").map((i) => i.key)).toEqual(["b", "a", "c", "d"]);
  });

  it("sorts by name case-insensitively", () => {
    expect(sortProjects(items, "name").map((i) => i.key)).toEqual(["a", "b", "c", "d"]);
  });

  it("recent activity excludes dateless items and honours the limit", () => {
    expect(recentActivity(items, 2).map((i) => i.key)).toEqual(["b", "a"]);
  });
});

describe("stats and targets", () => {
  it("counts per kind, total excludes built-ins", () => {
    const stats = projectStats([
      item({ kind: "timeline" }),
      item({ kind: "script" }),
      item({ kind: "clip" }),
      item({ kind: "clip" }),
      item({ kind: "template" }),
      item({ kind: "template", builtin: true }),
    ]);
    expect(stats).toEqual({ timelines: 1, scripts: 1, clips: 2, templates: 2, total: 5 });
  });

  it("deep-links timelines and scripts, clips/templates act in place", () => {
    expect(projectTarget(item({ kind: "timeline", id: "t1" }))).toEqual({
      to: "/timeline",
      search: { draft: "t1" },
    });
    expect(projectTarget(item({ kind: "script", id: "s1" }))).toEqual({
      to: "/voice",
      search: { script: "s1" },
    });
    expect(projectTarget(item({ kind: "clip" }))).toBeNull();
    expect(projectTarget(item({ kind: "template" }))).toBeNull();
  });

  it("validates draft deep-link ids", () => {
    expect(validDraftId("123e4567-e89b-12d3-a456-426614174000")).toBe(
      "123e4567-e89b-12d3-a456-426614174000",
    );
    expect(validDraftId("not-a-uuid")).toBeUndefined();
    expect(validDraftId(42)).toBeUndefined();
    expect(validDraftId(undefined)).toBeUndefined();
  });
});

describe("formatting", () => {
  it("formats durations", () => {
    expect(formatDuration(5.9)).toBe("0:06");
    expect(formatDuration(125)).toBe("2:05");
    expect(formatDuration(-3)).toBe("0:00");
  });

  it("relative time buckets", () => {
    const now = new Date("2026-12-21T12:00:00Z").getTime();
    expect(relativeTime("2026-12-21T11:59:40Z", now)).toBe("just now");
    expect(relativeTime("2026-12-21T11:45:00Z", now)).toBe("15m ago");
    expect(relativeTime("2026-12-21T09:00:00Z", now)).toBe("3h ago");
    expect(relativeTime("2026-12-19T12:00:00Z", now)).toBe("2d ago");
    expect(relativeTime("", now)).toBe("");
    expect(relativeTime("junk", now)).toBe("");
  });
});
