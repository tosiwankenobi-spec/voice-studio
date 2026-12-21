// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { parseTimelineDraftScenes, timelineDraftScenes } from "./timeline-media";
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
