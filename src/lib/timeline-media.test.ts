// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  writes: [] as Record<string, unknown>[],
  writeResults: [] as { data: unknown; error: unknown }[],
  listRows: [] as { id: string; title: string; updated_at: string; revision: number }[],
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      const builder: {
        insert: (values: Record<string, unknown>) => unknown;
        update: (values: Record<string, unknown>) => unknown;
        select: () => unknown;
        eq: () => unknown;
        order: () => Promise<unknown>;
        maybeSingle: () => Promise<unknown>;
        then: (resolve: (v: unknown) => void) => void;
      } = {} as never;
      const chain = () => builder;
      builder.insert = (values: Record<string, unknown>) => {
        db.writes.push(values);
        return builder;
      };
      builder.update = (values: Record<string, unknown>) => {
        db.writes.push(values);
        return builder;
      };
      builder.select = chain;
      builder.eq = chain;
      builder.order = () => Promise.resolve({ data: db.listRows, error: null });
      builder.maybeSingle = () =>
        Promise.resolve(db.writeResults.shift() ?? { data: null, error: null });
      builder.then = (resolve: (v: unknown) => void) =>
        resolve(db.writeResults.shift() ?? { data: null, error: null });
      return builder;
    },
  },
}));
import { parseTimelineDraftScenes, saveTimelineDraft, timelineDraftScenes } from "./timeline-media";
import { emptyProject, type TimelineClip } from "./timeline";

const imageClip: TimelineClip = {
  id: "img1",
  track: "video",
  kind: "image",
  name: "scene-two.png",
  src: "https://signed.example/two.png?token=x",
  path: "user-1/timeline/two.png",
  start: 4,
  duration: 4,
  offset: 0,
  sourceDuration: 3600,
  volume: 0.8,
  fadeIn: 0,
  fadeOut: 0,
  transitionIn: { type: "crossfade", duration: 1 },
};

describe("timeline draft storage shape", () => {
  it("stores the project as a one-element array (scenes CHECK requires array)", () => {
    const project = { ...emptyProject("Mine"), clips: [imageClip] };
    const scenes = timelineDraftScenes(project);
    expect(Array.isArray(scenes)).toBe(true);
    expect(scenes).toHaveLength(1);
    // Durable path kept, signed URL stripped, transition preserved.
    expect(scenes[0]!.clips[0]).toMatchObject({
      path: "user-1/timeline/two.png",
      transitionIn: { type: "crossfade", duration: 1 },
    });
    expect(scenes[0]!.clips[0]!.src).toBeUndefined();
    // Round-trips through the parser used on open.
    const parsed = parseTimelineDraftScenes(JSON.parse(JSON.stringify(scenes)));
    expect(parsed?.title).toBe("Mine");
    expect(parsed?.clips[0]).toMatchObject({
      track: "video",
      start: 4,
      transitionIn: { type: "crossfade", duration: 1 },
    });
  });

  it("tolerates a legacy bare-object payload and rejects junk", () => {
    const project = { ...emptyProject("Legacy"), clips: [imageClip] };
    expect(parseTimelineDraftScenes(JSON.parse(JSON.stringify(project)))?.title).toBe("Legacy");
    expect(parseTimelineDraftScenes([])).toBeNull();
    expect(parseTimelineDraftScenes(null)).toBeNull();
    expect(parseTimelineDraftScenes("nope")).toBeNull();
  });
});

describe("saveTimelineDraft", () => {
  beforeEach(() => {
    db.writes = [];
    db.writeResults = [];
    db.listRows = [];
  });

  it("sends explicit user_id and array scenes, returns the row", async () => {
    db.writeResults = [
      { data: { id: "d1", revision: 1, updated_at: new Date().toISOString() }, error: null },
    ];
    const row = await saveTimelineDraft(emptyProject("Mine"), null, "user-1");
    expect(row.id).toBe("d1");
    expect(db.writes[0]).toMatchObject({ user_id: "user-1", look: "__timeline__", revision: 1 });
    expect(Array.isArray(db.writes[0]!["scenes"])).toBe(true);
  });

  it("adopts a landed row when the write response errors, without duplicating", async () => {
    db.writeResults = [{ data: null, error: { code: "XX000" } }];
    db.listRows = [{ id: "d2", title: "Mine", updated_at: new Date().toISOString(), revision: 1 }];
    const row = await saveTimelineDraft(emptyProject("Mine"), null, "user-1");
    expect(row.id).toBe("d2");
    expect(db.writes).toHaveLength(1);
  });

  it("retries without return=representation, then confirms by listing", async () => {
    db.writeResults = [
      { data: null, error: { code: "PGRST000" } },
      { data: null, error: null },
    ];
    // First list (recovery) sees nothing; second list (confirm) sees the row.
    let lists = 0;
    const rows = [{ id: "d3", title: "Mine", updated_at: new Date().toISOString(), revision: 1 }];
    Object.defineProperty(db, "listRows", {
      get: () => (++lists > 1 ? rows : []),
      configurable: true,
    });
    const row = await saveTimelineDraft(emptyProject("Mine"), null, "user-1");
    expect(row.id).toBe("d3");
    expect(db.writes).toHaveLength(2);
    Object.defineProperty(db, "listRows", { value: [], writable: true, configurable: true });
  });

  it("throws the original error when nothing lands", async () => {
    const failure = { code: "42501", message: "row-level security" };
    db.writeResults = [
      { data: null, error: failure },
      { data: null, error: failure },
    ];
    await expect(saveTimelineDraft(emptyProject("Mine"), null, "user-1")).rejects.toBe(failure);
  });
});
