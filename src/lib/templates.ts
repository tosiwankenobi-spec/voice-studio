import { captionLookPreset } from "./caption-style";
import { creditsFor } from "./costs";
import { spokenChars } from "./emotion-tags";
import { BUILT_IN_SOUNDS } from "./sounds";
import {
  emptyProject,
  parseTimelineProject,
  type TimelineClip,
  type TimelineProject,
  type TrackKind,
} from "./timeline";

/**
 * Project templates — one-click studio setups. Pure definitions +
 * instantiation: a template builds the real setup (Timeline project with
 * placeholder captions, Batch chapter text, Dialogue cast/lines) and hands
 * it to the studio through an account-scoped session handoff. Nothing
 * spends; generation stays behind the existing approval gates.
 *
 * Personal templates capture a Timeline project's STRUCTURE only (tracks,
 * caption look, aspect, cuts, built-in sound choices). Private media paths,
 * signed URLs and scripts are stripped unless the user explicitly includes
 * text. They ride the existing video_drafts table (look="__template__").
 */

export type TemplateStudio = "timeline" | "batch" | "dialogue";
export type TemplateAspect = "16:9" | "9:16" | "1:1";

export type SoundPlacement = {
  soundId: string;
  track: TrackKind;
  start: number;
  duration: number;
  volume: number;
};

export type TemplateSetup = {
  v: 1;
  kind: TemplateStudio;
  name: string;
  aspect: TemplateAspect;
  showAngles: boolean;
  project?: TimelineProject;
  sounds: SoundPlacement[];
  batchText?: string;
  dialogueScript?: string;
  cast?: Record<string, string>;
};

export type TemplateDef = {
  id: string;
  title: string;
  tagline: string;
  studio: TemplateStudio;
  aspect: TemplateAspect;
  /** Exactly what instantiation creates. */
  setup: string[];
  /** Sample spoken text the estimate is priced from. */
  sampleText: string;
  /** How the sample estimate is counted (per chapter/line rounding). */
  estimateNote: string;
  timeToFirst: string;
};

const cap = (id: string, text: string, start: number, duration: number): TimelineClip => ({
  id,
  track: "captions",
  kind: "caption",
  name: text.slice(0, 48),
  start,
  duration,
  offset: 0,
  sourceDuration: duration,
  volume: 1,
  fadeIn: 0,
  fadeOut: 0,
  text,
});

function timelineProject(
  title: string,
  look: Parameters<typeof captionLookPreset>[0],
  captions: TimelineClip[],
): TimelineProject {
  const project = emptyProject(title);
  project.captionLook = captionLookPreset(look);
  project.clips = captions;
  project.duckMusic = true;
  return project;
}

const PODCAST_SAMPLE =
  "Welcome back to the show. Today we are talking about the one decision that changes everything, and why most people put it off. By the end you will know exactly what to do next.";
const AD_SAMPLE =
  "Stop scrolling. This solves the problem in ten seconds flat. Tap the link and try it today.";
const SHORT_SAMPLE =
  "Here is the thing nobody tells you. Small steps beat big plans, every single time. Start with one today.";
const MULTICAM_SAMPLE =
  "Welcome to the tutorial. First, look at the screen. Now watch my hands. That is the whole trick.";
const AUDIOBOOK_SAMPLE = [
  "Chapter 1: The Beginning",
  "The road out of town was empty, and Mara liked it that way. She had packed light: one bag, one map, and a promise she intended to keep.",
  "",
  "Chapter 2: The Middle",
  "By noon the river had changed colour. Mara stopped, listened, and understood that the map was older than the land it described.",
  "",
  "Chapter 3: The End",
  "She arrived before dark. The promise, kept at last, weighed almost nothing at all.",
].join("\n");
const DIALOGUE_SAMPLE = [
  "Host: [warm] Welcome to the show. Today we are settling this once and for all.",
  "Guest: [excited] Finally. I have been waiting to say this out loud.",
  "Host: Then say it plainly, so everyone can follow.",
  "Guest: [calm] Start small, finish one thing, then start the next.",
].join("\n");

export const TEMPLATES: TemplateDef[] = [
  {
    id: "podcast-episode",
    title: "Podcast episode",
    tagline: "Intro, main segment and outro with a ducking music bed.",
    studio: "timeline",
    aspect: "16:9",
    setup: [
      "Timeline, 16:9, Minimal captions",
      "Placeholder captions for intro (0–10s), main (10–50s), outro (50–60s)",
      "Calm Piano bed placed on Music, ducking under voice",
      "Brand kit applies at export",
    ],
    sampleText: PODCAST_SAMPLE,
    estimateNote: "sample intro narration, stock voice",
    timeToFirst: "Under a minute to a first export",
  },
  {
    id: "audiobook-chapter",
    title: "Audiobook chapter",
    tagline: "Manuscript split into chapters, exact estimate before you spend.",
    studio: "batch",
    aspect: "16:9",
    setup: [
      "Batch Studio pre-split into 3 sample chapters",
      "Stock narrator cast, emotion tags honoured",
      "Exact per-chapter estimate shown before approval",
      "Numbered zip + chapters.txt when done",
    ],
    sampleText: AUDIOBOOK_SAMPLE,
    estimateNote: "3 sample chapters, rounded per chapter, stock voice",
    timeToFirst: "About a minute to first chapter audio",
  },
  {
    id: "product-ad",
    title: "Product ad (9:16)",
    tagline: "Hook, benefit, call to action — Bold Pop captions, upbeat bed.",
    studio: "timeline",
    aspect: "9:16",
    setup: [
      "Timeline, 9:16, Bold Pop centred captions",
      "Hook (0–3s), benefit (3–9s), CTA (9–12s) placeholder captions",
      "Upbeat Pop bed + whoosh on Effects at the hook",
      "Brand kit applies at export",
    ],
    sampleText: AD_SAMPLE,
    estimateNote: "sample ad narration, stock voice",
    timeToFirst: "Under a minute to a first export",
  },
  {
    id: "narrated-short",
    title: "Narrated Short",
    tagline: "Karaoke word-highlight captions in the 9:16 safe zone.",
    studio: "timeline",
    aspect: "9:16",
    setup: [
      "Timeline, 9:16, Karaoke caption preset (bottom safe zone)",
      "Three placeholder caption chunks over 15 seconds",
      "Ambient Drift bed low on Music, ducking under voice",
      "Brand kit applies at export",
    ],
    sampleText: SHORT_SAMPLE,
    estimateNote: "sample Short narration, stock voice",
    timeToFirst: "Under a minute to a first export",
  },
  {
    id: "dialogue-scene",
    title: "Dialogue scene",
    tagline: "Two voices cast, emotion tags in the lines, ready to generate.",
    studio: "dialogue",
    aspect: "16:9",
    setup: [
      "Multi-voice studio with Host + Guest pre-cast",
      "Four sample lines with emotion tags (never charged)",
      "Per-line generation behind the usual approval",
    ],
    sampleText: DIALOGUE_SAMPLE,
    estimateNote: "4 sample lines, rounded per line, stock voices",
    timeToFirst: "About a minute to first line audio",
  },
  {
    id: "multicam-tutorial",
    title: "Multicam tutorial",
    tagline: "Angle A screen, Angle B camera — cut live with 1/2/3.",
    studio: "timeline",
    aspect: "16:9",
    setup: [
      "Timeline, 16:9, angle lanes shown (A screen, B camera, C spare)",
      "Placeholder captions marking screen / hands / wrap-up beats",
      "Record-to-angle ready; manual sync nudge/align",
      "Minimal captions, brand kit at export",
    ],
    sampleText: MULTICAM_SAMPLE,
    estimateNote: "sample narration if you voice it, stock voice",
    timeToFirst: "A few minutes including recording",
  },
];

export const templateById = (id: string) => TEMPLATES.find((t) => t.id === id) ?? null;

/**
 * Honest sample estimate from costs.ts: stock TTS, emotion tags excluded,
 * rounded per request the way the ledger rounds (per chapter / per line).
 */
export function templateEstimate(def: TemplateDef): { credits: number; chars: number } {
  if (def.id === "audiobook-chapter") {
    const chapters = def.sampleText.split(/\n\s*\n/).filter((c) => c.trim());
    const chars = chapters.reduce((sum, c) => sum + spokenChars(c), 0);
    const credits = chapters.reduce((sum, c) => sum + creditsFor("tts", spokenChars(c)), 0);
    return { credits, chars };
  }
  if (def.id === "dialogue-scene") {
    const lines = def.sampleText.split("\n").filter((l) => l.includes(":"));
    const spoken = lines.map((l) => l.slice(l.indexOf(":") + 1));
    const chars = spoken.reduce((sum, l) => sum + spokenChars(l), 0);
    const credits = spoken.reduce((sum, l) => sum + creditsFor("tts", spokenChars(l)), 0);
    return { credits, chars };
  }
  const chars = spokenChars(def.sampleText);
  return { credits: creditsFor("tts", chars), chars };
}

/** Build the real setup a template instantiates. Pure; ids injected. */
export function buildTemplateSetup(id: string, newId: () => string): TemplateSetup | null {
  switch (id) {
    case "podcast-episode":
      return {
        v: 1,
        kind: "timeline",
        name: "Podcast episode",
        aspect: "16:9",
        showAngles: false,
        project: timelineProject("Podcast episode", "minimal", [
          cap(newId(), "[Replace] Welcome back to the show — your intro line here.", 0, 10),
          cap(newId(), "[Replace] Main segment — add your voice clip, captions follow.", 10, 40),
          cap(newId(), "[Replace] Outro — thanks for listening, see you next week.", 50, 10),
        ]),
        sounds: [
          { soundId: "music-calm-piano", track: "music", start: 0, duration: 60, volume: 0.35 },
        ],
      };
    case "product-ad":
      return {
        v: 1,
        kind: "timeline",
        name: "Product ad",
        aspect: "9:16",
        showAngles: false,
        project: timelineProject("Product ad", "bold-pop", [
          cap(newId(), "[Replace] Stop scrolling — the hook.", 0, 3),
          cap(newId(), "[Replace] The benefit, in one plain sentence.", 3, 6),
          cap(newId(), "[Replace] Tap the link — try it today.", 9, 3),
        ]),
        sounds: [
          { soundId: "music-upbeat", track: "music", start: 0, duration: 12, volume: 0.35 },
          { soundId: "sfx-whoosh", track: "effects", start: 0, duration: 0.9, volume: 0.8 },
        ],
      };
    case "narrated-short":
      return {
        v: 1,
        kind: "timeline",
        name: "Narrated Short",
        aspect: "9:16",
        showAngles: false,
        project: timelineProject("Narrated Short", "karaoke", [
          cap(newId(), "[Replace] Here is the thing nobody tells you.", 0, 5),
          cap(newId(), "[Replace] Small steps beat big plans, every time.", 5, 5),
          cap(newId(), "[Replace] Start with one today.", 10, 5),
        ]),
        sounds: [
          { soundId: "music-ambient", track: "music", start: 0, duration: 15, volume: 0.25 },
        ],
      };
    case "multicam-tutorial":
      return {
        v: 1,
        kind: "timeline",
        name: "Multicam tutorial",
        aspect: "16:9",
        showAngles: true,
        project: timelineProject("Multicam tutorial", "minimal", [
          cap(newId(), "[Replace] Welcome — Angle A is your screen.", 0, 5),
          cap(newId(), "[Replace] Press 2 to cut to Angle B, your camera.", 5, 5),
          cap(newId(), "[Replace] Press 1 to come back. That is the whole trick.", 10, 5),
        ]),
        sounds: [],
      };
    case "audiobook-chapter":
      return {
        v: 1,
        kind: "batch",
        name: "Audiobook chapter",
        aspect: "16:9",
        showAngles: false,
        sounds: [],
        batchText: AUDIOBOOK_SAMPLE,
      };
    case "dialogue-scene":
      return {
        v: 1,
        kind: "dialogue",
        name: "Dialogue scene",
        aspect: "16:9",
        showAngles: false,
        sounds: [],
        dialogueScript: DIALOGUE_SAMPLE,
        cast: { Host: "Kore", Guest: "Puck" },
      };
    default:
      return null;
  }
}

/* ---------- personal templates: structure only, privacy by default ---------- */

export type PersonalTemplate = {
  v: 1;
  name: string;
  aspect: TemplateAspect;
  showAngles: boolean;
  includeText: boolean;
  project: TimelineProject;
  sounds: SoundPlacement[];
};

const soundIdByName = (name: string) => BUILT_IN_SOUNDS.find((s) => s.name === name)?.id ?? null;

export const TEMPLATE_NAME_MAX = 80;

/** Validate a personal-template name from the save dialog. Returns the
 * trimmed name, or a plain reason the form can show inline. */
export function validateTemplateName(raw: string): { name: string } | { error: string } {
  const name = raw.trim();
  if (!name) return { error: "Give your template a name first." };
  if (name.length > TEMPLATE_NAME_MAX)
    return { error: `Keep the name to ${TEMPLATE_NAME_MAX} characters or fewer.` };
  return { name };
}

/**
 * Capture a project's structure as a personal template. Media src/path and
 * word timings are always stripped; clip names become generic (built-in
 * sound names survive so beds can re-render); caption/script text survives
 * only when includeText is explicitly true.
 */
export function capturePersonalTemplate(
  project: TimelineProject,
  name: string,
  aspect: TemplateAspect,
  showAngles: boolean,
  includeText: boolean,
): PersonalTemplate {
  const sounds: SoundPlacement[] = [];
  const clips: TimelineClip[] = [];
  for (const clip of project.clips) {
    const soundId =
      clip.track === "music" || clip.track === "effects" ? soundIdByName(clip.name) : null;
    if (soundId) {
      sounds.push({
        soundId,
        track: clip.track,
        start: clip.start,
        duration: clip.duration,
        volume: clip.volume,
      });
      continue;
    }
    clips.push({
      id: clip.id,
      track: clip.track,
      kind: clip.kind,
      name: clip.track === "captions" ? "Caption" : `${clip.track} slot`,
      start: clip.start,
      duration: clip.duration,
      offset: 0,
      sourceDuration: clip.duration,
      volume: clip.volume,
      fadeIn: clip.fadeIn,
      fadeOut: clip.fadeOut,
      muted: clip.muted,
      transitionIn: clip.transitionIn,
      text:
        clip.track === "captions"
          ? includeText
            ? clip.text
            : "[Replace] caption text"
          : includeText
            ? clip.text
            : undefined,
    });
  }
  return {
    v: 1,
    name: name.trim().slice(0, 80) || "My template",
    aspect,
    showAngles,
    includeText,
    project: {
      title: name.trim().slice(0, 80) || "My template",
      clips,
      tracks: project.tracks,
      duckMusic: project.duckMusic,
      captionLook: project.captionLook,
      programCuts: project.programCuts,
    },
    sounds,
  };
}

/** Validate a stored personal template (junk → null). */
export function parsePersonalTemplate(raw: unknown): PersonalTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Partial<PersonalTemplate>;
  if (t.v !== 1 || typeof t.name !== "string" || !t.name.trim()) return null;
  const project = parseTimelineProject(t.project);
  if (!project) return null;
  // Defence in depth: never let stored media references back in.
  project.clips = project.clips.map((c) => ({ ...c, src: undefined, path: undefined }));
  return {
    v: 1,
    name: t.name.slice(0, 80),
    aspect: t.aspect === "9:16" || t.aspect === "1:1" ? t.aspect : "16:9",
    showAngles: t.showAngles === true,
    includeText: t.includeText === true,
    project,
    sounds: parseSounds(t.sounds),
  };
}

function parseSounds(raw: unknown): SoundPlacement[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((s) => {
    if (!s || typeof s !== "object") return [];
    const p = s as Partial<SoundPlacement>;
    if (
      typeof p.soundId !== "string" ||
      !BUILT_IN_SOUNDS.some((b) => b.id === p.soundId) ||
      typeof p.start !== "number" ||
      typeof p.duration !== "number" ||
      !(p.duration > 0)
    )
      return [];
    return [
      {
        soundId: p.soundId,
        track: p.track === "effects" ? ("effects" as const) : ("music" as const),
        start: Math.max(0, p.start),
        duration: p.duration,
        volume: Math.max(0, Math.min(1.5, p.volume ?? 0.35)),
      },
    ];
  });
}

export function personalTemplateSetup(template: PersonalTemplate): TemplateSetup {
  return {
    v: 1,
    kind: "timeline",
    name: template.name,
    aspect: template.aspect,
    showAngles: template.showAngles,
    project: template.project,
    sounds: template.sounds,
  };
}

/* ---------- session handoff (account-scoped, consumed once) ---------- */

export function templateSetupKey(userId: string) {
  return `vocalis:template-setup:${userId}`;
}

export function readTemplateSetup(raw: string | null, kind: TemplateStudio): TemplateSetup | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<TemplateSetup>;
    if (s.v !== 1 || s.kind !== kind || typeof s.name !== "string") return null;
    const base: TemplateSetup = {
      v: 1,
      kind,
      name: s.name.slice(0, 80),
      aspect: s.aspect === "9:16" || s.aspect === "1:1" ? s.aspect : "16:9",
      showAngles: s.showAngles === true,
      sounds: parseSounds(s.sounds),
    };
    if (kind === "timeline") {
      const project = parseTimelineProject(s.project);
      if (!project) return null;
      project.clips = project.clips.map((c) => ({ ...c, src: undefined, path: undefined }));
      return { ...base, project };
    }
    if (kind === "batch") {
      if (typeof s.batchText !== "string" || !s.batchText.trim()) return null;
      return { ...base, batchText: s.batchText.slice(0, 200000) };
    }
    if (typeof s.dialogueScript !== "string" || !s.dialogueScript.trim()) return null;
    const cast: Record<string, string> = {};
    if (s.cast && typeof s.cast === "object")
      for (const [k, v] of Object.entries(s.cast))
        if (typeof v === "string") cast[k.slice(0, 40)] = v.slice(0, 40);
    return { ...base, dialogueScript: s.dialogueScript.slice(0, 60000), cast };
  } catch {
    return null;
  }
}
