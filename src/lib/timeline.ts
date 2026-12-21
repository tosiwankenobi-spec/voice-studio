import {
  buildCues,
  estimateWordTimes,
  type CaptionStyle,
  type Cue,
  type TimedWord,
} from "./captions";
import {
  NEW_PROJECT_CAPTION_LOOK,
  parseCaptionLook,
  parseClipWords,
  type CaptionLookSettings,
} from "./caption-style";
import { clampTransition, parseTransition, type ClipTransition } from "./transitions";
import type { RenderScene } from "./video-export";

export type { ClipTransition, TransitionType } from "./transitions";

/**
 * Multitrack Timeline Studio model — pure, tested, no React/storage.
 *
 * Tracks: Video/B-roll (Angle A / program source), Angle B, Angle C,
 * Voice, Music, Effects, Captions. Multicam: `programCuts` switch the
 * program view between angle lanes at a time; angle source clips are
 * never overwritten, so re-switching a spot replaces its cut and undo
 * restores the exact prior cut list. Clips
 * on the same track never overlap: moves and trims clamp against neighbours.
 * Effects get their own track so a whoosh can sit at the playhead over a
 * music bed instead of sliding to the bed's end. Export flattens the
 * timeline at every clip boundary into the existing exportVideo scene list
 * (visuals + burned captions) plus scheduled extra audio (voice, music and
 * effects with gain/fades/ducking), so there is one exporter.
 */

/**
 * True when a keyboard event target is a form control / editable element,
 * so Timeline shortcuts (Space/S/Delete/Ctrl+Z) must not fire — typing
 * "Slide" in the Transition <select> once split the clip via the S key.
 */
export function isShortcutBlockedTarget(
  target:
    | {
        tagName?: string;
        isContentEditable?: boolean;
        closest?: (selector: string) => unknown;
      }
    | null
    | undefined,
): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? "").toUpperCase();
  if (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(tag)) return true;
  return !!target.closest?.(
    'input, textarea, select, button, [contenteditable], [role="textbox"], [role="combobox"], [role="listbox"]',
  );
}

/**
 * Human message from Error or Supabase/PostgREST plain-object errors.
 * A live save failure once surfaced only the generic fallback because the
 * thrown object carried no usable `message`; extract every diagnostic
 * field (code/details/hint/name) and string errors so the real cause is
 * always visible in the toast instead of "Couldn't save."
 */
export function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error instanceof Error && error.message) return error.message;
  const e = error as {
    message?: unknown;
    code?: unknown;
    details?: unknown;
    hint?: unknown;
    name?: unknown;
    status?: unknown;
  } | null;
  const parts = [e?.message, e?.details, e?.hint]
    .filter((v): v is string => typeof v === "string" && !!v.trim())
    .map((v) => v.trim());
  const code =
    typeof e?.code === "string" && e.code
      ? e.code
      : typeof e?.status === "number"
        ? String(e.status)
        : "";
  if (parts.length) return code ? `${parts.join(" — ")} (${code})` : parts.join(" — ");
  if (code) return `${fallback} (${code})`;
  if (typeof e?.name === "string" && e.name && e.name !== "Error") return `${fallback} (${e.name})`;
  if (error && typeof error === "object") {
    try {
      const json = JSON.stringify(error);
      if (json && json !== "{}") return `${fallback} ${json.slice(0, 240)}`;
    } catch {
      /* circular — fall through */
    }
  }
  return fallback;
}

export type TrackKind = "video" | "angleB" | "angleC" | "voice" | "music" | "effects" | "captions";
export type AngleId = "A" | "B" | "C";
export const ANGLE_TRACKS: Record<AngleId, TrackKind> = {
  A: "video",
  B: "angleB",
  C: "angleC",
};
export const VISUAL_TRACKS: TrackKind[] = ["video", "angleB", "angleC"];
export const isVisualTrack = (track: TrackKind) => VISUAL_TRACKS.includes(track);

/** A multicam switch: from `at` seconds the program shows `angle`. */
export type ProgramCut = {
  at: number;
  angle: AngleId;
  /** Optional transition into this angle at the cut. */
  transition?: ClipTransition | undefined;
};
export type ClipKind = "image" | "video" | "audio" | "caption";

export const TIMELINE_TRACKS: { kind: TrackKind; label: string; hint: string }[] = [
  { kind: "video", label: "Video / B-roll · Angle A", hint: "Main angle (visual only)" },
  { kind: "angleB", label: "Angle B", hint: "Second camera angle (visual only)" },
  { kind: "angleC", label: "Angle C", hint: "Third camera angle (visual only)" },
  { kind: "voice", label: "Voice", hint: "Narration clips" },
  { kind: "music", label: "Music", hint: "Background music, can duck under voice" },
  { kind: "effects", label: "Effects", hint: "Sound effects, layered over music" },
  { kind: "captions", label: "Captions", hint: "On-screen text, timed to the voice" },
];

export type TimelineClip = {
  id: string;
  track: TrackKind;
  kind: ClipKind;
  name: string;
  /** Playable URL (signed/object/data). Refreshed on draft open when `path` is set. */
  src?: string | undefined;
  /** Private storage path in the clips bucket, for durable drafts. */
  path?: string | undefined;
  /** Timeline position, seconds. */
  start: number;
  /** On-timeline length, seconds. */
  duration: number;
  /** Source in-point, seconds (trim from the head). */
  offset: number;
  /** Full source length; Infinity-ish for stills (use a large number). */
  sourceDuration: number;
  volume: number; // 0..1.5
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  muted?: boolean | undefined;
  /** Visual-track only: transition into this clip from the previous visual. */
  transitionIn?: ClipTransition | undefined;
  /** Caption text, or the spoken text of a voice clip (for auto-captions). */
  text?: string | undefined;
  /** Caption clips only: real word timings relative to clip start, when a
   * transcription/alignment supplied them. Absent = estimated timing. */
  words?: TimedWord[] | undefined;
};

export type TrackSettings = { muted: boolean; solo: boolean };
export type TimelineProject = {
  title: string;
  clips: TimelineClip[];
  tracks: Record<TrackKind, TrackSettings>;
  /** Music automatically dips under voice clips. */
  duckMusic: boolean;
  /** Styled-caption look (preview + burned export), stored in draft JSON. */
  captionLook: CaptionLookSettings;
  /** Multicam program switches, sorted by time; empty = always Angle A. */
  programCuts: ProgramCut[];
};

export const MIN_CLIP_SECONDS = 0.2;
export const STILL_SOURCE_SECONDS = 3600;

export function emptyProject(title = "Untitled timeline"): TimelineProject {
  return {
    title,
    clips: [],
    tracks: {
      video: { muted: false, solo: false },
      angleB: { muted: false, solo: false },
      angleC: { muted: false, solo: false },
      voice: { muted: false, solo: false },
      music: { muted: false, solo: false },
      effects: { muted: false, solo: false },
      captions: { muted: false, solo: false },
    },
    duckMusic: true,
    captionLook: { ...NEW_PROJECT_CAPTION_LOOK },
    programCuts: [],
  };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const clipEnd = (c: TimelineClip) => c.start + c.duration;

export function trackClips(project: TimelineProject, track: TrackKind): TimelineClip[] {
  return project.clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start);
}

export function projectDuration(project: TimelineProject): number {
  return project.clips.reduce((max, c) => Math.max(max, clipEnd(c)), 0);
}

/** End of the last clip on a track (where the next appended clip lands). */
export function trackEnd(project: TimelineProject, track: TrackKind): number {
  return trackClips(project, track).reduce((max, c) => Math.max(max, clipEnd(c)), 0);
}

function neighbours(project: TimelineProject, clip: TimelineClip) {
  const sibs = trackClips(project, clip.track).filter((c) => c.id !== clip.id);
  const prev = [...sibs].reverse().find((c) => clipEnd(c) <= clip.start + 0.001);
  const next = sibs.find((c) => c.start >= clipEnd(clip) - 0.001);
  return { prev, next };
}

const replace = (project: TimelineProject, clip: TimelineClip): TimelineProject => ({
  ...project,
  clips: project.clips.map((c) => (c.id === clip.id ? clip : c)),
});

/**
 * Add a clip at its explicit `start` — including 0, so "add at playhead"
 * really means the playhead. Callers that want append pass trackEnd()
 * themselves. Same-track overlap still slides right past the neighbour.
 */
export function addClip(project: TimelineProject, clip: TimelineClip): TimelineProject {
  const placed = { ...clip, start: round3(Math.max(0, clip.start)) };
  // Resolve overlap by sliding right past any clip it would cover.
  for (const sib of trackClips(project, clip.track)) {
    if (placed.start < clipEnd(sib) && clipEnd(placed) > sib.start)
      placed.start = round3(clipEnd(sib));
  }
  return { ...project, clips: [...project.clips, placed] };
}

export function removeClip(project: TimelineProject, id: string): TimelineProject {
  return { ...project, clips: project.clips.filter((c) => c.id !== id) };
}

export function duplicateClip(
  project: TimelineProject,
  id: string,
  newId: string,
): TimelineProject {
  const clip = project.clips.find((c) => c.id === id);
  if (!clip) return project;
  return addClip(project, { ...clip, id: newId, name: `${clip.name} copy`, start: clipEnd(clip) });
}

/** Move a clip; clamps so it never overlaps its track neighbours or goes negative. */
export function moveClip(project: TimelineProject, id: string, start: number): TimelineProject {
  const clip = project.clips.find((c) => c.id === id);
  if (!clip) return project;
  const { prev, next } = neighbours(project, clip);
  const lo = prev ? clipEnd(prev) : 0;
  const hi = next ? next.start - clip.duration : Number.POSITIVE_INFINITY;
  const clamped = Math.max(lo, Math.min(Math.max(lo, hi), start));
  return replace(project, { ...clip, start: round3(clamped) });
}

/**
 * Trim a clip. `edge: "start"` moves the in-point (and timeline start);
 * `edge: "end"` changes the length. Both clamp to source bounds,
 * neighbours, and MIN_CLIP_SECONDS.
 */
export function trimClip(
  project: TimelineProject,
  id: string,
  edge: "start" | "end",
  delta: number,
): TimelineProject {
  const clip = project.clips.find((c) => c.id === id);
  if (!clip) return project;
  const { prev, next } = neighbours(project, clip);
  if (edge === "start") {
    const lo = Math.max(prev ? clipEnd(prev) - clip.start : -clip.start, -clip.offset);
    const hi = clip.duration - MIN_CLIP_SECONDS;
    const d = Math.max(lo, Math.min(hi, delta));
    return replace(project, {
      ...clip,
      start: round3(clip.start + d),
      offset: round3(clip.offset + d),
      duration: round3(clip.duration - d),
    });
  }
  const maxDur = Math.min(
    clip.sourceDuration - clip.offset,
    next ? next.start - clip.start : Number.POSITIVE_INFINITY,
  );
  const duration = Math.max(MIN_CLIP_SECONDS, Math.min(maxDur, clip.duration + delta));
  return replace(project, { ...clip, duration: round3(duration) });
}

/** Split a clip at a timeline time; returns the project unchanged outside the clip. */
export function splitClip(
  project: TimelineProject,
  id: string,
  at: number,
  newId: string,
): TimelineProject {
  const clip = project.clips.find((c) => c.id === id);
  if (!clip) return project;
  const local = at - clip.start;
  if (local < MIN_CLIP_SECONDS || clip.duration - local < MIN_CLIP_SECONDS) return project;
  const left: TimelineClip = {
    ...clip,
    duration: round3(local),
    words: clip.words?.filter((w) => w.s < local),
  };
  const right: TimelineClip = {
    ...clip,
    transitionIn: undefined,
    id: newId,
    name: `${clip.name} (2)`,
    start: round3(at),
    offset: round3(clip.offset + local),
    duration: round3(clip.duration - local),
    fadeIn: 0,
    words: clip.words
      ?.filter((w) => w.s >= local)
      .map((w) => ({ ...w, s: round3(w.s - local), e: round3(w.e - local) })),
  };
  return {
    ...project,
    clips: project.clips.flatMap((c) => (c.id === id ? [left, right] : [c])),
  };
}

export function patchClip(
  project: TimelineProject,
  id: string,
  patch: Partial<TimelineClip>,
): TimelineProject {
  const clip = project.clips.find((c) => c.id === id);
  if (!clip) return project;
  const next = { ...clip, ...patch, id: clip.id, track: clip.track };
  next.volume = Math.max(0, Math.min(1.5, next.volume));
  next.fadeIn = Math.max(0, Math.min(next.duration, next.fadeIn));
  next.fadeOut = Math.max(0, Math.min(next.duration, next.fadeOut));
  next.transitionIn = isVisualTrack(next.track)
    ? clampTransition(next.transitionIn, next.duration)
    : undefined;
  return replace(project, next);
}

/** Clip active on a track at time t, or null (gap). */
export function clipAt(project: TimelineProject, track: TrackKind, t: number): TimelineClip | null {
  return trackClips(project, track).find((c) => t >= c.start && t < clipEnd(c)) ?? null;
}

/** Angle in effect at time t (last cut at or before t; default Angle A). */
export function angleAt(project: TimelineProject, t: number): AngleId {
  let angle: AngleId = "A";
  for (const cut of project.programCuts) {
    if (cut.at <= t + 0.001) angle = cut.angle;
    else break;
  }
  return angle;
}

/** Program (visible) clip at time t, resolved through the active angle. */
export function programVisualAt(
  project: TimelineProject,
  t: number,
): { angle: AngleId; clip: TimelineClip | null; cut: ProgramCut | null } {
  const angle = angleAt(project, t);
  const cut = [...project.programCuts].reverse().find((c) => c.at <= t + 0.001) ?? null;
  return { angle, clip: clipAt(project, ANGLE_TRACKS[angle], t), cut };
}

function normalizeCuts(cuts: ProgramCut[]): ProgramCut[] {
  const byAt = new Map<number, ProgramCut>();
  for (const cut of cuts)
    byAt.set(round3(Math.max(0, cut.at)), { ...cut, at: round3(Math.max(0, cut.at)) });
  const sorted = [...byAt.values()].sort((a, b) => a.at - b.at);
  const out: ProgramCut[] = [];
  let current: AngleId = "A";
  for (const cut of sorted) {
    if (cut.angle === current) continue; // redundant switch — drop
    out.push(cut);
    current = cut.angle;
  }
  return out;
}

/**
 * Cut the program to `angle` at time `at`. Deterministic semantics:
 * a cut at the same spot is replaced (never stacked), switching to the
 * angle already in effect is a no-op, and cuts made redundant by the
 * change are dropped. Angle source clips are untouched, so switching
 * back restores the original angle with correct source offsets.
 */
export function cutToAngle(
  project: TimelineProject,
  angle: AngleId,
  at: number,
  transition?: ClipTransition,
): TimelineProject {
  const when = round3(Math.max(0, at));
  const existing = project.programCuts.find((c) => Math.abs(c.at - when) < 0.001);
  if (!existing && angleAt(project, when - 0.002) === angle && angleAt(project, when) === angle)
    return project;
  const cuts = normalizeCuts([
    ...project.programCuts.filter((c) => Math.abs(c.at - when) >= 0.001),
    { at: when, angle, transition: clampTransition(transition, 2) },
  ]);
  return { ...project, programCuts: cuts };
}

export function removeProgramCut(project: TimelineProject, at: number): TimelineProject {
  return {
    ...project,
    programCuts: normalizeCuts(project.programCuts.filter((c) => Math.abs(c.at - at) >= 0.001)),
  };
}

/** Set/clear the transition on the cut at `at` (no-op when no such cut). */
export function setCutTransition(
  project: TimelineProject,
  at: number,
  transition: ClipTransition | undefined,
): TimelineProject {
  if (!project.programCuts.some((c) => Math.abs(c.at - at) < 0.001)) return project;
  return {
    ...project,
    programCuts: project.programCuts.map((c) =>
      Math.abs(c.at - at) < 0.001 ? { ...c, transition: clampTransition(transition, 2) } : c,
    ),
  };
}

/** Nudge a clip by a signed delta (frame sync); neighbour clamps apply. */
export function nudgeClip(project: TimelineProject, id: string, delta: number): TimelineProject {
  const clip = project.clips.find((c) => c.id === id);
  return clip ? moveClip(project, id, clip.start + delta) : project;
}

/** Align a clip's start to a timeline time (playhead / main clip start). */
export function alignClipStart(project: TimelineProject, id: string, at: number): TimelineProject {
  return moveClip(project, id, at);
}

/** Is a track audible given mute/solo? Solo wins: if any track solos, only soloed play. */
export function trackAudible(project: TimelineProject, track: TrackKind): boolean {
  const anySolo = TIMELINE_TRACKS.some(({ kind }) => project.tracks[kind].solo);
  if (anySolo) return project.tracks[track].solo && !project.tracks[track].muted;
  return !project.tracks[track].muted;
}

export type GainPoint = { t: number; gain: number };

/**
 * Music gain envelope: clip volume with fades, dipped to `duckLevel`
 * (fraction of volume) while any voice clip is sounding, with short
 * ramps so the dip is smooth. Pure so export + preview share it.
 */
export function musicGainEnvelope(
  clip: TimelineClip,
  voiceRanges: { start: number; end: number }[],
  duck: boolean,
  duckLevel = 0.25,
): GainPoint[] {
  const start = clip.start;
  const end = clipEnd(clip);
  const ramp = 0.35;
  const levelAt = (t: number) => {
    let g = clip.volume;
    if (clip.fadeIn > 0) g *= Math.min(1, Math.max(0, (t - start) / clip.fadeIn));
    if (clip.fadeOut > 0) g *= Math.min(1, Math.max(0, (end - t) / clip.fadeOut));
    // Inclusive end so the envelope point at voice-end still holds the dip;
    // the ramp back up runs from there to end+ramp.
    if (duck && voiceRanges.some((r) => t >= r.start && t <= r.end)) g *= duckLevel;
    return round3(g);
  };
  const times = new Set<number>([start, end]);
  if (clip.fadeIn > 0) times.add(Math.min(end, start + clip.fadeIn));
  if (clip.fadeOut > 0) times.add(Math.max(start, end - clip.fadeOut));
  if (duck) {
    for (const r of voiceRanges) {
      for (const t of [r.start - ramp, r.start, r.end, r.end + ramp]) {
        if (t > start && t < end) times.add(round3(t));
      }
    }
  }
  return [...times].sort((a, b) => a - b).map((t) => ({ t: round3(t), gain: levelAt(t) }));
}

/** Gain of an envelope at time t (linear between points) — preview + tests. */
export function gainAt(points: GainPoint[], t: number): number {
  if (!points.length) return 0;
  if (t <= points[0]!.t) return points[0]!.gain;
  for (let i = 1; i < points.length; i++) {
    if (t <= points[i]!.t) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const span = b.t - a.t;
      return span <= 0 ? b.gain : a.gain + ((b.gain - a.gain) * (t - a.t)) / span;
    }
  }
  return points[points.length - 1]!.gain;
}

export type ExtraAudio = {
  src: string;
  /** Timeline time the audio starts. */
  startAt: number;
  /** Source in-point. */
  offset: number;
  seconds: number;
  /** Absolute-time gain envelope. */
  envelope: GainPoint[];
};

export type TimelineExportPlan = {
  duration: number;
  scenes: RenderScene[];
  audio: ExtraAudio[];
  cues: Cue[];
};

/** Caption cues for the whole project (SRT/VTT + burned-caption source). */
export function timelineCues(project: TimelineProject, style: CaptionStyle): Cue[] {
  const cues: Cue[] = [];
  for (const clip of trackClips(project, "captions")) {
    if (clip.muted || !clip.text?.trim()) continue;
    const words = clip.words?.length
      ? clip.words.map((w) => ({ ...w, s: w.s + clip.start, e: w.e + clip.start }))
      : estimateWordTimes(clip.text, clip.duration, clip.start);
    cues.push(...buildCues(words, style === "none" ? "subtitle" : style));
  }
  return cues.sort((a, b) => a.s - b.s);
}

/**
 * Flatten to the existing exporter: split at every visual/caption boundary
 * so each scene has one picture and at most one caption clip; voice and
 * music ride as scheduled extra audio with envelopes. Gaps become black
 * scenes so timing is preserved.
 */
export function timelineExportPlan(
  project: TimelineProject,
  captionStyle: CaptionStyle,
): TimelineExportPlan {
  const duration = projectDuration(project);
  // Transition windows stay inside one scene: caption boundaries falling
  // inside a window don't split it (caption word timings still place the
  // text correctly within the merged scene).
  const windows = [
    ...project.clips
      .filter((c) => isVisualTrack(c.track) && c.transitionIn && !c.muted && c.src)
      .map((c) => {
        const t = clampTransition(c.transitionIn, c.duration);
        return t ? { start: c.start, end: c.start + t.duration } : null;
      }),
    ...project.programCuts.map((cut) => {
      const t = clampTransition(cut.transition, 2);
      return t ? { start: cut.at, end: cut.at + t.duration } : null;
    }),
  ].filter((w): w is { start: number; end: number } => !!w);
  const inWindow = (t: number) => windows.some((w) => t > w.start + 0.001 && t < w.end - 0.001);
  const bounds = new Set<number>([0, duration]);
  for (const clip of project.clips) {
    if (isVisualTrack(clip.track)) {
      bounds.add(round3(clip.start));
      bounds.add(round3(clipEnd(clip)));
    } else if (clip.track === "captions") {
      if (!inWindow(clip.start)) bounds.add(round3(clip.start));
      if (!inWindow(clipEnd(clip))) bounds.add(round3(clipEnd(clip)));
    }
  }
  for (const w of windows) bounds.add(round3(w.end));
  for (const cut of project.programCuts) bounds.add(round3(cut.at));
  const cuts = [...bounds].filter((t) => t >= 0 && t <= duration).sort((a, b) => a - b);
  const scenes: RenderScene[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const at = cuts[i]!;
    const seconds = round3(cuts[i + 1]! - at);
    if (seconds <= 0) continue;
    const visual = programVisualAt(project, at + seconds / 2).clip;
    const caption =
      clipAt(project, "captions", at + seconds / 2) ??
      trackClips(project, "captions").find((c) => c.start < at + seconds && clipEnd(c) > at) ??
      null;
    const scene: RenderScene = { seconds };
    if (visual && !visual.muted && visual.src) {
      if (visual.kind === "video") {
        scene.video = visual.src;
        scene.videoStart = round3(visual.offset + (at - visual.start));
      } else {
        scene.image = visual.src;
      }
      // Transition rides the first sub-scene of the incoming segment only:
      // a multicam cut transition wins at a cut, otherwise the incoming
      // clip's own transitionIn at its start. Clamped against the previous
      // program visual (a gap or project start transitions from black).
      const cut = project.programCuts.find((c) => Math.abs(c.at - at) < 0.001);
      const prevProgram = at > 0.001 ? programVisualAt(project, at - 0.002).clip : null;
      if (cut?.transition) {
        scene.transition = clampTransition(
          cut.transition,
          clipEnd(visual) - at,
          prevProgram && !prevProgram.muted && prevProgram.src ? prevProgram.duration : undefined,
        );
      } else if (visual.transitionIn && Math.abs(at - visual.start) < 0.001) {
        scene.transition = clampTransition(
          visual.transitionIn,
          visual.duration,
          prevProgram && prevProgram.id !== visual.id && !prevProgram.muted && prevProgram.src
            ? prevProgram.duration
            : undefined,
        );
      }
    }
    if (caption && !caption.muted && caption.text?.trim()) {
      scene.text = caption.text;
      // Word times relative to this scene, estimated over the caption clip.
      scene.words = (
        caption.words?.length
          ? caption.words.map((w) => ({
              ...w,
              s: w.s + caption.start - at,
              e: w.e + caption.start - at,
            }))
          : estimateWordTimes(caption.text, caption.duration, caption.start - at)
      ).map((w) => ({ ...w, s: Math.max(0, w.s), e: Math.max(0.01, w.e) }));
    }
    scenes.push(scene);
  }
  if (!scenes.length && duration > 0) scenes.push({ seconds: duration });

  const voiceRanges = trackClips(project, "voice")
    .filter((c) => !c.muted)
    .map((c) => ({ start: c.start, end: clipEnd(c) }));
  const audio: ExtraAudio[] = [];
  for (const track of ["voice", "music", "effects"] as const) {
    if (!trackAudible(project, track)) continue;
    for (const clip of trackClips(project, track)) {
      if (clip.muted || !clip.src) continue;
      const envelope =
        track === "music"
          ? musicGainEnvelope(clip, voiceRanges, project.duckMusic)
          : musicGainEnvelope(clip, [], false);
      audio.push({
        src: clip.src,
        startAt: clip.start,
        offset: clip.offset,
        seconds: clip.duration,
        envelope,
      });
    }
  }
  return { duration, scenes, audio, cues: timelineCues(project, captionStyle) };
}

/** Split script text into caption clips timed by reading speed (~15 chars/sec). */
export function captionClipsFromText(
  text: string,
  startAt: number,
  makeId: () => string,
): TimelineClip[] {
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const clips: TimelineClip[] = [];
  let at = startAt;
  for (const sentence of sentences) {
    // Long sentences split into caption-sized chunks.
    const chunks: string[] = [];
    let rest = sentence;
    while (rest.length > 90) {
      const cut = rest.lastIndexOf(" ", 90);
      chunks.push(rest.slice(0, cut > 30 ? cut : 90).trim());
      rest = rest.slice(cut > 30 ? cut : 90).trim();
    }
    if (rest) chunks.push(rest);
    for (const chunk of chunks) {
      const duration = Math.max(1.2, round3(chunk.length / 15));
      clips.push({
        id: makeId(),
        track: "captions",
        kind: "caption",
        name: chunk.slice(0, 40),
        start: round3(at),
        duration,
        offset: 0,
        sourceDuration: STILL_SOURCE_SECONDS,
        volume: 1,
        fadeIn: 0,
        fadeOut: 0,
        text: chunk,
      });
      at += duration;
    }
  }
  return clips;
}

/**
 * Merge a caption clip with the next caption clip: text joins, the merged
 * clip spans to the next clip's end. Real word timings survive only when
 * both clips carry them (offset by the gap); otherwise timing is estimated.
 */
export function mergeCaptionWithNext(project: TimelineProject, id: string): TimelineProject {
  const clip = project.clips.find((c) => c.id === id);
  if (!clip || clip.track !== "captions") return project;
  const next = trackClips(project, "captions").find(
    (c) => c.start >= clipEnd(clip) - 0.001 && c.id !== id,
  );
  if (!next) return project;
  const text = [clip.text?.trim(), next.text?.trim()].filter(Boolean).join(" ");
  const words =
    clip.words?.length && next.words?.length
      ? [
          ...clip.words,
          ...next.words.map((w) => ({
            ...w,
            s: round3(w.s + next.start - clip.start),
            e: round3(w.e + next.start - clip.start),
          })),
        ]
      : undefined;
  const merged: TimelineClip = {
    ...clip,
    name: text.slice(0, 40) || clip.name,
    duration: round3(clipEnd(next) - clip.start),
    text,
    words,
  };
  return {
    ...project,
    clips: project.clips.flatMap((c) => (c.id === id ? [merged] : c.id === next.id ? [] : [c])),
  };
}

/** Validate/normalise a stored project (draft JSON). Returns null when unusable. */
export function parseTimelineProject(raw: unknown): TimelineProject | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Partial<TimelineProject>;
  if (!Array.isArray(p.clips)) return null;
  const base = emptyProject(typeof p.title === "string" ? p.title.slice(0, 80) : undefined);
  const clips: TimelineClip[] = [];
  for (const rawClip of p.clips.slice(0, 200)) {
    if (!rawClip || typeof rawClip !== "object") continue;
    const c = rawClip as Partial<TimelineClip>;
    if (
      typeof c.id !== "string" ||
      !TIMELINE_TRACKS.some((t) => t.kind === c.track) ||
      typeof c.start !== "number" ||
      typeof c.duration !== "number" ||
      !(c.duration > 0)
    )
      continue;
    clips.push({
      id: c.id,
      track: c.track as TrackKind,
      kind: (["image", "video", "audio", "caption"].includes(c.kind ?? "")
        ? c.kind
        : "audio") as ClipKind,
      name: typeof c.name === "string" ? c.name.slice(0, 120) : "Clip",
      src: typeof c.src === "string" ? c.src : undefined,
      path: typeof c.path === "string" ? c.path : undefined,
      start: Math.max(0, c.start),
      duration: c.duration,
      offset: Math.max(0, c.offset ?? 0),
      sourceDuration: Math.max(c.duration, c.sourceDuration ?? c.duration),
      volume: Math.max(0, Math.min(1.5, c.volume ?? 1)),
      fadeIn: Math.max(0, c.fadeIn ?? 0),
      fadeOut: Math.max(0, c.fadeOut ?? 0),
      muted: c.muted === true,
      transitionIn: isVisualTrack(c.track as TrackKind)
        ? clampTransition(parseTransition(c.transitionIn), c.duration)
        : undefined,
      text: typeof c.text === "string" ? c.text.slice(0, 5000) : undefined,
      words: c.track === "captions" ? parseClipWords(c.words, c.duration) : undefined,
    });
  }
  const tracks = { ...base.tracks };
  if (p.tracks && typeof p.tracks === "object") {
    for (const { kind } of TIMELINE_TRACKS) {
      const t = (p.tracks as Record<string, unknown>)[kind] as Partial<TrackSettings> | undefined;
      if (t) tracks[kind] = { muted: t.muted === true, solo: t.solo === true };
    }
  }
  const rawCuts = Array.isArray(p.programCuts) ? p.programCuts : [];
  const programCuts = normalizeCuts(
    rawCuts.flatMap((raw): ProgramCut[] => {
      if (!raw || typeof raw !== "object") return [];
      const c = raw as Partial<ProgramCut>;
      if (typeof c.at !== "number" || !Number.isFinite(c.at) || c.at < 0) return [];
      if (c.angle !== "A" && c.angle !== "B" && c.angle !== "C") return [];
      return [
        {
          at: c.at,
          angle: c.angle,
          transition: clampTransition(parseTransition(c.transition), 2),
        },
      ];
    }),
  );
  return {
    title: base.title,
    clips,
    tracks,
    duckMusic: p.duckMusic !== false,
    captionLook: parseCaptionLook(p.captionLook),
    programCuts,
  };
}
