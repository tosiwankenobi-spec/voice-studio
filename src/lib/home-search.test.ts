import { describe, expect, it } from "vitest";
import { homeWorkItems, searchHomeWork } from "./home-search";

const rows = {
  scripts: [
    {
      id: "s1",
      title: "Coffee shop intro",
      content: "Welcome to the bakery on Main Street",
      updated_at: "2026-12-01T00:00:00Z",
    },
    {
      id: "s2",
      title: "Old episode",
      content: "A very old script about winter tires",
      updated_at: "2026-01-01T00:00:00Z",
    },
  ],
  clips: [
    {
      id: "c1",
      text: "Dubbed French greeting",
      voice: "Dubbed · French · Kore (AI-generated)",
      created_at: "2026-11-01T00:00:00Z",
    },
  ],
  media: [
    { id: "m1", prompt: "a cozy bakery at sunrise", kind: "image", created_at: "2026-10-01T00:00:00Z" },
  ],
  timelines: [{ id: "t1", title: "Bakery launch cut", updated_at: "2026-12-20T00:00:00Z" }],
  templates: [{ id: "p1", title: "Podcast weekly", updated_at: "2026-09-01T00:00:00Z" }],
  ads: [{ id: "a1", product: { title: "Winter tires sale" }, updated_at: "2026-08-01T00:00:00Z" }],
};

describe("home workspace search", () => {
  it("flattens all saved work newest-first with deep links", () => {
    const items = homeWorkItems(rows);
    expect(items).toHaveLength(7);
    expect(items[0]).toMatchObject({ id: "t-t1", to: "/timeline", search: { draft: "t1" } });
    expect(items.find((i) => i.id === "s-s1")).toMatchObject({
      to: "/voice",
      search: { script: "s1" },
    });
  });

  it("finds old items beyond the recent five, by body text too", () => {
    const items = homeWorkItems(rows);
    // "winter tires" lives in the oldest script's body and an ad title —
    // neither would be in a 5-item recents list.
    expect(searchHomeWork(items, "winter tires").map((i) => i.id)).toEqual(["a-a1", "s-s2"]);
    expect(searchHomeWork(items, "bakery").map((i) => i.id)).toEqual(["t-t1", "s-s1", "m-m1"]);
    expect(searchHomeWork(items, "french").map((i) => i.id)).toEqual(["c-c1"]);
    expect(searchHomeWork(items, "podcast").map((i) => i.id)).toEqual(["p-p1"]);
    expect(searchHomeWork(items, "")).toEqual([]);
    expect(searchHomeWork(items, "nonexistent")).toEqual([]);
  });
});
