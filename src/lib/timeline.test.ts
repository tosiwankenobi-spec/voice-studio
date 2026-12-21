// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  addClip,
  alignClipStart,
  angleAt,
  cutToAngle,
  captionClipsFromText,
  clipAt,
  duplicateClip,
  emptyProject,
  errorMessage,
  gainAt,
  isShortcutBlockedTarget,
  mergeCaptionWithNext,
  moveClip,
  musicGainEnvelope,
  nudgeClip,
  programVisualAt,
  removeProgramCut,
  parseTimelineProject,
  projectDuration,
  splitClip,
  timelineCues,
  timelineExportPlan,
  trackAudible,
  trimClip,
  type TimelineClip,
} from "./timeline";

let n = 0;
const clip = (p: Partial<TimelineClip>): TimelineClip => ({
  id: `c${++n}`,
  track: "voice",
  kind: "audio",
  name: "clip",
  src: "https://example.test/a.wav",
  start: 0,
  duration: 4,
  offset: 0,
  sourceDuration: 10,
  volume: 1,
  fadeIn: 0,
  fadeOut: 0,
  ...p,
});

describe("timeline clip maths", () => {
  it("honours an explicit start (including 0) and slides past same-track overlaps", () => {
    let p = emptyProject();
    p = addClip(p, clip({ start: 0, duration: 4 }));
    // Explicit 0 on the same track overlaps, so it slides past the neighbour.
    p = addClip(p, clip({ start: 0, duration: 3 }));
    expect(p.clips.map((c) => c.start)).toEqual([0, 4]);
    expect(projectDuration(p)).toBe(7);
    const overlap = addClip(p, clip({ start: 2, duration: 2 }));
    expect(overlap.clips[2]!.start).toBe(7);
    // A gap start is honoured exactly — 0 is a position, not "append".
    const gapped = addClip(emptyProject(), clip({ start: 0, duration: 2 }));
    expect(gapped.clips[0]!.start).toBe(0);
  });

  it("an effect at the playhead layers over a music bed instead of sliding to its end", () => {
    let p = emptyProject();
    p = addClip(p, clip({ track: "music", start: 0, duration: 16, volume: 0.35 }));
    p = addClip(p, clip({ track: "effects", start: 0, duration: 0.9, volume: 0.8 }));
    expect(p.clips.map((c) => [c.track, c.start])).toEqual([
      ["music", 0],
      ["effects", 0],
    ]);
    expect(projectDuration(p)).toBe(16);
    const plan = timelineExportPlan(p, "none");
    expect(plan.duration).toBe(16);
    expect(plan.scenes.reduce((a, sc) => a + sc.seconds, 0)).toBeCloseTo(16);
    expect(plan.audio.map((a) => a.startAt)).toEqual([0, 0]);
    // Effects are not ducked under voice; only the music bed is.
    expect(gainAt(plan.audio[1]!.envelope, 0.45)).toBeCloseTo(0.8);
  });

  it("export plan keeps an audio tail past the last visual/caption", () => {
    let p = emptyProject();
    p = addClip(p, clip({ track: "music", start: 0, duration: 16 }));
    p = addClip(p, clip({ track: "effects", start: 16, duration: 0.9 }));
    const plan = timelineExportPlan(p, "none");
    expect(plan.duration).toBeCloseTo(16.9);
    expect(plan.scenes.reduce((a, sc) => a + sc.seconds, 0)).toBeCloseTo(16.9);
    expect(plan.audio[1]).toMatchObject({ startAt: 16, seconds: 0.9 });
  });

  it("move clamps against neighbours and zero", () => {
    let p = emptyProject();
    const a = clip({ start: 0, duration: 4 });
    const b = clip({ start: 6, duration: 2 });
    p = addClip(addClip(p, a), b);
    expect(moveClip(p, b.id, 1).clips.find((c) => c.id === b.id)!.start).toBe(4);
    expect(moveClip(p, a.id, -5).clips.find((c) => c.id === a.id)!.start).toBe(0);
    expect(moveClip(p, a.id, 99).clips.find((c) => c.id === a.id)!.start).toBe(2);
  });

  it("trim start moves in-point; trim end clamps to source and neighbour", () => {
    let p = emptyProject();
    const a = clip({ start: 2, duration: 4, offset: 1, sourceDuration: 6 });
    const b = clip({ start: 8, duration: 2 });
    p = addClip(addClip(p, a), b);
    const trimmed = trimClip(p, a.id, "start", 1).clips.find((c) => c.id === a.id)!;
    expect([trimmed.start, trimmed.offset, trimmed.duration]).toEqual([3, 2, 3]);
    const extended = trimClip(p, a.id, "end", 99).clips.find((c) => c.id === a.id)!;
    expect(extended.duration).toBe(5); // source 6 - offset 1, before neighbour at 8
    const shrunk = trimClip(p, a.id, "end", -99).clips.find((c) => c.id === a.id)!;
    expect(shrunk.duration).toBe(0.2);
  });

  it("split keeps source offsets and rejects edge splits", () => {
    let p = emptyProject();
    const a = clip({ start: 2, duration: 6, offset: 1 });
    p = addClip(p, a);
    const split = splitClip(p, a.id, 5, "new");
    expect(split.clips).toHaveLength(2);
    expect(split.clips[0]!.duration).toBe(3);
    expect(split.clips[1]).toMatchObject({ start: 5, offset: 4, duration: 3 });
    expect(splitClip(p, a.id, 2.1, "x").clips).toHaveLength(1);
    expect(splitClip(p, a.id, 99, "x").clips).toHaveLength(1);
  });

  it("duplicate lands after the original; clipAt respects gaps", () => {
    let p = emptyProject();
    const a = clip({ start: 0, duration: 3 });
    p = duplicateClip(addClip(p, a), a.id, "dup");
    expect(p.clips[1]).toMatchObject({ id: "dup", start: 3 });
    expect(clipAt(p, "voice", 1)?.id).toBe(a.id);
    expect(clipAt(p, "voice", 99)).toBeNull();
    expect(clipAt(p, "music", 1)).toBeNull();
  });

  it("solo wins over other tracks, mute still silences a solo", () => {
    const p = emptyProject();
    p.tracks.music.solo = true;
    expect(trackAudible(p, "music")).toBe(true);
    expect(trackAudible(p, "voice")).toBe(false);
    p.tracks.music.muted = true;
    expect(trackAudible(p, "music")).toBe(false);
  });
});

describe("music ducking", () => {
  it("dips under voice with ramps and honours fades", () => {
    const music = clip({ track: "music", start: 0, duration: 20, volume: 0.8, fadeIn: 2 });
    const env = musicGainEnvelope(music, [{ start: 5, end: 10 }], true);
    expect(gainAt(env, 0)).toBe(0);
    expect(gainAt(env, 3)).toBeCloseTo(0.8);
    expect(gainAt(env, 7)).toBeCloseTo(0.2);
    expect(gainAt(env, 15)).toBeCloseTo(0.8);
    const noDuck = musicGainEnvelope(music, [{ start: 5, end: 10 }], false);
    expect(gainAt(noDuck, 7)).toBeCloseTo(0.8);
  });
});

describe("export plan", () => {
  it("flattens visuals/captions to scenes and voice/music to extra audio", () => {
    let p = emptyProject();
    p = addClip(
      p,
      clip({
        track: "video",
        kind: "image",
        src: "img.png",
        start: 0,
        duration: 6,
        sourceDuration: 3600,
      }),
    );
    p = addClip(
      p,
      clip({ track: "video", kind: "video", src: "v.mp4", start: 6, duration: 4, offset: 2 }),
    );
    p = addClip(p, clip({ track: "voice", start: 1, duration: 8, text: "Hello there world" }));
    p = addClip(p, clip({ track: "music", start: 0, duration: 10, volume: 0.5 }));
    p = addClip(
      p,
      clip({
        track: "captions",
        kind: "caption",
        src: undefined,
        start: 1,
        duration: 4,
        text: "Hello there",
      }),
    );
    const plan = timelineExportPlan(p, "subtitle");
    expect(plan.duration).toBe(10);
    expect(plan.scenes.reduce((a, s) => a + s.seconds, 0)).toBeCloseTo(10);
    expect(plan.scenes[0]).toMatchObject({ image: "img.png" });
    const videoScene = plan.scenes.find((s) => s.video);
    expect(videoScene).toMatchObject({ video: "v.mp4", videoStart: 2 });
    expect(plan.scenes.some((s) => s.text === "Hello there")).toBe(true);
    expect(plan.audio).toHaveLength(2);
    const music = plan.audio.find((a) => a.startAt === 0)!;
    expect(gainAt(music.envelope, 5)).toBeCloseTo(0.125); // ducked under voice
    expect(plan.cues.length).toBeGreaterThan(0);
    expect(plan.cues[0]!.s).toBeGreaterThanOrEqual(1);
  });

  it("gaps become black scenes so timing holds; muted tracks drop out", () => {
    let p = emptyProject();
    p = addClip(
      p,
      clip({
        track: "video",
        kind: "image",
        src: "a.png",
        start: 3,
        duration: 2,
        sourceDuration: 3600,
      }),
    );
    p = addClip(p, clip({ track: "music", start: 0, duration: 5 }));
    p.tracks.music.muted = true;
    const plan = timelineExportPlan(p, "none");
    expect(plan.scenes.map((s) => s.seconds)).toEqual([3, 2]);
    expect(plan.scenes[0]!.image).toBeUndefined();
    expect(plan.audio).toHaveLength(0);
  });

  it("caption cues skip muted clips and caption text splits by sentence", () => {
    const clips = captionClipsFromText(
      "First sentence here. Second one follows! Third?",
      2,
      () => `id${++n}`,
    );
    expect(clips).toHaveLength(3);
    expect(clips[0]!.start).toBe(2);
    expect(clips[1]!.start).toBeGreaterThan(clips[0]!.start);
    let p = emptyProject();
    for (const c of clips) p = addClip(p, c);
    expect(timelineCues(p, "subtitle").length).toBeGreaterThanOrEqual(3);
    p.clips[0]!.muted = true;
    expect(timelineCues(p, "subtitle")[0]!.text).toContain("Second");
  });

  it("transition attaches to the incoming clip's first scene only, clamped", () => {
    let p = emptyProject();
    p = addClip(
      p,
      clip({
        track: "video",
        kind: "image",
        src: "a.png",
        start: 0,
        duration: 4,
        sourceDuration: 3600,
      }),
    );
    p = addClip(
      p,
      clip({
        track: "video",
        kind: "image",
        src: "b.png",
        start: 4,
        duration: 4,
        sourceDuration: 3600,
        transitionIn: { type: "crossfade", duration: 9 },
      }),
    );
    // A caption boundary inside the window must not cut the transition scene.
    p = addClip(
      p,
      clip({
        track: "captions",
        kind: "caption",
        src: undefined,
        start: 4.5,
        duration: 2,
        text: "Hi",
      }),
    );
    const plan = timelineExportPlan(p, "subtitle");
    const withTransition = plan.scenes.filter((sc) => sc.transition);
    expect(withTransition).toHaveLength(1);
    expect(withTransition[0]).toMatchObject({
      image: "b.png",
      transition: { type: "crossfade", duration: 2 },
    });
    expect(withTransition[0]!.seconds).toBeGreaterThanOrEqual(2);
    expect(plan.scenes.reduce((a, sc) => a + sc.seconds, 0)).toBeCloseTo(8);
  });

  it("transition at project start or after a gap has no previous clip to clamp to", () => {
    let p = emptyProject();
    p = addClip(
      p,
      clip({
        track: "video",
        kind: "image",
        src: "a.png",
        start: 2,
        duration: 3,
        sourceDuration: 3600,
        transitionIn: { type: "dip-black", duration: 1 },
      }),
    );
    const plan = timelineExportPlan(p, "none");
    expect(plan.scenes[0]!.image).toBeUndefined(); // black gap scene
    expect(plan.scenes[1]).toMatchObject({
      image: "a.png",
      transition: { type: "dip-black", duration: 1 },
    });
  });

  it("split keeps the transition on the left half only; stored junk is dropped", () => {
    let p = emptyProject();
    const a = clip({
      track: "video",
      kind: "video",
      src: "a.mp4",
      start: 0,
      duration: 6,
      transitionIn: { type: "zoom", duration: 0.8 },
    });
    p = splitClip(addClip(p, a), a.id, 3, "right");
    expect(p.clips[0]!.transitionIn).toEqual({ type: "zoom", duration: 0.8 });
    expect(p.clips[1]!.transitionIn).toBeUndefined();
    const parsed = parseTimelineProject({
      clips: [
        {
          id: "v",
          track: "video",
          kind: "image",
          start: 0,
          duration: 4,
          transitionIn: { type: "slide", duration: 9 },
        },
        {
          id: "w",
          track: "video",
          kind: "image",
          start: 4,
          duration: 4,
          transitionIn: { type: "spin", duration: 1 },
        },
        {
          id: "x",
          track: "voice",
          kind: "audio",
          start: 0,
          duration: 4,
          transitionIn: { type: "zoom", duration: 1 },
        },
      ],
    });
    expect(parsed?.clips[0]!.transitionIn).toEqual({ type: "slide", duration: 2 });
    expect(parsed?.clips[1]!.transitionIn).toBeUndefined();
    expect(parsed?.clips[2]!.transitionIn).toBeUndefined();
  });

  it("parseTimelineProject validates stored JSON", () => {
    expect(parseTimelineProject(null)).toBeNull();
    expect(parseTimelineProject({ clips: "no" })).toBeNull();
    const p = parseTimelineProject({
      title: "Mine",
      duckMusic: false,
      clips: [
        { id: "a", track: "voice", kind: "audio", start: 0, duration: 3, volume: 9 },
        { id: "bad", track: "nope", start: 0, duration: 3 },
        { id: "bad2", track: "voice", start: 0, duration: -1 },
      ],
    });
    expect(p?.title).toBe("Mine");
    expect(p?.duckMusic).toBe(false);
    expect(p?.clips).toHaveLength(1);
    expect(p?.clips[0]!.volume).toBe(1.5);
  });
});

describe("keyboard shortcuts and error messages", () => {
  it("shortcuts never fire from form controls (typing Slide must not split)", () => {
    for (const tagName of ["SELECT", "INPUT", "TEXTAREA", "BUTTON", "select"])
      expect(isShortcutBlockedTarget({ tagName })).toBe(true);
    expect(isShortcutBlockedTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(
      isShortcutBlockedTarget({
        tagName: "SPAN",
        closest: (sel) => (sel.includes("select") ? {} : null),
      }),
    ).toBe(true);
    expect(isShortcutBlockedTarget({ tagName: "DIV", closest: () => null })).toBe(false);
    expect(isShortcutBlockedTarget(null)).toBe(false);
    expect(isShortcutBlockedTarget(undefined)).toBe(false);
  });

  it("surfaces Supabase plain-object error messages", () => {
    expect(errorMessage(new Error("boom"), "fallback")).toBe("boom");
    expect(errorMessage({ message: "violates check constraint" }, "fallback")).toBe(
      "violates check constraint",
    );
    expect(errorMessage({}, "fallback")).toBe("fallback");
    expect(errorMessage(null, "fallback")).toBe("fallback");
    // Messageless PostgREST-style objects must still surface diagnostics,
    // never collapse to the bare fallback (live "Couldn't save." bug).
    expect(
      errorMessage(
        { code: "23514", details: "Failing row contains scenes", hint: "check scenes" },
        "Couldn't save.",
      ),
    ).toBe("Failing row contains scenes — check scenes (23514)");
    expect(errorMessage({ code: "42501" }, "Couldn't save.")).toBe("Couldn't save. (42501)");
    expect(errorMessage("plain string failure", "fallback")).toBe("plain string failure");
    expect(errorMessage({ status: 403 }, "Couldn't save.")).toBe("Couldn't save. (403)");
  });

  it("image-only timeline with a transition plans full-length scenes, no audio", () => {
    let p = emptyProject();
    p = addClip(
      p,
      clip({
        track: "video",
        kind: "image",
        src: "one.png",
        start: 0,
        duration: 4,
        sourceDuration: 3600,
      }),
    );
    p = addClip(
      p,
      clip({
        track: "video",
        kind: "image",
        src: "two.png",
        start: 4,
        duration: 4,
        sourceDuration: 3600,
        transitionIn: { type: "crossfade", duration: 1 },
      }),
    );
    const plan = timelineExportPlan(p, "subtitle");
    expect(plan.duration).toBe(8);
    expect(plan.audio).toEqual([]);
    expect(plan.scenes.map((sc) => sc.seconds)).toEqual([4, 1, 3]);
    expect(plan.scenes.reduce((a, sc) => a + sc.seconds, 0)).toBe(8);
    expect(plan.scenes[0]).toMatchObject({ image: "one.png" });
    expect(plan.scenes[1]).toMatchObject({
      image: "two.png",
      transition: { type: "crossfade", duration: 1 },
    });
    expect(plan.scenes[2]).toMatchObject({ image: "two.png" });
    expect(plan.scenes[2]!.transition).toBeUndefined();
  });
});

describe("styled captions in the project model", () => {
  it("new projects start on Karaoke; old drafts parse to Minimal", () => {
    expect(emptyProject().captionLook.look).toBe("karaoke");
    const old = parseTimelineProject({ title: "old", clips: [] });
    expect(old?.captionLook.look).toBe("minimal");
  });

  it("caption look round-trips through draft JSON", () => {
    const p = {
      ...emptyProject(),
      captionLook: {
        look: "boxed" as const,
        scale: 1.25,
        position: "top" as const,
        color: "#ffee00",
        highlight: "#00ffcc",
        background: true,
        enabled: true,
      },
    };
    expect(parseTimelineProject(JSON.parse(JSON.stringify(p)))?.captionLook).toEqual(p.captionLook);
  });

  it("mergeCaptionWithNext joins text and span; split partitions real words", () => {
    let p = emptyProject();
    p = addClip(
      p,
      clip({
        id: "c1",
        track: "captions",
        kind: "caption",
        start: 0,
        duration: 2,
        text: "hello there",
        words: [
          { w: "hello", s: 0, e: 0.5 },
          { w: "there", s: 1, e: 1.5 },
        ],
      }),
    );
    p = addClip(
      p,
      clip({
        id: "c2",
        track: "captions",
        kind: "caption",
        start: 2,
        duration: 2,
        text: "general kenobi",
        words: [{ w: "general", s: 0, e: 0.5 }],
      }),
    );
    const merged = mergeCaptionWithNext(p, "c1");
    const caps = merged.clips.filter((c) => c.track === "captions");
    expect(caps).toHaveLength(1);
    expect(caps[0]!.text).toBe("hello there general kenobi");
    expect(caps[0]!.duration).toBe(4);
    expect(caps[0]!.words?.at(-1)).toMatchObject({ w: "general", s: 2 });
    const split = splitClip(p, "c1", 0.75, "c1b");
    const halves = split.clips.filter((c) => c.track === "captions" && c.start < 2);
    expect(halves[0]!.words?.map((w) => w.w)).toEqual(["hello"]);
    expect(halves[1]!.words?.[0]).toMatchObject({ w: "there", s: 0.25 });
  });
});

describe("multicam angle switching", () => {
  const multicam = () => {
    let p = emptyProject();
    p = addClip(
      p,
      clip({
        id: "red",
        track: "video",
        kind: "image",
        name: "red",
        src: "red.png",
        start: 0,
        duration: 8,
      }),
    );
    p = addClip(
      p,
      clip({
        id: "blue",
        track: "angleB",
        kind: "image",
        name: "blue",
        src: "blue.png",
        start: 0,
        duration: 8,
      }),
    );
    return p;
  };

  it("cuts B at 3s and back to A at 6s with correct source offsets in export", () => {
    let p = multicam();
    p = cutToAngle(p, "B", 3);
    p = cutToAngle(p, "A", 6);
    expect(p.programCuts.map((c) => [c.at, c.angle])).toEqual([
      [3, "B"],
      [6, "A"],
    ]);
    expect(angleAt(p, 0)).toBe("A");
    expect(angleAt(p, 3)).toBe("B");
    expect(angleAt(p, 5.9)).toBe("B");
    expect(angleAt(p, 6)).toBe("A");
    expect(programVisualAt(p, 4).clip?.id).toBe("blue");
    const plan = timelineExportPlan(p, "none");
    expect(plan.duration).toBe(8);
    expect(plan.scenes.map((sc) => [sc.seconds, sc.image])).toEqual([
      [3, "red.png"],
      [3, "blue.png"],
      [2, "red.png"],
    ]);
  });

  it("re-switching the same spot replaces the cut and drops redundant cuts", () => {
    let p = multicam();
    p = addClip(
      p,
      clip({
        id: "green",
        track: "angleC",
        kind: "image",
        src: "green.png",
        start: 0,
        duration: 8,
      }),
    );
    p = cutToAngle(p, "B", 3);
    p = cutToAngle(p, "C", 3); // same spot: replace, never stack
    expect(p.programCuts).toEqual([{ at: 3, angle: "C", transition: undefined }]);
    p = cutToAngle(p, "A", 6);
    p = cutToAngle(p, "A", 3); // back to A at 3 makes the 6s cut redundant
    expect(p.programCuts).toEqual([]);
    // Switching to the angle already in effect is a no-op (same reference,
    // so the UI doesn't push an undo step).
    expect(cutToAngle(p, "A", 2)).toBe(p);
    const q = cutToAngle(p, "B", 2);
    expect(cutToAngle(q, "B", 4)).toBe(q);
  });

  it("angle with no clip at the playhead is black in preview model and export", () => {
    let p = emptyProject();
    p = addClip(p, clip({ track: "video", kind: "image", src: "red.png", start: 0, duration: 8 }));
    p = addClip(
      p,
      clip({ track: "angleB", kind: "image", src: "blue.png", start: 5, duration: 3 }),
    );
    p = cutToAngle(p, "B", 2);
    expect(programVisualAt(p, 3)).toMatchObject({ angle: "B", clip: null });
    const plan = timelineExportPlan(p, "none");
    const black = plan.scenes.find((sc) => !sc.image && !sc.video);
    expect(black?.seconds).toBe(3); // 2s..5s gap on Angle B
    expect(plan.scenes.at(-1)?.image).toBe("blue.png");
  });

  it("cut transition rides the incoming segment; delete restores prior angle", () => {
    let p = multicam();
    p = cutToAngle(p, "B", 3, { type: "crossfade", duration: 1 });
    const plan = timelineExportPlan(p, "none");
    expect(plan.scenes[1]?.transition).toEqual({ type: "crossfade", duration: 1 });
    expect(plan.scenes[0]?.transition).toBeUndefined();
    p = removeProgramCut(p, 3);
    expect(p.programCuts).toEqual([]);
    expect(angleAt(p, 4)).toBe("A");
  });

  it("video angle clips export with source offset at the cut", () => {
    let p = emptyProject();
    p = addClip(
      p,
      clip({
        track: "video",
        kind: "video",
        src: "a.mp4",
        start: 0,
        duration: 8,
        sourceDuration: 8,
      }),
    );
    p = addClip(
      p,
      clip({
        track: "angleB",
        kind: "video",
        src: "b.mp4",
        start: 0,
        duration: 8,
        offset: 2,
        sourceDuration: 10,
      }),
    );
    p = cutToAngle(p, "B", 3);
    const plan = timelineExportPlan(p, "none");
    expect(plan.scenes[1]).toMatchObject({ video: "b.mp4", videoStart: 5 });
  });

  it("nudge and align move angle clips with neighbour clamps", () => {
    let p = multicam();
    p = nudgeClip(p, "blue", 1 / 30);
    expect(p.clips.find((c) => c.id === "blue")?.start).toBeCloseTo(0.033);
    p = alignClipStart(p, "blue", 0);
    expect(p.clips.find((c) => c.id === "blue")?.start).toBe(0);
    p = alignClipStart(p, "blue", 2.5);
    expect(p.clips.find((c) => c.id === "blue")?.start).toBe(2.5);
  });

  it("draft round-trip restores angles + cuts; old drafts parse with no cuts", () => {
    let p = multicam();
    p = cutToAngle(p, "B", 3, { type: "slide", duration: 0.6 });
    const parsed = parseTimelineProject(JSON.parse(JSON.stringify(p)));
    expect(parsed?.programCuts).toEqual([
      { at: 3, angle: "B", transition: { type: "slide", duration: 0.6 } },
    ]);
    expect(parsed?.clips.some((c) => c.track === "angleB")).toBe(true);
    expect(parsed?.tracks.angleB).toEqual({ muted: false, solo: false });
    const legacy = parseTimelineProject({
      title: "old",
      clips: [{ id: "x", track: "video", kind: "image", name: "x", start: 0, duration: 4 }],
      tracks: { video: { muted: false, solo: false } },
    });
    expect(legacy?.programCuts).toEqual([]);
    expect(legacy?.tracks.angleC).toEqual({ muted: false, solo: false });
    // Junk cuts are dropped, not trusted.
    const junk = parseTimelineProject({
      clips: [],
      programCuts: [
        { at: -1, angle: "B" },
        { at: 2, angle: "Z" },
        { at: 2, angle: "B", transition: { type: "nope", duration: 1 } },
        "junk",
      ],
    });
    expect(junk?.programCuts).toEqual([{ at: 2, angle: "B", transition: undefined }]);
  });
});
