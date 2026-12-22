import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Camera,
  Captions,
  Clapperboard,
  Copy,
  Download,
  Film,
  Library,
  Loader2,
  Music,
  Pause,
  Play,
  Plus,
  Save,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import { useExportOptions } from "@/components/ExportOptions";
import { download } from "@/lib/media-client";
import { saveVideo } from "@/lib/library";
import { RecordStudio } from "@/components/RecordStudio";
import { SoundsPanel } from "@/components/SoundsPanel";
import { soundFileName, type BuiltInSound } from "@/lib/sounds";
import {
  TRANSITION_TYPES,
  clampTransition,
  transitionFrame,
  transitionLabel,
  transitionProgress,
  type TransitionType,
} from "@/lib/transitions";
import type { RecordMode } from "@/lib/recording";
import { toSrt, toVtt } from "@/lib/captions";
import {
  CAPTION_LOOKS,
  captionFrameAt,
  captionLayout,
  captionExportOptions,
  captionLookPreset,
  chunkStyleForLook,
  type CaptionLookId,
  type CaptionPosition,
} from "@/lib/caption-style";
import { exportVideo } from "@/lib/video-export";
import { loudnessSummary } from "@/lib/loudness";
import { readVeraSetup, veraSetupKey } from "@/lib/vera-actions";
import { batchTimelineKey, readBatchTimelineHandoff } from "@/lib/batch";
import { dubbingTimelineKey, readDubbingTimelineHandoff } from "@/lib/dubbing";
import { lrcTimelineKey, readLrcTimelineHandoff } from "@/lib/lrc-maker";
import {
  capturePersonalTemplate,
  readTemplateSetup,
  templateSetupKey,
  validateTemplateName,
  TEMPLATE_NAME_MAX,
} from "@/lib/templates";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { savePersonalTemplate } from "@/lib/template-store";
import { renderSoundWav, soundById } from "@/lib/sounds";
import { supabase } from "@/integrations/supabase/client";
import {
  ANGLE_TRACKS,
  TIMELINE_TRACKS,
  addClip,
  alignClipStart,
  angleAt,
  cutToAngle,
  captionClipsFromText,
  clipAt,
  clipEnd,
  duplicateClip,
  emptyProject,
  errorMessage,
  gainAt,
  isShortcutBlockedTarget,
  isVisualTrack,
  mergeCaptionWithNext,
  moveClip,
  nudgeClip,
  musicGainEnvelope,
  patchClip,
  programVisualAt,
  projectDuration,
  removeProgramCut,
  removeClip,
  splitClip,
  timelineExportPlan,
  trackAudible,
  trackClips,
  trackEnd,
  trimClip,
  STILL_SOURCE_SECONDS,
  type AngleId,
  type TimelineClip,
  type TimelineProject,
  type TrackKind,
} from "@/lib/timeline";
import {
  exportTimelineAudio,
  listLibraryForTimeline,
  listTimelineDrafts,
  openTimelineDraft,
  probeDuration,
  saveTimelineDraft,
  uploadTimelineFile,
  type LibraryItem,
  type TimelineDraftRow,
} from "@/lib/timeline-media";

const fmt = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}.${Math.floor((s % 1) * 10)}`;
const TRACK_ICONS = {
  video: Film,
  angleB: Camera,
  angleC: Clapperboard,
  voice: Volume2,
  music: Music,
  effects: Sparkles,
  captions: Captions,
} as const;
const TRACK_COLORS: Record<TrackKind, string> = {
  video: "bg-violet-500/80",
  angleB: "bg-sky-500/80",
  angleC: "bg-teal-500/80",
  voice: "bg-cyan-500/80",
  music: "bg-emerald-500/80",
  effects: "bg-rose-500/80",
  captions: "bg-amber-500/80",
};

export function TimelineStudio({ initialDraftId }: { initialDraftId?: string | undefined } = {}) {
  const { user, ready } = useAuth();
  const [project, setProjectState] = useState<TimelineProject>(() => emptyProject());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(28); // px per second
  const [library, setLibrary] = useState<LibraryItem[] | null>(null);
  const [showLibrary, setShowLibrary] = useState(false);
  const [showRecord, setShowRecord] = useState(false);
  const [showSounds, setShowSounds] = useState(false);
  const [showAngles, setShowAngles] = useState(false);
  const [cutTransition, setCutTransition] = useState<"none" | TransitionType>("none");
  const [recordTarget, setRecordTarget] = useState<TrackKind>("video");
  const [drafts, setDrafts] = useState<{ id: string; title: string }[]>([]);
  const [current, setCurrent] = useState<TimelineDraftRow | null>(null);
  const [saveStatus, setSaveStatus] = useState("");
  const [busy, setBusy] = useState("");
  const [templateDialog, setTemplateDialog] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateIncludeText, setTemplateIncludeText] = useState(false);
  const [templateError, setTemplateError] = useState("");
  const [templateSaving, setTemplateSaving] = useState(false);
  const undoStack = useRef<TimelineProject[]>([]);
  const audioEls = useRef(new Map<string, HTMLAudioElement>());
  const videoEl = useRef<HTMLVideoElement | null>(null);
  const prevVideoEl = useRef<HTMLVideoElement | null>(null);
  const rafRef = useRef(0);
  const playState = useRef({ startedAt: 0, from: 0 });
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Caption style panel is the single source of truth — no legacy dropdown.
  const exportOpts = useExportOptions({ hideCaptions: true });

  const duration = Math.max(projectDuration(project), 10);
  const selected = project.clips.find((c) => c.id === selectedId) ?? null;
  const program = programVisualAt(project, playhead);
  const activeVisual = program.clip;
  const activeCaption = clipAt(project, "captions", playhead);
  // Program segment starts at the later of the multicam cut and the clip
  // start; the outgoing visual is whatever the program showed just before.
  const segmentStart = Math.max(program.cut?.at ?? 0, activeVisual?.start ?? 0);
  const previousVisual =
    segmentStart > 0.001 ? programVisualAt(project, segmentStart - 0.002).clip : null;
  const segmentTransition =
    program.cut && Math.abs(program.cut.at - segmentStart) < 0.001 && program.cut.transition
      ? program.cut.transition
      : activeVisual && Math.abs(activeVisual.start - segmentStart) < 0.001
        ? activeVisual.transitionIn
        : undefined;
  const activeTransition =
    activeVisual && segmentTransition
      ? clampTransition(
          segmentTransition,
          clipEnd(activeVisual) - segmentStart,
          previousVisual && !previousVisual.muted && previousVisual.src
            ? previousVisual.duration
            : undefined,
        )
      : undefined;
  const transitionLocal = playhead - segmentStart;
  const anglesInUse =
    showAngles ||
    project.programCuts.length > 0 ||
    project.clips.some((c) => c.track === "angleB" || c.track === "angleC");
  const visibleTracks = TIMELINE_TRACKS.filter(
    ({ kind }) => (kind !== "angleB" && kind !== "angleC") || anglesInUse,
  );
  const frameNow =
    activeTransition && transitionLocal < activeTransition.duration
      ? transitionFrame(
          activeTransition.type,
          transitionProgress(transitionLocal, activeTransition.duration),
        )
      : null;

  const setProject = useCallback((next: TimelineProject, undoable = true) => {
    setProjectState((prev) => {
      if (undoable) {
        undoStack.current.push(prev);
        if (undoStack.current.length > 50) undoStack.current.shift();
      }
      return next;
    });
  }, []);

  const undo = useCallback(() => {
    const prev = undoStack.current.pop();
    if (prev) setProjectState(prev);
  }, []);

  /* ---------- drafts: list, autosave, open ---------- */
  useEffect(() => {
    if (!user) return;
    listTimelineDrafts(user.id)
      .then(setDrafts)
      .catch(() => undefined);
  }, [user]);

  const save = useCallback(
    async (copy = false) => {
      if (!user) {
        toast.error("Sign in to save timeline projects.");
        return;
      }
      setBusy("save");
      try {
        const row = await saveTimelineDraft(project, copy ? null : current, user.id);
        setCurrent(row);
        setSaveStatus(`Saved ${new Date(row.updated_at).toLocaleTimeString()}`);
        // Refreshing the drafts list must never flip a successful save to
        // "Not saved".
        listTimelineDrafts(user.id)
          .then(setDrafts)
          .catch(() => undefined);
      } catch (e) {
        console.error("Timeline save failed", e);
        setSaveStatus("Not saved — retry");
        toast.error(errorMessage(e, "Couldn't save."));
      } finally {
        setBusy("");
      }
    },
    [user, project, current],
  );

  useEffect(() => {
    if (!current || !user) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void save(), 1800);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  async function openDraft(id: string) {
    if (!user || !id) return;
    setBusy("open");
    try {
      const { row, project: opened } = await openTimelineDraft(user.id, id);
      undoStack.current = [];
      setProjectState(opened);
      setCurrent(row);
      setSelectedId(null);
      setPlayhead(0);
      setSaveStatus("Project opened");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't open that project.");
    } finally {
      setBusy("");
    }
  }

  /* ---------- Projects hub deep link: ?draft=<id> resumes that project ---------- */
  const initialDraftDone = useRef(false);
  useEffect(() => {
    if (!user || !initialDraftId || initialDraftDone.current) return;
    initialDraftDone.current = true;
    void openDraft(initialDraftId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, initialDraftId]);

  /* ---------- Vera handoff: script becomes caption clips ---------- */
  const handoffDone = useRef(false);
  useEffect(() => {
    if (!user || handoffDone.current) return;
    handoffDone.current = true;
    const seed = readVeraSetup(sessionStorage.getItem(veraSetupKey(user.id)), "timeline");
    if (!seed) return;
    sessionStorage.removeItem(veraSetupKey(user.id));
    const captions = captionClipsFromText(seed.script, 0, () => crypto.randomUUID());
    if (captions.length) {
      setProjectState((prev) => ({
        ...prev,
        title: prev.clips.length ? prev.title : "Vera timeline",
        clips: [...prev.clips, ...captions],
      }));
      toast.success("Vera's script is on the Captions track — add your voice clip from Library.");
    }
  }, [user]);

  /* ---------- Batch handoff: finished chapters land on the Voice track ---------- */
  const batchHandoffDone = useRef(false);
  useEffect(() => {
    if (!user || batchHandoffDone.current) return;
    batchHandoffDone.current = true;
    const clips = readBatchTimelineHandoff(
      sessionStorage.getItem(batchTimelineKey(user.id)),
      user.id,
    );
    if (!clips) return;
    sessionStorage.removeItem(batchTimelineKey(user.id));
    void (async () => {
      const { data } = await supabase.storage.from("clips").createSignedUrls(
        clips.map((c) => c.path),
        21600,
      );
      const urls = new Map((data ?? []).map((x) => [x.path, x.signedUrl]));
      setProjectState((prev) => {
        let next = prev.clips.length ? prev : { ...prev, title: "Audiobook chapters" };
        for (const clip of clips) {
          next = addClip(next, {
            id: crypto.randomUUID(),
            track: "voice",
            kind: "audio",
            name: clip.title,
            src: urls.get(clip.path) ?? undefined,
            path: clip.path,
            start: trackEnd(next, "voice"),
            duration: Math.max(0.5, clip.seconds),
            offset: 0,
            sourceDuration: Math.max(0.5, clip.seconds),
            volume: 1,
            fadeIn: 0,
            fadeOut: 0,
            text: clip.text,
          });
        }
        return next;
      });
      toast.success(
        `${clips.length} batch chapter${clips.length === 1 ? "" : "s"} on the Voice track, in order.`,
      );
    })();
  }, [user]);

  /* ---------- Dubbing handoff: dubbed voice + translated captions ---------- */
  const dubbingHandoffDone = useRef(false);
  useEffect(() => {
    if (!user || dubbingHandoffDone.current) return;
    dubbingHandoffDone.current = true;
    const dub = readDubbingTimelineHandoff(
      sessionStorage.getItem(dubbingTimelineKey(user.id)),
      user.id,
    );
    if (!dub) return;
    sessionStorage.removeItem(dubbingTimelineKey(user.id));
    void (async () => {
      const { data } = await supabase.storage.from("clips").createSignedUrls([dub.path], 21600);
      const url = data?.[0]?.signedUrl;
      setProjectState((prev) => {
        let next = prev.clips.length ? prev : { ...prev, title: dub.title };
        const start = trackEnd(next, "voice");
        next = addClip(next, {
          id: crypto.randomUUID(),
          track: "voice",
          kind: "audio",
          name: dub.title,
          src: url ?? undefined,
          path: dub.path,
          start,
          duration: Math.max(0.5, dub.seconds),
          offset: 0,
          sourceDuration: Math.max(0.5, dub.seconds),
          volume: 1,
          fadeIn: 0,
          fadeOut: 0,
          text: dub.text,
        });
        for (const cap of dub.captions) {
          next = addClip(next, {
            id: crypto.randomUUID(),
            track: "captions",
            kind: "caption",
            name: cap.text.slice(0, 40),
            start: start + cap.start,
            duration: Math.max(0.3, cap.end - cap.start),
            offset: 0,
            sourceDuration: STILL_SOURCE_SECONDS,
            volume: 1,
            fadeIn: 0,
            fadeOut: 0,
            text: cap.text,
          });
        }
        return next;
      });
      toast.success("Dub on the Voice track with translated captions, ready to style.");
    })();
  }, [user]);

  /* ---------- LRC handoff: karaoke captions only ---------- */
  const lrcHandoffDone = useRef(false);
  useEffect(() => {
    if (!user || lrcHandoffDone.current) return;
    lrcHandoffDone.current = true;
    const lrc = readLrcTimelineHandoff(sessionStorage.getItem(lrcTimelineKey(user.id)));
    if (!lrc) return;
    sessionStorage.removeItem(lrcTimelineKey(user.id));
    setProjectState((prev) => {
      let next = prev.clips.length ? prev : { ...prev, title: lrc.title };
      const start = trackEnd(next, "captions");
      for (const cap of lrc.captions) {
        next = addClip(next, {
          id: crypto.randomUUID(),
          track: "captions",
          kind: "caption",
          name: cap.text.slice(0, 40),
          start: start + cap.start,
          duration: Math.max(0.3, cap.end - cap.start),
          offset: 0,
          sourceDuration: STILL_SOURCE_SECONDS,
          volume: 1,
          fadeIn: 0,
          fadeOut: 0,
          text: cap.text,
        });
      }
      return next;
    });
    toast.success(`${lrc.captions.length} lyric captions on the Captions track, ready to style.`);
  }, [user]);

  /* ---------- Template handoff: one-click studio setup ---------- */
  const templateHandoffDone = useRef(false);
  useEffect(() => {
    if (!user || templateHandoffDone.current) return;
    templateHandoffDone.current = true;
    const setup = readTemplateSetup(sessionStorage.getItem(templateSetupKey(user.id)), "timeline");
    if (!setup?.project) return;
    sessionStorage.removeItem(templateSetupKey(user.id));
    let next = setup.project;
    for (const placement of setup.sounds) {
      const sound = soundById(placement.soundId);
      if (!sound) continue;
      const url = URL.createObjectURL(
        renderSoundWav(sound.id, sound.loopable ? placement.duration : undefined),
      );
      next = addClip(next, {
        id: crypto.randomUUID(),
        track: placement.track,
        kind: "audio",
        name: sound.name,
        src: url,
        start: placement.start,
        duration: placement.duration,
        offset: 0,
        sourceDuration: placement.duration,
        volume: placement.volume,
        fadeIn: placement.track === "music" ? 1 : 0,
        fadeOut: placement.track === "music" ? 2 : 0,
      });
    }
    undoStack.current = [];
    setProjectState(next);
    setCurrent(null);
    setSelectedId(null);
    setPlayhead(0);
    setShowAngles(setup.showAngles);
    exportOpts.restore({
      format: setup.aspect,
      captions: exportOpts.settings.captions,
      useBrand: true,
      aiLabel: true,
    });
    setSaveStatus(`Template ready — ${setup.name}. Replace the marked placeholders.`);
    toast.success(
      `${setup.name} template is set up (${setup.aspect}). Replace the [Replace] placeholders — nothing has spent.`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  function openSaveAsTemplate() {
    if (!user) {
      toast.error("Sign in to save your own templates.");
      return;
    }
    setTemplateName(project.title?.trim() || "My template");
    setTemplateIncludeText(false);
    setTemplateError("");
    setTemplateDialog(true);
  }

  async function saveAsTemplate() {
    if (!user || templateSaving) return;
    const checked = validateTemplateName(templateName);
    if ("error" in checked) {
      setTemplateError(checked.error);
      return;
    }
    setTemplateSaving(true);
    setTemplateError("");
    try {
      const template = capturePersonalTemplate(
        project,
        checked.name,
        exportOpts.settings.format,
        anglesInUse,
        templateIncludeText,
      );
      await savePersonalTemplate(template, user.id);
      setTemplateDialog(false);
      toast.success(
        `Template “${template.name}” saved${templateIncludeText ? " with your text" : " (structure only)"} — find it under Templates.`,
      );
    } catch (e) {
      const reason = errorMessage(e, "Couldn't save that template.");
      setTemplateError(reason);
      toast.error(reason);
    } finally {
      setTemplateSaving(false);
    }
  }

  /* ---------- playback ---------- */
  const stopAudio = useCallback(() => {
    for (const el of audioEls.current.values()) el.pause();
    videoEl.current?.pause();
    prevVideoEl.current?.pause();
  }, []);

  useEffect(() => {
    if (!playing) {
      cancelAnimationFrame(rafRef.current);
      stopAudio();
      return;
    }
    playState.current = { startedAt: performance.now(), from: playhead };
    const voiceRanges = trackClips(project, "voice")
      .filter((c) => !c.muted)
      .map((c) => ({ start: c.start, end: clipEnd(c) }));
    const tick = () => {
      const t = playState.current.from + (performance.now() - playState.current.startedAt) / 1000;
      if (t >= projectDuration(project)) {
        setPlayhead(projectDuration(project));
        setPlaying(false);
        return;
      }
      setPlayhead(t);
      for (const track of ["voice", "music", "effects"] as const) {
        for (const clip of trackClips(project, track)) {
          let el = audioEls.current.get(clip.id);
          const active =
            trackAudible(project, track) &&
            !clip.muted &&
            clip.src &&
            t >= clip.start &&
            t < clipEnd(clip);
          if (active) {
            if (!el) {
              el = new Audio(clip.src);
              audioEls.current.set(clip.id, el);
            }
            const want = clip.offset + (t - clip.start);
            if (Math.abs(el.currentTime - want) > 0.35) el.currentTime = want;
            el.volume = Math.min(
              1,
              gainAt(
                musicGainEnvelope(
                  clip,
                  track === "music" ? voiceRanges : [],
                  track === "music" && project.duckMusic,
                ),
                t,
              ),
            );
            if (el.paused) void el.play().catch(() => undefined);
          } else if (el && !el.paused) el.pause();
        }
      }
      const visual = programVisualAt(project, t).clip;
      const v = videoEl.current;
      if (v && visual?.kind === "video" && visual.src) {
        const want = visual.offset + (t - visual.start);
        if (Math.abs(v.currentTime - want) > 0.4) v.currentTime = want;
        if (v.paused) void v.play().catch(() => undefined);
      }
      // Outgoing video keeps playing through the incoming segment's transition.
      const seg = programVisualAt(project, t);
      const segStart = Math.max(seg.cut?.at ?? 0, visual?.start ?? 0);
      const prev = segStart > 0.001 ? programVisualAt(project, segStart - 0.002).clip : null;
      const segTransition =
        seg.cut && Math.abs(seg.cut.at - segStart) < 0.001 && seg.cut.transition
          ? seg.cut.transition
          : visual && Math.abs(visual.start - segStart) < 0.001
            ? visual.transitionIn
            : undefined;
      const pv = prevVideoEl.current;
      const inWindow = !!segTransition && !!prev && t - segStart < segTransition.duration;
      if (pv && inWindow && prev.kind === "video" && prev.src) {
        const want = prev.offset + (t - prev.start);
        if (Math.abs(pv.currentTime - want) > 0.4) pv.currentTime = want;
        if (pv.paused) void pv.play().catch(() => undefined);
      } else if (pv && !pv.paused) pv.pause();
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  useEffect(() => () => stopAudio(), [stopAudio]);

  /* ---------- adding media ---------- */
  async function addFromLibrary(item: LibraryItem, target?: TrackKind) {
    if (item.kind === "script") {
      const captions = captionClipsFromText(item.text ?? "", trackEnd(project, "captions"), () =>
        crypto.randomUUID(),
      );
      if (!captions.length) {
        toast.error("That script is empty.");
        return;
      }
      setProject({ ...project, clips: [...project.clips, ...captions] });
      toast.success("Script added as captions.");
      return;
    }
    if (!item.url) {
      toast.error("That file isn't available right now.");
      return;
    }
    const track: TrackKind = item.kind === "voice" ? "voice" : (target ?? "video");
    const seconds =
      item.kind === "image"
        ? 4
        : await probeDuration(item.url, item.kind === "video" ? "video" : "audio");
    setProject(
      addClip(project, {
        id: crypto.randomUUID(),
        track,
        kind: item.kind === "voice" ? "audio" : item.kind,
        name: item.name,
        src: item.url,
        path: item.path,
        start: trackEnd(project, track),
        duration: Math.max(0.5, seconds),
        offset: 0,
        sourceDuration: item.kind === "image" ? STILL_SOURCE_SECONDS : Math.max(seconds, 0.5),
        volume: track === "voice" ? 1 : 0.8,
        fadeIn: 0,
        fadeOut: 0,
        text: item.text,
      }),
    );
  }

  async function addUpload(track: TrackKind, file: File) {
    const isVideo = file.type.startsWith("video/");
    const isImage = file.type.startsWith("image/");
    const isAudio = file.type.startsWith("audio/");
    if (isVisualTrack(track) && !isVideo && !isImage) {
      toast.error("Angle tracks take image or video files.");
      return;
    }
    if (!isVisualTrack(track) && !isAudio) {
      toast.error("That track takes audio files.");
      return;
    }
    setBusy("upload");
    try {
      let src = URL.createObjectURL(file);
      let path: string | undefined;
      if (user) {
        const up = await uploadTimelineFile(user.id, file);
        src = up.url;
        path = up.path;
      }
      const seconds = isImage ? 4 : await probeDuration(src, isVideo ? "video" : "audio");
      setProject(
        addClip(project, {
          id: crypto.randomUUID(),
          track,
          kind: isImage ? "image" : isVideo ? "video" : "audio",
          name: file.name.slice(0, 60),
          src,
          path,
          start: trackEnd(project, track),
          duration: Math.max(0.5, seconds),
          offset: 0,
          sourceDuration: isImage ? STILL_SOURCE_SECONDS : Math.max(seconds, 0.5),
          volume: track === "music" ? 0.5 : track === "effects" ? 0.8 : 1,
          fadeIn: track === "music" ? 1 : 0,
          fadeOut: track === "music" ? 1 : 0,
        }),
      );
      if (!user) toast("Uploaded for this session — sign in to save projects.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy("");
    }
  }

  async function addRecording(file: File, mode: RecordMode) {
    setBusy("upload");
    try {
      let src = URL.createObjectURL(file);
      let path: string | undefined;
      if (user) {
        const up = await uploadTimelineFile(user.id, file);
        src = up.url;
        path = up.path;
      }
      const isVideo = mode !== "mic";
      const seconds = Math.max(0.5, await probeDuration(src, isVideo ? "video" : "audio"));
      const base = {
        name: file.name.slice(0, 60),
        src,
        path,
        duration: seconds,
        offset: 0,
        sourceDuration: seconds,
        fadeIn: 0,
        fadeOut: 0,
      };
      let next = project;
      if (isVideo) {
        const start = trackEnd(next, recordTarget);
        next = addClip(next, {
          ...base,
          id: crypto.randomUUID(),
          track: recordTarget,
          kind: "video",
          start,
          volume: 0.8,
        });
        // Video-track clips are muted by design, so the recording's sound
        // rides the Voice track at the same position.
        next = addClip(next, {
          ...base,
          id: crypto.randomUUID(),
          track: "voice",
          kind: "audio",
          name: `${base.name} (sound)`,
          start,
          volume: 1,
        });
      } else {
        next = addClip(next, {
          ...base,
          id: crypto.randomUUID(),
          track: "voice",
          kind: "audio",
          start: trackEnd(next, "voice"),
          volume: 1,
        });
      }
      setProject(next);
      setShowRecord(false);
      toast.success(
        isVideo
          ? `Recording added to ${recordTarget === "video" ? "Video" : recordTarget === "angleB" ? "Angle B" : "Angle C"} + Voice tracks.`
          : "Recording added to Voice track.",
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't add recording");
    } finally {
      setBusy("");
    }
  }

  async function addSound(sound: BuiltInSound, blob: Blob, seconds: number) {
    setBusy("upload");
    try {
      const file = new File([blob], soundFileName(sound, seconds), { type: "audio/wav" });
      let src = URL.createObjectURL(file);
      let path: string | undefined;
      if (user) {
        const up = await uploadTimelineFile(user.id, file);
        src = up.url;
        path = up.path;
      }
      const clip: TimelineClip = {
        id: crypto.randomUUID(),
        track: sound.kind === "music" ? "music" : "effects",
        kind: "audio",
        name: sound.name,
        src,
        path,
        start: playhead,
        duration: Math.max(0.2, seconds),
        offset: 0,
        sourceDuration: Math.max(0.2, seconds),
        volume: sound.kind === "music" ? 0.35 : 0.8,
        fadeIn: sound.kind === "music" ? Math.min(1, seconds / 4) : 0,
        fadeOut: sound.kind === "music" ? Math.min(1.5, seconds / 4) : 0,
        text: `${sound.name} (built-in sound, free)`,
      };
      const next = addClip(project, clip);
      const placed = next.clips.find((c) => c.id === clip.id) ?? clip;
      setProject(next);
      setSelectedId(clip.id);
      const trackLabel = placed.track === "music" ? "Music" : "Effects";
      toast.success(
        Math.abs(placed.start - playhead) > 0.001
          ? `${sound.name} added on the ${trackLabel} track at ${fmt(placed.start)} — moved to avoid overlapping a clip there.`
          : sound.kind === "music"
            ? `${sound.name} added on the Music track at ${fmt(placed.start)} — it ducks under voice.`
            : `${sound.name} added on the Effects track at ${fmt(placed.start)}.`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't add that sound.");
    } finally {
      setBusy("");
    }
  }

  function addCaption() {
    const clip: TimelineClip = {
      id: crypto.randomUUID(),
      track: "captions",
      kind: "caption",
      name: "New caption",
      start: Math.max(
        playhead,
        trackEnd(project, "captions") > playhead ? trackEnd(project, "captions") : playhead,
      ),
      duration: 3,
      offset: 0,
      sourceDuration: STILL_SOURCE_SECONDS,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      text: "New caption",
    };
    setProject(addClip(project, clip));
    setSelectedId(clip.id);
  }

  function autoCaptions() {
    const voice = trackClips(project, "voice").filter((c) => c.text?.trim());
    if (!voice.length) {
      toast.error("Add a voice clip from My Library first — its script becomes captions.");
      return;
    }
    let next = { ...project, clips: project.clips.filter((c) => c.track !== "captions") };
    for (const v of voice) {
      for (const cap of captionClipsFromText(v.text!, v.start, () => crypto.randomUUID()))
        next = addClip(next, cap);
    }
    setProject(next);
    toast.success("Captions rebuilt from your voice clips.");
  }

  /* ---------- drag move / trim ---------- */
  const dragRef = useRef<{
    id: string;
    mode: "move" | "start" | "end";
    x0: number;
    base: TimelineProject;
  } | null>(null);
  function onClipPointerDown(
    e: React.PointerEvent,
    clip: TimelineClip,
    mode: "move" | "start" | "end",
  ) {
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(clip.id);
    dragRef.current = { id: clip.id, mode, x0: e.clientX, base: project };
    undoStack.current.push(project);
    const move = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const delta = (ev.clientX - drag.x0) / zoom;
      const baseClip = drag.base.clips.find((c) => c.id === drag.id);
      if (!baseClip) return;
      setProjectState(
        drag.mode === "move"
          ? moveClip(drag.base, drag.id, baseClip.start + delta)
          : trimClip(drag.base, drag.id, drag.mode, delta),
      );
    };
    const up = () => {
      dragRef.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isShortcutBlockedTarget(e.target as HTMLElement)) return;
      if (e.key === "1" || e.key === "2" || e.key === "3") {
        const angle = (["A", "B", "C"] as AngleId[])[Number(e.key) - 1]!;
        const next = cutToAngle(
          project,
          angle,
          playhead,
          cutTransition === "none" ? undefined : { type: cutTransition, duration: 0.6 },
        );
        if (next !== project) {
          setProject(next);
          toast.success(`Cut to Angle ${angle} at ${fmt(playhead)}`);
        }
      } else if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if ((e.key === "s" || e.key === "S") && selectedId) {
        setProject(splitClip(project, selectedId, playhead, crypto.randomUUID()));
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedId) {
        setProject(removeClip(project, selectedId));
        setSelectedId(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [project, selectedId, playhead, setProject, undo, cutTransition]);

  /* ---------- export ---------- */
  async function exportMp4() {
    const plan = timelineExportPlan(project, chunkStyleForLook(project.captionLook.look));
    if (!plan.scenes.length || plan.duration <= 0) {
      toast.error("Add at least one clip first.");
      return;
    }
    setBusy("export");
    try {
      const blob = await exportVideo(plan.scenes, () => undefined, {
        ...exportOpts.options,
        // Panel look only — never a stale legacy dropdown value.
        ...captionExportOptions(project.captionLook),
        extraAudio: plan.audio,
      });
      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      const url = URL.createObjectURL(blob);
      download(url, `${project.title.replace(/[^\w-]+/g, "-") || "timeline"}.${ext}`);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      if (user) {
        await saveVideo(blob, project.title).catch(() => undefined);
        toast.success("Exported and saved to My Library.");
      } else toast.success("Exported.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Export failed.");
    } finally {
      setBusy("");
    }
  }

  async function exportAudio(format: "mp3" | "wav") {
    setBusy("audio");
    try {
      const { blob, loudness } = await exportTimelineAudio(project, format, exportOpts.loudness);
      exportOpts.setLoudnessReport(loudness);
      const url = URL.createObjectURL(blob);
      download(url, `${project.title.replace(/[^\w-]+/g, "-") || "timeline"}.${format}`);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast.success(
        loudness.target === null
          ? `Audio exported (${format.toUpperCase()}).`
          : `Audio exported (${format.toUpperCase()}). ${loudnessSummary(loudness)}`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Audio export failed.");
    } finally {
      setBusy("");
    }
  }

  function exportCaptions(format: "srt" | "vtt") {
    const plan = timelineExportPlan(project, chunkStyleForLook(project.captionLook.look));
    if (!plan.cues.length) {
      toast.error("No caption clips yet.");
      return;
    }
    const body = format === "vtt" ? toVtt(plan.cues) : toSrt(plan.cues);
    const url = URL.createObjectURL(new Blob([body], { type: "text/plain" }));
    download(url, `${project.title.replace(/[^\w-]+/g, "-") || "timeline"}.${format}`);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const rulerTicks = useMemo(() => {
    const step = zoom >= 40 ? 1 : zoom >= 18 ? 2 : 5;
    const ticks: number[] = [];
    for (let t = 0; t <= duration; t += step) ticks.push(t);
    return ticks;
  }, [duration, zoom]);

  const frameW = exportOpts.settings.format === "9:16" ? 1080 : 1920;
  const frameH =
    exportOpts.settings.format === "9:16"
      ? 1920
      : exportOpts.settings.format === "1:1"
        ? 1080
        : 1080;
  const captionFrame =
    activeCaption?.text && !activeCaption.muted
      ? captionFrameAt(activeCaption, playhead, project.captionLook)
      : null;
  const aspect =
    exportOpts.settings.format === "9:16"
      ? "aspect-[9/16] max-h-[420px]"
      : exportOpts.settings.format === "1:1"
        ? "aspect-square max-h-[420px]"
        : "aspect-video";

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Project title"
          className="w-56 font-semibold"
          value={project.title}
          maxLength={80}
          onChange={(e) => setProjectState({ ...project, title: e.target.value })}
        />
        <Button size="sm" variant="outline" onClick={undo} title="Undo (Ctrl+Z)">
          <Undo2 className="h-4 w-4" /> Undo
        </Button>
        {user && drafts.length > 0 && (
          <select
            aria-label="Open timeline project"
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={current?.id ?? ""}
            onChange={(e) => void openDraft(e.target.value)}
          >
            <option value="">Open saved project…</option>
            {drafts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setProjectState(emptyProject());
            setCurrent(null);
            setSelectedId(null);
            setPlayhead(0);
            undoStack.current = [];
          }}
        >
          <Plus className="h-4 w-4" /> New
        </Button>
        <Button size="sm" onClick={() => void save()} disabled={busy === "save" || !ready}>
          {busy === "save" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          {current ? "Save" : "Save project"}
        </Button>
        {current && (
          <Button size="sm" variant="outline" onClick={() => void save(true)}>
            Save a copy
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={openSaveAsTemplate}>
          Save as template
        </Button>
        <Dialog
          open={templateDialog}
          onOpenChange={(open) => {
            if (!templateSaving) setTemplateDialog(open);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Save as template</DialogTitle>
              <DialogDescription>
                Keeps the structure only — tracks, caption look, aspect, multicam cuts and built-in
                sound choices. Your media is never copied into a template.
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveAsTemplate();
              }}
              className="grid gap-4"
            >
              <label className="grid gap-1.5 text-sm font-medium">
                Template name
                <Input
                  autoFocus
                  value={templateName}
                  maxLength={TEMPLATE_NAME_MAX}
                  onChange={(e) => {
                    setTemplateName(e.target.value);
                    setTemplateError("");
                  }}
                  aria-invalid={!!templateError}
                  aria-describedby={templateError ? "template-name-error" : undefined}
                  placeholder="e.g. My podcast setup"
                />
              </label>
              <label className="flex items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                  checked={templateIncludeText}
                  onChange={(e) => setTemplateIncludeText(e.target.checked)}
                />
                <span>
                  Include my caption/script text
                  <span className="block text-xs font-normal text-muted-foreground">
                    Off by default: no words are kept, just the structure. Tick this only if you
                    want the template to start with your current text.
                  </span>
                </span>
              </label>
              {templateError && (
                <p id="template-name-error" role="alert" className="text-sm text-destructive">
                  {templateError}
                </p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={templateSaving}
                  onClick={() => setTemplateDialog(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={templateSaving}>
                  {templateSaving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  Save template
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        <span role="status" className="text-xs text-muted-foreground">
          {saveStatus ||
            (current
              ? "Autosaves as you edit"
              : user
                ? "Save to keep editing on other devices"
                : "Sign in to save projects")}
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        {/* Preview */}
        <section aria-label="Preview" className="rounded-2xl border bg-card p-3">
          <div className={`relative mx-auto w-full overflow-hidden rounded-xl bg-black ${aspect}`}>
            {frameNow && previousVisual?.src && !previousVisual.muted && (
              <div
                className="absolute inset-0"
                style={{
                  opacity: frameNow.prevAlpha,
                  transform: `translateX(${frameNow.prevOffsetX * 100}%)`,
                }}
              >
                {previousVisual.kind === "video" ? (
                  <video
                    key={previousVisual.id}
                    ref={prevVideoEl}
                    src={previousVisual.src}
                    muted
                    playsInline
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <img
                    src={previousVisual.src}
                    alt={previousVisual.name}
                    className="h-full w-full object-contain"
                  />
                )}
              </div>
            )}
            {activeVisual?.src ? (
              <div
                className="absolute inset-0"
                style={
                  frameNow
                    ? {
                        opacity: frameNow.currentAlpha,
                        transform: `translateX(${frameNow.currentOffsetX * 100}%) scale(${frameNow.currentScale})`,
                      }
                    : undefined
                }
              >
                {activeVisual.kind === "video" ? (
                  <video
                    key={activeVisual.id}
                    ref={videoEl}
                    src={activeVisual.src}
                    muted
                    playsInline
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <img
                    src={activeVisual.src}
                    alt={activeVisual.name}
                    className="h-full w-full object-contain"
                  />
                )}
              </div>
            ) : (
              !frameNow && (
                <div className="flex h-full items-center justify-center text-sm text-white/60">
                  Add a video or image clip to see it here
                </div>
              )
            )}
            {anglesInUse && (
              <span className="absolute left-2 top-2 z-10 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                Angle {program.angle}
                {activeVisual ? "" : " · no clip"}
              </span>
            )}
            {frameNow && frameNow.dipAlpha > 0 && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{ background: frameNow.dipColor, opacity: frameNow.dipAlpha }}
              />
            )}
            {captionFrame && (
              <div
                className="pointer-events-none absolute inset-x-0 z-10 flex justify-center px-4"
                style={{
                  top: `${captionLayout(project.captionLook, frameW, frameH).y * 100}%`,
                  transform: "translateY(-50%)",
                }}
              >
                <p
                  className={`text-center leading-tight ${
                    project.captionLook.background
                      ? project.captionLook.look === "boxed"
                        ? "rounded-full bg-black/95 px-5 py-2 shadow-[0_0_0_1px_rgba(255,255,255,0.25)]"
                        : "rounded-lg bg-black/65 px-3 py-1.5"
                      : "[text-shadow:0_2px_10px_rgba(0,0,0,0.9),0_0_3px_rgba(0,0,0,0.9)]"
                  }`}
                  style={{
                    color: project.captionLook.color,
                    fontWeight: captionLayout(project.captionLook, frameW, frameH).weight,
                    fontSize: `clamp(13px, ${captionLayout(project.captionLook, frameW, frameH).fontFraction * 62}vw, 44px)`,
                    maxWidth: `${captionLayout(project.captionLook, frameW, frameH).maxWidthFraction * 100}%`,
                  }}
                >
                  {captionFrame.cue.words.map((w, i) => (
                    <span
                      key={i}
                      style={
                        project.captionLook.look === "karaoke" && i === captionFrame.activeIndex
                          ? { color: project.captionLook.highlight }
                          : undefined
                      }
                    >
                      {project.captionLook.look === "bold-pop" ? w.w.toUpperCase() : w.w}
                      {i < captionFrame.cue.words.length - 1 ? " " : ""}
                    </span>
                  ))}
                </p>
              </div>
            )}
          </div>
          <div className="mt-3 flex items-center gap-3">
            <Button
              size="icon"
              aria-label={playing ? "Pause" : "Play"}
              onClick={() => {
                if (!playing && playhead >= projectDuration(project)) setPlayhead(0);
                setPlaying((p) => !p);
              }}
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </Button>
            <span className="font-mono text-xs">
              {fmt(playhead)} / {fmt(projectDuration(project))}
            </span>
            <input
              aria-label="Scrub playhead"
              type="range"
              min={0}
              max={Math.max(projectDuration(project), 0.1)}
              step={0.05}
              value={playhead}
              className="min-w-0 flex-1"
              onChange={(e) => {
                setPlaying(false);
                setPlayhead(Number(e.target.value));
              }}
            />
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Preview shows your caption style live — Karaoke highlight tracks the playhead
            {captionFrame?.estimated ? " (word timing estimated from the caption length)" : ""}.
            Brand cards apply at export. Video clips play muted; add sound on the Voice, Music or
            Effects tracks.
          </p>
        </section>

        {/* Inspector / export */}
        <aside className="space-y-4">
          <section aria-label="Selected clip" className="rounded-2xl border bg-card p-3">
            <h2 className="font-display text-sm font-semibold">Clip</h2>
            {selected ? (
              <div className="mt-2 space-y-2 text-sm">
                <p className="truncate font-medium">{selected.name}</p>
                <p className="text-xs text-muted-foreground">
                  {selected.track} · starts {fmt(selected.start)} · {selected.duration.toFixed(1)}s
                </p>
                {isVisualTrack(selected.track) && (
                  <div className="space-y-1.5 rounded-lg border p-2">
                    <label className="block text-xs font-medium">
                      Transition in
                      <select
                        aria-label="Transition in"
                        className="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm"
                        value={selected.transitionIn?.type ?? "none"}
                        onChange={(e) =>
                          setProjectState(
                            patchClip(project, selected.id, {
                              transitionIn:
                                e.target.value === "none"
                                  ? undefined
                                  : {
                                      type: e.target.value as TransitionType,
                                      duration: selected.transitionIn?.duration ?? 0.6,
                                    },
                            }),
                          )
                        }
                      >
                        <option value="none">None (hard cut)</option>
                        {TRANSITION_TYPES.map(({ type, label }) => (
                          <option key={type} value={type}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    {selected.transitionIn && (
                      <label className="block text-xs">
                        Length {selected.transitionIn.duration.toFixed(1)}s
                        <input
                          aria-label="Transition length in seconds"
                          type="range"
                          min={0.2}
                          max={2}
                          step={0.1}
                          value={selected.transitionIn.duration}
                          className="w-full"
                          onChange={(e) =>
                            setProjectState(
                              patchClip(project, selected.id, {
                                transitionIn: {
                                  type: selected.transitionIn!.type,
                                  duration: Number(e.target.value),
                                },
                              }),
                            )
                          }
                        />
                      </label>
                    )}
                    <p className="text-[11px] text-muted-foreground">
                      Plays at this clip's start, blending from the previous visual — or from black
                      if it's first. Shows in preview and export, free.
                    </p>
                  </div>
                )}
                {selected.kind === "caption" && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-xs">
                        Starts (s)
                        <Input
                          type="number"
                          min={0}
                          step={0.1}
                          value={selected.start}
                          onChange={(e) =>
                            setProjectState(
                              moveClip(project, selected.id, Number(e.target.value) || 0),
                            )
                          }
                        />
                      </label>
                      <label className="text-xs">
                        Length (s)
                        <Input
                          type="number"
                          min={0.2}
                          step={0.1}
                          value={selected.duration}
                          onChange={(e) =>
                            setProjectState(
                              trimClip(
                                project,
                                selected.id,
                                "end",
                                (Number(e.target.value) || selected.duration) - selected.duration,
                              ),
                            )
                          }
                        />
                      </label>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setProject(mergeCaptionWithNext(project, selected.id))}
                    >
                      Merge with next caption
                    </Button>
                  </>
                )}
                {selected.kind === "caption" && (
                  <textarea
                    aria-label="Caption text"
                    className="w-full rounded-md border bg-background p-2 text-sm"
                    rows={2}
                    value={selected.text ?? ""}
                    onChange={(e) =>
                      setProjectState(
                        patchClip(project, selected.id, {
                          text: e.target.value,
                          name: e.target.value.slice(0, 40),
                        }),
                      )
                    }
                  />
                )}
                {(selected.track === "voice" ||
                  selected.track === "music" ||
                  selected.track === "effects") && (
                  <>
                    <label className="block text-xs">
                      Volume {Math.round(selected.volume * 100)}%
                      <input
                        aria-label="Clip volume"
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={selected.volume}
                        className="w-full"
                        onChange={(e) =>
                          setProjectState(
                            patchClip(project, selected.id, { volume: Number(e.target.value) }),
                          )
                        }
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-xs">
                        Fade in (s)
                        <Input
                          type="number"
                          min={0}
                          step={0.5}
                          value={selected.fadeIn}
                          onChange={(e) =>
                            setProjectState(
                              patchClip(project, selected.id, {
                                fadeIn: Number(e.target.value) || 0,
                              }),
                            )
                          }
                        />
                      </label>
                      <label className="text-xs">
                        Fade out (s)
                        <Input
                          type="number"
                          min={0}
                          step={0.5}
                          value={selected.fadeOut}
                          onChange={(e) =>
                            setProjectState(
                              patchClip(project, selected.id, {
                                fadeOut: Number(e.target.value) || 0,
                              }),
                            )
                          }
                        />
                      </label>
                    </div>
                  </>
                )}
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setProject(splitClip(project, selected.id, playhead, crypto.randomUUID()))
                    }
                  >
                    <Scissors className="h-3.5 w-3.5" /> Split at playhead
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setProject(duplicateClip(project, selected.id, crypto.randomUUID()))
                    }
                  >
                    <Copy className="h-3.5 w-3.5" /> Duplicate
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setProjectState(patchClip(project, selected.id, { muted: !selected.muted }))
                    }
                  >
                    {selected.muted ? (
                      <Volume2 className="h-3.5 w-3.5" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5" />
                    )}
                    {selected.muted ? "Unmute" : "Mute"}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      setProject(removeClip(project, selected.id));
                      setSelectedId(null);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </Button>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                Select a clip to trim, split, set volume/fades, or edit caption text. Drag clips to
                move them, drag their edges to trim. Keys: Space play, S split, Delete, Ctrl+Z undo.
              </p>
            )}
          </section>

          <section aria-label="Multicam" className="rounded-2xl border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold">Multicam angles — free</h2>
              <label className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={anglesInUse}
                  onChange={(e) => setShowAngles(e.target.checked)}
                />
                Show angle lanes
              </label>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Put a second camera on Angle B (upload, Library, or record to it), then press{" "}
              <strong>1</strong>, <strong>2</strong> or <strong>3</strong> while playing or
              scrubbing to cut the program view. Re-pressing at the same spot replaces that cut;
              Ctrl+Z undoes a switch. Sync is manual — nudge clips below. An angle with no clip
              shows black.
            </p>
            <div className="mt-2 grid grid-cols-3 gap-1.5" role="group" aria-label="Cut to angle">
              {(["A", "B", "C"] as AngleId[]).map((angle, i) => {
                const clip = clipAt(project, ANGLE_TRACKS[angle], playhead);
                const active = program.angle === angle;
                return (
                  <button
                    key={angle}
                    type="button"
                    aria-pressed={active}
                    aria-label={`Cut to Angle ${angle} at playhead`}
                    className={`overflow-hidden rounded-lg border text-left text-xs font-semibold ${
                      active ? "border-red-500 ring-1 ring-red-500" : "hover:bg-muted"
                    }`}
                    onClick={() => {
                      const next = cutToAngle(
                        project,
                        angle,
                        playhead,
                        cutTransition === "none"
                          ? undefined
                          : { type: cutTransition, duration: 0.6 },
                      );
                      if (next !== project) {
                        setProject(next);
                        toast.success(`Cut to Angle ${angle} at ${fmt(playhead)}`);
                      }
                    }}
                  >
                    <span className="block aspect-video bg-black">
                      {clip?.src &&
                        (clip.kind === "video" ? (
                          <video
                            src={clip.src}
                            muted
                            playsInline
                            preload="metadata"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <img src={clip.src} alt="" className="h-full w-full object-cover" />
                        ))}
                    </span>
                    <span className="block truncate px-1.5 py-1">
                      {i + 1} · Angle {angle}
                      {active ? " ●" : ""}
                      <span className="block truncate text-[10px] font-normal text-muted-foreground">
                        {clip ? clip.name : "No clip here"}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <label className="mt-2 block text-xs">
              Transition on next cut
              <select
                aria-label="Transition on next multicam cut"
                className="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm"
                value={cutTransition}
                onChange={(e) => setCutTransition(e.target.value as "none" | TransitionType)}
              >
                <option value="none">None (hard cut)</option>
                {TRANSITION_TYPES.map(({ type, label }) => (
                  <option key={type} value={type}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {project.programCuts.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs" aria-label="Multicam cuts">
                {project.programCuts.map((cut) => (
                  <li key={cut.at} className="flex items-center gap-2 rounded-lg border px-2 py-1">
                    <button
                      type="button"
                      className="font-mono"
                      onClick={() => {
                        setPlaying(false);
                        setPlayhead(cut.at);
                      }}
                    >
                      {fmt(cut.at)}
                    </button>
                    <span className="flex-1">
                      → Angle {cut.angle}
                      {cut.transition
                        ? ` · ${transitionLabel(cut.transition.type)} ${cut.transition.duration.toFixed(1)}s`
                        : ""}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-[10px]"
                      aria-label={`Delete cut at ${fmt(cut.at)}`}
                      onClick={() => setProject(removeProgramCut(project, cut.at))}
                    >
                      Delete
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {selected && (selected.track === "angleB" || selected.track === "angleC") && (
              <div className="mt-2 space-y-1.5 rounded-lg border p-2 text-xs">
                <p className="font-medium">Sync “{selected.name}” (manual)</p>
                <div className="flex flex-wrap gap-1">
                  {[-1 / 30, 1 / 30, -0.1, 0.1, -1, 1].map((d) => (
                    <Button
                      key={d}
                      size="sm"
                      variant="outline"
                      className="h-6 px-1.5 text-[10px]"
                      onClick={() => setProjectState(nudgeClip(project, selected.id, d))}
                    >
                      {d > 0 ? "+" : "−"}
                      {Math.abs(d) < 0.05 ? "1 frame" : `${Math.abs(d)}s`}
                    </Button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-1.5 text-[10px]"
                    onClick={() => setProjectState(alignClipStart(project, selected.id, playhead))}
                  >
                    Align start to playhead
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-1.5 text-[10px]"
                    onClick={() =>
                      setProjectState(
                        alignClipStart(
                          project,
                          selected.id,
                          trackClips(project, "video")[0]?.start ?? 0,
                        ),
                      )
                    }
                  >
                    Align to Angle A start
                  </Button>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Starts {fmt(selected.start)} · neighbour clamps apply. No auto waveform sync —
                  line up a clap or flash by eye.
                </p>
              </div>
            )}
          </section>

          <section aria-label="Caption style" className="rounded-2xl border bg-card p-3">
            <h2 className="font-display text-sm font-semibold">Caption style — free</h2>
            <div className="mt-2 grid grid-cols-2 gap-1.5" role="group" aria-label="Caption look">
              {CAPTION_LOOKS.map(({ id, label, hint }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={project.captionLook.look === id}
                  title={hint}
                  className={`rounded-lg border px-2 py-1.5 text-left text-xs font-semibold ${
                    project.captionLook.look === id
                      ? "border-primary bg-primary/10"
                      : "hover:bg-muted"
                  }`}
                  onClick={() =>
                    setProjectState({ ...project, captionLook: captionLookPreset(id) })
                  }
                >
                  {label}
                  <span className="block text-[10px] font-normal text-muted-foreground">
                    {hint}
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <label>
                Position
                <select
                  aria-label="Caption position"
                  className="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm"
                  value={project.captionLook.position}
                  onChange={(e) =>
                    setProjectState({
                      ...project,
                      captionLook: {
                        ...project.captionLook,
                        position: e.target.value as CaptionPosition,
                      },
                    })
                  }
                >
                  <option value="top">Top (safe zone)</option>
                  <option value="centre">Centre</option>
                  <option value="bottom">Bottom (safe zone)</option>
                </select>
              </label>
              <label>
                Size {Math.round(project.captionLook.scale * 100)}%
                <input
                  aria-label="Caption size"
                  type="range"
                  min={0.7}
                  max={1.6}
                  step={0.05}
                  value={project.captionLook.scale}
                  className="mt-2 w-full"
                  onChange={(e) =>
                    setProjectState({
                      ...project,
                      captionLook: { ...project.captionLook, scale: Number(e.target.value) },
                    })
                  }
                />
              </label>
              <label className="flex items-center gap-2">
                <input
                  aria-label="Caption text colour"
                  type="color"
                  value={project.captionLook.color}
                  className="h-8 w-10 rounded border bg-background"
                  onChange={(e) =>
                    setProjectState({
                      ...project,
                      captionLook: { ...project.captionLook, color: e.target.value },
                    })
                  }
                />
                Text colour
              </label>
              <label className="flex items-center gap-2">
                <input
                  aria-label="Karaoke highlight colour"
                  type="color"
                  value={project.captionLook.highlight}
                  className="h-8 w-10 rounded border bg-background"
                  onChange={(e) =>
                    setProjectState({
                      ...project,
                      captionLook: { ...project.captionLook, highlight: e.target.value },
                    })
                  }
                />
                Highlight
              </label>
            </div>
            <label className="mt-2 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={project.captionLook.enabled}
                onChange={(e) =>
                  setProjectState({
                    ...project,
                    captionLook: { ...project.captionLook, enabled: e.target.checked },
                  })
                }
              />
              Burn captions into preview &amp; export
            </label>
            <label className="mt-2 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={project.captionLook.background}
                onChange={(e) =>
                  setProjectState({
                    ...project,
                    captionLook: { ...project.captionLook, background: e.target.checked },
                  })
                }
              />
              Background pill behind captions
            </label>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Applies to preview and burned-in export in every size — 9:16 captions sit in the safe
              zone above TikTok/Reels UI. Word timing is estimated from caption length unless real
              timings were supplied. Saved with the project.
            </p>
          </section>

          <section aria-label="Export" className="rounded-2xl border bg-card p-3">
            <h2 className="font-display text-sm font-semibold">Export — free, no credits</h2>
            <div className="mt-2">{exportOpts.panel}</div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Button size="sm" onClick={() => void exportMp4()} disabled={busy === "export"}>
                {busy === "export" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Export video
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void exportAudio("mp3")}
                disabled={busy === "audio"}
              >
                MP3
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void exportAudio("wav")}
                disabled={busy === "audio"}
              >
                WAV
              </Button>
              <Button size="sm" variant="outline" onClick={() => exportCaptions("srt")}>
                .srt
              </Button>
              <Button size="sm" variant="outline" onClick={() => exportCaptions("vtt")}>
                .vtt
              </Button>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Rendering happens in your browser — keep this tab open while it exports.
            </p>
            <Button asChild size="sm" variant="outline" className="mt-2">
              <Link to="/publish">Publish kit — titles, thumbnail, checklist</Link>
            </Button>
          </section>
        </aside>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setShowLibrary((s) => !s);
            if (!library && user)
              listLibraryForTimeline()
                .then(setLibrary)
                .catch(() => toast.error("Couldn't load your library."));
          }}
        >
          <Library className="h-4 w-4" /> Add from My Library
        </Button>
        <Button size="sm" variant="outline" onClick={() => setShowRecord((v) => !v)}>
          Record screen / camera / mic
        </Button>
        <Button size="sm" variant="outline" onClick={() => setShowSounds((v) => !v)}>
          <Music className="h-4 w-4" /> Sounds &amp; music beds — free
        </Button>
        <Button size="sm" variant="outline" onClick={addCaption}>
          <Captions className="h-4 w-4" /> Add caption
        </Button>
        <Button size="sm" variant="outline" onClick={autoCaptions}>
          Auto-captions from voice
        </Button>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={project.duckMusic}
            onChange={(e) => setProjectState({ ...project, duckMusic: e.target.checked })}
          />
          Duck music under voice
        </label>
        <label className="ml-auto flex items-center gap-2 text-xs">
          Zoom
          <input
            aria-label="Timeline zoom"
            type="range"
            min={8}
            max={80}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
        </label>
      </div>

      {showSounds && (
        <SoundsPanel signedIn={!!user} projectSeconds={projectDuration(project)} onAdd={addSound} />
      )}

      {showRecord && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-xs">
            Record video to
            <select
              aria-label="Record video to track"
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value={recordTarget}
              onChange={(e) => {
                setRecordTarget(e.target.value as TrackKind);
                if (e.target.value !== "video") setShowAngles(true);
              }}
            >
              <option value="video">Video / Angle A</option>
              <option value="angleB">Angle B</option>
              <option value="angleC">Angle C</option>
            </select>
            <span className="text-muted-foreground">
              Camera to Angle B is the classic second-angle setup.
            </span>
          </label>
          <RecordStudio
            signedIn={!!user}
            useLabel="Add to Timeline"
            onUse={(file, mode) => void addRecording(file, mode)}
          />
        </div>
      )}

      {showLibrary && (
        <section
          aria-label="My Library"
          className="max-h-64 overflow-y-auto rounded-2xl border bg-card p-3"
        >
          {!user ? (
            <p className="text-sm text-muted-foreground">Sign in to add clips from My Library.</p>
          ) : !library ? (
            <p className="flex items-center gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading your library…
            </p>
          ) : library.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing saved yet — generate a voice clip or image first, then add it here.
            </p>
          ) : (
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {library.map((item) => (
                <li
                  key={`${item.kind}-${item.id}`}
                  className="flex items-center gap-2 rounded-lg border px-2 py-1.5 text-sm"
                >
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-bold uppercase">
                    {item.kind}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  <Button size="sm" variant="outline" onClick={() => void addFromLibrary(item)}>
                    <Plus className="h-3.5 w-3.5" /> Add
                  </Button>
                  {(item.kind === "video" || item.kind === "image") && (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Add ${item.name} to Angle B`}
                      onClick={() => {
                        setShowAngles(true);
                        void addFromLibrary(item, "angleB");
                      }}
                    >
                      → Angle B
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Tracks */}
      <section aria-label="Timeline tracks" className="overflow-x-auto rounded-2xl border bg-card">
        <div style={{ minWidth: 160 + duration * zoom }}>
          <div className="relative ml-40 h-6 border-b text-[10px] text-muted-foreground">
            {rulerTicks.map((t) => (
              <span key={t} className="absolute top-1 border-l pl-1" style={{ left: t * zoom }}>
                {fmt(t)}
              </span>
            ))}
          </div>
          {visibleTracks.map(({ kind, label, hint }) => {
            const Icon = TRACK_ICONS[kind];
            const settings = project.tracks[kind];
            return (
              <div key={kind} className="flex border-b last:border-b-0">
                <div className="w-40 shrink-0 space-y-1 border-r p-2">
                  <p className="flex items-center gap-1.5 text-xs font-semibold">
                    <Icon className="h-3.5 w-3.5 text-primary" /> {label}
                  </p>
                  <p className="hidden text-[10px] text-muted-foreground sm:block">{hint}</p>
                  <div className="flex flex-wrap gap-1">
                    {!isVisualTrack(kind) && (
                      <>
                        <Button
                          size="sm"
                          variant={settings.muted ? "default" : "outline"}
                          className="h-6 px-1.5 text-[10px]"
                          aria-label={`Mute ${label} track`}
                          onClick={() =>
                            setProjectState({
                              ...project,
                              tracks: {
                                ...project.tracks,
                                [kind]: { ...settings, muted: !settings.muted },
                              },
                            })
                          }
                        >
                          Mute
                        </Button>
                        <Button
                          size="sm"
                          variant={settings.solo ? "default" : "outline"}
                          className="h-6 px-1.5 text-[10px]"
                          aria-label={`Solo ${label} track`}
                          onClick={() =>
                            setProjectState({
                              ...project,
                              tracks: {
                                ...project.tracks,
                                [kind]: { ...settings, solo: !settings.solo },
                              },
                            })
                          }
                        >
                          Solo
                        </Button>
                      </>
                    )}
                    {kind !== "captions" && (
                      <label className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border px-1.5 text-[10px] font-medium hover:bg-secondary">
                        <Upload className="h-3 w-3" /> Upload
                        <input
                          type="file"
                          className="sr-only"
                          aria-label={`Upload to ${label} track`}
                          accept={isVisualTrack(kind) ? "image/*,video/*" : "audio/*"}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void addUpload(kind, file);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    )}
                  </div>
                </div>
                <div
                  className="relative h-16 flex-1 cursor-pointer bg-muted/20"
                  role="presentation"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setPlaying(false);
                    setPlayhead(Math.max(0, (e.clientX - rect.left) / zoom));
                  }}
                >
                  {trackClips(project, kind).map((clip) => (
                    <div
                      key={clip.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`${clip.name}, ${clip.duration.toFixed(1)} seconds${clip.transitionIn ? `, ${transitionLabel(clip.transitionIn.type)} transition in` : ""}`}
                      className={`absolute top-2 flex h-12 touch-none select-none items-center overflow-hidden rounded-lg px-2 text-[11px] font-semibold text-white shadow ${TRACK_COLORS[kind]} ${clip.muted ? "opacity-40" : ""} ${selectedId === clip.id ? "ring-2 ring-foreground" : ""}`}
                      style={{ left: clip.start * zoom, width: Math.max(18, clip.duration * zoom) }}
                      onPointerDown={(e) => onClipPointerDown(e, clip, "move")}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") setSelectedId(clip.id);
                      }}
                    >
                      <span
                        className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-black/25"
                        onPointerDown={(e) => onClipPointerDown(e, clip, "start")}
                      />
                      {clip.transitionIn && (
                        <span className="ml-1 shrink-0 rounded bg-black/45 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide">
                          {transitionLabel(clip.transitionIn.type)}{" "}
                          {clip.transitionIn.duration.toFixed(1)}s
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate px-1">
                        {clip.kind === "caption" ? clip.text : clip.name}
                      </span>
                      <span
                        className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-black/25"
                        onPointerDown={(e) => onClipPointerDown(e, clip, "end")}
                      />
                    </div>
                  ))}
                  <div
                    className="pointer-events-none absolute inset-y-0 w-0.5 bg-red-500"
                    style={{ left: playhead * zoom }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <p className="text-[11px] text-muted-foreground">
        Timeline editing and export are free — no credits. Generating new voices/images in the other
        studios still uses credits as shown there.
      </p>
    </div>
  );
}
