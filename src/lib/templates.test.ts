import { describe, expect, it } from "vitest";
import { creditsFor } from "./costs";
import { spokenChars } from "./emotion-tags";
import { emptyProject, parseTimelineProject } from "./timeline";
import {
  TEMPLATES,
  buildTemplateSetup,
  capturePersonalTemplate,
  parsePersonalTemplate,
  personalTemplateSetup,
  readTemplateSetup,
  templateEstimate,
  validateTemplateName,
  TEMPLATE_NAME_MAX,
} from "./templates";

let n = 0;
const ids = () => `id-${++n}`;

describe("built-in templates", () => {
  it("ships at least six templates across studios", () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(6);
    expect(new Set(TEMPLATES.map((t) => t.studio))).toEqual(
      new Set(["timeline", "batch", "dialogue"]),
    );
  });

  it("every template instantiates to a valid setup", () => {
    for (const def of TEMPLATES) {
      const setup = buildTemplateSetup(def.id, ids);
      expect(setup, def.id).not.toBeNull();
      expect(setup!.kind).toBe(def.studio);
      expect(setup!.aspect).toBe(def.aspect);
      if (setup!.project) {
        // Round-trips through the draft parser unchanged in shape.
        const parsed = parseTimelineProject(JSON.parse(JSON.stringify(setup!.project)));
        expect(parsed).not.toBeNull();
        expect(parsed!.clips.length).toBe(setup!.project.clips.length);
        // Placeholder captions are clearly marked replace-me.
        for (const clip of setup!.project.clips)
          if (clip.track === "captions") expect(clip.text).toContain("[Replace]");
      }
    }
    expect(buildTemplateSetup("nope", ids)).toBeNull();
  });

  it("narrated short is 9:16 karaoke; multicam shows angles", () => {
    const short = buildTemplateSetup("narrated-short", ids)!;
    expect(short.aspect).toBe("9:16");
    expect(short.project!.captionLook.look).toBe("karaoke");
    expect(short.sounds[0]?.track).toBe("music");
    const multi = buildTemplateSetup("multicam-tutorial", ids)!;
    expect(multi.showAngles).toBe(true);
    const ad = buildTemplateSetup("product-ad", ids)!;
    expect(ad.project!.captionLook.look).toBe("bold-pop");
    expect(ad.sounds.some((s) => s.track === "effects")).toBe(true);
  });

  it("audiobook pre-splits and dialogue pre-casts", () => {
    const book = buildTemplateSetup("audiobook-chapter", ids)!;
    expect(book.batchText).toContain("Chapter 1");
    expect(book.batchText).toContain("Chapter 3");
    const scene = buildTemplateSetup("dialogue-scene", ids)!;
    expect(scene.cast).toEqual({ Host: "Kore", Guest: "Puck" });
    expect(scene.dialogueScript).toContain("Host:");
  });

  it("estimates price the sample from costs.ts, tags excluded", () => {
    for (const def of TEMPLATES) {
      const est = templateEstimate(def);
      expect(est.credits).toBeGreaterThanOrEqual(1);
      expect(est.chars).toBeGreaterThan(0);
      expect(est.chars).toBeLessThanOrEqual(def.sampleText.length);
    }
    const scene = TEMPLATES.find((t) => t.id === "dialogue-scene")!;
    // Tags are direction, never charged.
    expect(spokenChars("[warm] Hello there.")).toBe(spokenChars("Hello there."));
    expect(templateEstimate(scene).credits).toBe(4); // 4 lines × min 1
    const book = TEMPLATES.find((t) => t.id === "audiobook-chapter")!;
    expect(templateEstimate(book).credits).toBe(3); // 3 chapters × min 1
    const short = TEMPLATES.find((t) => t.id === "narrated-short")!;
    expect(templateEstimate(short).credits).toBe(creditsFor("tts", spokenChars(short.sampleText)));
  });
});

describe("personal templates", () => {
  function projectWithSecrets() {
    const project = emptyProject("Secret project");
    project.clips = [
      {
        id: "a",
        track: "video",
        kind: "video",
        name: "family-holiday.mp4",
        src: "https://signed.example/secret?token=abc",
        path: "user-1/timeline/secret.mp4",
        start: 0,
        duration: 10,
        offset: 2,
        sourceDuration: 30,
        volume: 1,
        fadeIn: 0,
        fadeOut: 0,
        text: "private script words",
      },
      {
        id: "b",
        track: "captions",
        kind: "caption",
        name: "private caption",
        start: 0,
        duration: 5,
        offset: 0,
        sourceDuration: 5,
        volume: 1,
        fadeIn: 0,
        fadeOut: 0,
        text: "my private caption",
        words: [{ w: "my", s: 0, e: 0.4 }],
      },
      {
        id: "c",
        track: "music",
        kind: "audio",
        name: "Calm Piano Bed",
        src: "blob:xyz",
        start: 0,
        duration: 30,
        offset: 0,
        sourceDuration: 30,
        volume: 0.35,
        fadeIn: 1,
        fadeOut: 2,
      },
    ];
    project.programCuts = [{ at: 5, angle: "B" }];
    return project;
  }

  it("captures structure only — no media, names, or text by default", () => {
    const t = capturePersonalTemplate(projectWithSecrets(), "Mine", "9:16", true, false);
    const json = JSON.stringify(t);
    expect(json).not.toContain("signed.example");
    expect(json).not.toContain("secret.mp4");
    expect(json).not.toContain("family-holiday");
    expect(json).not.toContain("private");
    expect(t.sounds).toEqual([
      { soundId: "music-calm-piano", track: "music", start: 0, duration: 30, volume: 0.35 },
    ]);
    expect(t.project.programCuts).toEqual([{ at: 5, angle: "B" }]);
    expect(t.project.clips.find((c) => c.track === "captions")?.text).toContain("[Replace]");
  });

  it("includes text only when explicitly asked", () => {
    const t = capturePersonalTemplate(projectWithSecrets(), "Mine", "16:9", false, true);
    expect(JSON.stringify(t)).toContain("my private caption");
    expect(JSON.stringify(t)).not.toContain("signed.example");
  });

  it("round-trips through storage parse and setup; junk rejected", () => {
    const t = capturePersonalTemplate(projectWithSecrets(), "Mine", "9:16", true, false);
    const parsed = parsePersonalTemplate(JSON.parse(JSON.stringify(t)));
    expect(parsed).not.toBeNull();
    const setup = personalTemplateSetup(parsed!);
    expect(setup.kind).toBe("timeline");
    expect(setup.aspect).toBe("9:16");
    expect(setup.showAngles).toBe(true);
    expect(parsePersonalTemplate(null)).toBeNull();
    expect(parsePersonalTemplate({ v: 2 })).toBeNull();
    expect(parsePersonalTemplate({ v: 1, name: "x", project: { clips: "no" } })).toBeNull();
  });

  it("stored media references are stripped on parse", () => {
    const t = capturePersonalTemplate(projectWithSecrets(), "Mine", "16:9", false, false);
    const poisoned = JSON.parse(JSON.stringify(t));
    poisoned.project.clips[0].src = "https://evil.example/x";
    poisoned.project.clips[0].path = "other-user/file.mp4";
    const parsed = parsePersonalTemplate(poisoned)!;
    expect(JSON.stringify(parsed)).not.toContain("evil.example");
    expect(JSON.stringify(parsed)).not.toContain("other-user");
  });
});

describe("template handoff", () => {
  it("validates kind and strips media", () => {
    const setup = buildTemplateSetup("narrated-short", ids)!;
    const raw = JSON.stringify(setup);
    expect(readTemplateSetup(raw, "timeline")?.name).toBe("Narrated Short");
    expect(readTemplateSetup(raw, "batch")).toBeNull();
    expect(readTemplateSetup("not json", "timeline")).toBeNull();
    expect(readTemplateSetup(null, "timeline")).toBeNull();
    const book = buildTemplateSetup("audiobook-chapter", ids)!;
    expect(readTemplateSetup(JSON.stringify(book), "batch")?.batchText).toContain("Chapter 2");
  });
});

describe("template name validation (save dialog)", () => {
  it("trims and accepts a normal name", () => {
    expect(validateTemplateName("  My podcast setup  ")).toEqual({ name: "My podcast setup" });
  });
  it("rejects empty and whitespace-only names", () => {
    expect(validateTemplateName("")).toEqual({ error: "Give your template a name first." });
    expect(validateTemplateName("   ")).toEqual({ error: "Give your template a name first." });
  });
  it("caps length", () => {
    const long = "x".repeat(TEMPLATE_NAME_MAX + 1);
    expect(validateTemplateName(long)).toEqual({
      error: `Keep the name to ${TEMPLATE_NAME_MAX} characters or fewer.`,
    });
    expect(validateTemplateName("x".repeat(TEMPLATE_NAME_MAX))).toEqual({
      name: "x".repeat(TEMPLATE_NAME_MAX),
    });
  });
});
