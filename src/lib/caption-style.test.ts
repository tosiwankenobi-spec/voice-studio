import { describe, expect, it } from "vitest";
import {
  activeWordIndex,
  captionFrameAt,
  captionExportOptions,
  captionLayout,
  captionLookPreset,
  chunkStyleForLook,
  parseCaptionLook,
  parseClipWords,
  type CaptionLookSettings,
} from "./caption-style";

describe("parseCaptionLook", () => {
  it("defaults old drafts (no settings) to Minimal", () => {
    expect(parseCaptionLook(undefined).look).toBe("minimal");
    expect(parseCaptionLook(null).look).toBe("minimal");
    expect(parseCaptionLook("karaoke").look).toBe("minimal");
  });

  it("round-trips a stored look and clamps junk per-field", () => {
    const stored = {
      look: "karaoke",
      scale: 9,
      position: "top",
      color: "#FF0000",
      highlight: "yellow",
      background: true,
    };
    const parsed = parseCaptionLook(stored);
    expect(parsed.look).toBe("karaoke");
    expect(parsed.scale).toBe(1.6);
    expect(parsed.position).toBe("top");
    expect(parsed.color).toBe("#ff0000");
    expect(parsed.highlight).toBe("#ffd60a"); // junk -> preset
    expect(parsed.background).toBe(true);
    expect(parseCaptionLook(parsed)).toEqual(parsed);
  });

  it("rejects unknown looks", () => {
    expect(parseCaptionLook({ look: "neon" }).look).toBe("minimal");
  });
});

describe("captionLayout safe zones", () => {
  it("keeps 9:16 bottom captions above the platform UI zone", () => {
    const layout = captionLayout(captionLookPreset("karaoke"), 1080, 1920);
    expect(layout.y).toBe(0.7);
    expect(layout.maxWidthFraction).toBeLessThanOrEqual(0.86);
  });

  it("uses lower-third for 16:9 and centre for Bold Pop", () => {
    expect(captionLayout(captionLookPreset("minimal"), 1920, 1080).y).toBe(0.86);
    expect(captionLayout(captionLookPreset("bold-pop"), 1080, 1920).y).toBe(0.5);
    expect(captionLayout(captionLookPreset("bold-pop"), 1080, 1920).uppercase).toBe(true);
    expect(captionLayout(captionLookPreset("boxed"), 1080, 1080).y).toBe(0.82);
  });

  it("scales font fraction with user scale, clamped", () => {
    const base = captionLayout(captionLookPreset("karaoke"), 1080, 1920).fontFraction;
    const big = captionLayout({ ...captionLookPreset("karaoke"), scale: 1.5 }, 1080, 1920);
    expect(big.fontFraction).toBeCloseTo(base * 1.5);
  });
});

describe("chunkStyleForLook", () => {
  it("maps looks to cue chunking", () => {
    expect(chunkStyleForLook("karaoke")).toBe("karaoke");
    expect(chunkStyleForLook("bold-pop")).toBe("bold");
    expect(chunkStyleForLook("minimal")).toBe("subtitle");
    expect(chunkStyleForLook("boxed")).toBe("subtitle");
  });
});

describe("activeWordIndex / captionFrameAt", () => {
  const clip = { text: "one two three four five six", start: 10, duration: 6 };

  it("distributes words proportionally and flags estimated", () => {
    const early = captionFrameAt(clip, 10.2, captionLookPreset("karaoke"))!;
    expect(early.estimated).toBe(true);
    expect(early.cue.words[early.activeIndex]?.w).toBe("one");
    const late = captionFrameAt(clip, 15.5, captionLookPreset("karaoke"))!;
    expect(late.cue.words[late.activeIndex]?.w).toBe("six");
  });

  it("karaoke highlight moves monotonically with the playhead", () => {
    let last = -1;
    for (let t = 10; t < 16; t += 0.25) {
      const frame = captionFrameAt(clip, t, captionLookPreset("karaoke"))!;
      const global = frame.cue.words[frame.activeIndex]?.w;
      const idx = clip.text.split(" ").indexOf(global ?? "");
      expect(idx).toBeGreaterThanOrEqual(last);
      last = idx;
    }
  });

  it("uses real word timings when present, not estimated", () => {
    const timed = {
      text: "hello world",
      start: 2,
      duration: 4,
      words: [
        { w: "hello", s: 0.5, e: 1 },
        { w: "world", s: 3, e: 3.5 },
      ],
    };
    const frame = captionFrameAt(timed, 2.7, captionLookPreset("karaoke"))!;
    expect(frame.estimated).toBe(false);
    expect(frame.cue.words[frame.activeIndex]?.w).toBe("hello");
    const frame2 = captionFrameAt(timed, 5.2, captionLookPreset("karaoke"))!;
    expect(frame2.cue.words[frame2.activeIndex]?.w).toBe("world");
  });

  it("returns null outside the clip and strips emotion tags", () => {
    expect(captionFrameAt(clip, 9, captionLookPreset("karaoke"))).toBeNull();
    expect(captionFrameAt(clip, 16, captionLookPreset("karaoke"))).toBeNull();
    const tagged = captionFrameAt(
      { text: "[whispers] secret words here", start: 0, duration: 3 },
      0.2,
      captionLookPreset("karaoke"),
    )!;
    expect(tagged.cue.text).not.toContain("whispers");
  });

  it("activeWordIndex is -1 before the first word", () => {
    expect(activeWordIndex([{ w: "a", s: 1, e: 2 }], 0.5)).toBe(-1);
    expect(activeWordIndex([{ w: "a", s: 1, e: 2 }], 1)).toBe(0);
  });
});

describe("parseClipWords", () => {
  it("accepts valid timings and rejects junk wholesale", () => {
    expect(parseClipWords([{ w: "hi", s: 0, e: 0.5 }], 2)).toEqual([{ w: "hi", s: 0, e: 0.5 }]);
    expect(parseClipWords([{ w: "hi", s: -1, e: 0.5 }], 2)).toBeUndefined();
    expect(parseClipWords("nope", 2)).toBeUndefined();
    expect(parseClipWords([], 2)).toBeUndefined();
  });
});

describe("preset tweak reset (Boxed/Minimal defect)", () => {
  it("pill is on only for Boxed; Minimal is pill-free and smaller", () => {
    expect(captionLookPreset("boxed").background).toBe(true);
    expect(captionLookPreset("minimal").background).toBe(false);
    expect(captionLookPreset("karaoke").background).toBe(false);
    expect(captionLookPreset("bold-pop").background).toBe(false);
    const boxed = captionLayout(captionLookPreset("boxed"), 1080, 1920);
    const minimal = captionLayout(captionLookPreset("minimal"), 1080, 1920);
    expect(minimal.fontFraction).toBeLessThan(boxed.fontFraction);
  });

  it("selecting a preset fully resets tweaks incl. position", () => {
    // Simulate Boxed -> Minimal -> Bold Pop -> Karaoke: each selection is
    // the preset wholesale, so no pill/position/scale leaks across.
    let look: CaptionLookSettings = { ...captionLookPreset("boxed"), scale: 1.6, position: "top" };
    look = captionLookPreset("minimal");
    expect(look).toEqual(captionLookPreset("minimal"));
    expect(look.background).toBe(false);
    expect(look.position).toBe("bottom");
    look = captionLookPreset("bold-pop");
    expect(look.position).toBe("centre");
    look = captionLookPreset("karaoke");
    expect(look.position).toBe("bottom");
    expect(look.background).toBe(false);
    expect(look.scale).toBe(1);
  });
});

describe("captionExportOptions single source of truth", () => {
  it("export derives from panel look, ignoring any stale dropdown value", () => {
    const karaoke = captionLookPreset("karaoke");
    const staleDropdown = "subtitle"; // legacy dropdown left on Two-line
    const opts = captionExportOptions(karaoke);
    expect(opts.captions).toBe("karaoke");
    expect(opts.captions).not.toBe(staleDropdown);
    expect(opts.captionLook).toBe(karaoke);
    expect(captionExportOptions(captionLookPreset("bold-pop")).captions).toBe("bold");
    expect(captionExportOptions(captionLookPreset("boxed")).captions).toBe("subtitle");
    expect(captionExportOptions(captionLookPreset("minimal")).captions).toBe("subtitle");
  });

  it("enabled:false maps legacy No captions; preview frame hides too", () => {
    const off = { ...captionLookPreset("karaoke"), enabled: false };
    expect(captionExportOptions(off)).toEqual({ captions: "none", captionLook: undefined });
    const clip = { text: "Hello there friend", start: 0, duration: 3 };
    expect(captionFrameAt(clip, 1, off)).toBeNull();
    expect(captionFrameAt(clip, 1, captionLookPreset("karaoke"))).not.toBeNull();
    expect(parseCaptionLook({ look: "karaoke", enabled: false }).enabled).toBe(false);
    expect(parseCaptionLook({ look: "karaoke" }).enabled).toBe(true);
    expect(parseCaptionLook({ look: "minimal", background: true }).background).toBe(true);
  });
});
