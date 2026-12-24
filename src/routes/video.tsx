import { speechUnits } from "@/lib/costs";
import { publicSeoHead } from "@/lib/seo";
import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Clapperboard,
  Download,
  Film,
  ImageIcon,
  Languages,
  Loader2,
  Mic,
  Play,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { SiteHeader } from "@/components/SiteHeader";
import { AISignIn } from "@/components/AISignIn";
import { useAuth } from "@/hooks/useAuth";
import { VOICES, generateSpeech, speakWithLibraryVoice, speakWithMyVoice } from "@/lib/studio.functions";
import { elevenIdOf, elevenSelection, isElevenSelection, isPremiumSelection } from "@/lib/voice-library";
import { useVoiceLibrary } from "@/components/VoiceLibrary";
import { translateLines } from "@/lib/voice.functions";
import { DUB_LANGUAGES } from "@/lib/dub";
import { listVoices } from "@/lib/voices";
import { useQuery } from "@tanstack/react-query";
import { CostHint } from "@/components/CostHint";
import { notifyVocalisCompletion } from "@/lib/push-client";
import { SrtButton, useExportOptions } from "@/components/ExportOptions";
import { planScenes } from "@/lib/media.functions";
import { streamImage } from "@/lib/stream-image";
import { animate, download } from "@/lib/media-client";
import { audioSeconds, exportVideo } from "@/lib/video-export";
import { estimateProduction, productionCostLabel } from "@/lib/production";
import { saveVideo } from "@/lib/library";
import { VideoDrafts } from "@/components/VideoDrafts";
import { SeriesTemplates } from "@/components/SeriesTemplates";
import { withSeriesCards } from "@/lib/series-template";
import { DEFAULT_BRAND } from "@/lib/brand";
import { draftSearch } from "@/lib/video-draft";
import { useFirstProject } from "@/hooks/useFirstProject";
import { FirstProjectGuide } from "@/components/FirstProjectGuide";
import { PersistentError } from "@/components/PersistentError";

export const Route = createFileRoute("/video")({
  validateSearch: draftSearch,
  head: () => publicSeoHead({ title: "Narrated Video Studio — Vocalis by Verolane", description: "Turn a script into a polished narrated video with Vocalis by Verolane.", path: "/video" }),
  component: VideoStudio,
});

type Scene = {
  id: string;
  narration: string;
  imagePrompt: string;
  motion: string;
  image?: string | undefined;
  imageFinal?: boolean | undefined;
  audio?: string | undefined;
  seconds?: number | undefined;
  video?: string | undefined;
  busy?: string | undefined;
  jobId?: string | undefined;
};

const toRenderScenes = (items: readonly Scene[]) =>
  items.map((s) => ({
    image: s.image,
    video: s.video,
    audio: s.audio,
    seconds: s.seconds ?? 5,
    text: s.narration,
  }));

function VideoStudio() {
  const { draft: initialDraftId } = Route.useSearch();
  const { user } = useAuth();
  const plan = useServerFn(planScenes);
  const speak = useServerFn(generateSpeech);
  const speakMine = useServerFn(speakWithMyVoice);
  const speakLibrary = useServerFn(speakWithLibraryVoice);
  const library = useVoiceLibrary(!!user);
  const translate = useServerFn(translateLines);
  const saved = useQuery({ queryKey: ["voices"], queryFn: listVoices, enabled: !!user });
  const { options: exportOpts, panel: exportPanel, settings: exportSettings, restore: restoreExport } = useExportOptions({
    format: "16:9",
    captions: "karaoke",
  });
  const [series, setSeries] = useState({ introText: "", outroText: "", voicePresetId: null as string | null });
  const [voiceStyle, setVoiceStyle] = useState("");
  const videoOpts = { ...exportOpts, brand: withSeriesCards(exportOpts.brand, { ...DEFAULT_BRAND, logoUrl: null }, series.introText.trim(), series.outroText.trim()) };
  const [dubLang, setDubLang] = useState("fr");
  const [dubbing, setDubbing] = useState(false);
  const exportAbort = useRef<AbortController | null>(null);
  const productionAbort = useRef<AbortController | null>(null);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoStep, setAutoStep] = useState("");
  const [confirmAuto, setConfirmAuto] = useState(false);
  const [script, setScript] = useState("");
  const [look, setLook] = useState("cinematic, photorealistic");
  const [voice, setVoice] = useState<string>("Kore");
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [guideSaved, setGuideSaved] = useState(false);
  const guide = useFirstProject("video", (p) => {
    setScript(p.script);
    restoreExport({ format: p.format, captions: "karaoke", useBrand: true, aiLabel: true });
  }, !initialDraftId);
  useEffect(() => { setGuideSaved(false); }, [script, scenes, exportSettings.format, exportSettings.captions]);
  const [planning, setPlanning] = useState(false);
  const [making, setMaking] = useState(false);
  // Scene image failures stay on screen with a retry for that scene.
  const [imageError, setImageError] = useState<{ sceneId: string; message: string } | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const jobs = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const activeJobs = jobs.current;
    return () => {
      activeJobs.forEach((c) => c.abort());
      productionAbort.current?.abort();
    };
  }, []);
  const scenesRef = useRef(scenes);
  scenesRef.current = scenes;
  const replaceScenes = (next: Scene[]) => {
    scenesRef.current = next;
    setScenes(next);
  };
  const patch = (id: string, p: Partial<Scene>) => {
    const next = scenesRef.current.map((x) => (x.id === id ? { ...x, ...p } : x));
    replaceScenes(next);
  };

  async function doPlan() {
    if (!user) {
      toast.error("Sign in to plan scenes.");
      return;
    }
    setPlanning(true);
    try {
      const r = await plan({ data: { script, look } });
      jobs.current.forEach((c) => c.abort());
      replaceScenes(r.scenes.map((s) => ({ ...s, id: crypto.randomUUID() })));
      toast.success(`${r.scenes.length} scenes planned`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPlanning(false);
    }
  }

  async function makeVoice(s: Scene, signal?: AbortSignal) {
    if (!user) throw new Error("Sign in to generate speech.");
    patch(s.id, { busy: "Voicing…" });
    try {
      const mine = voice.startsWith("saved:")
        ? saved.data?.find((v) => v.id === voice.slice(6))
        : undefined;
      const r = mine
        ? await speakMine({
            data: { text: s.narration, voiceId: mine.eleven_voice_id },
            ...(signal ? { signal } : {}),
          })
        : isElevenSelection(voice)
          ? await speakLibrary({
              data: { text: s.narration, voiceId: elevenIdOf(voice)! },
              ...(signal ? { signal } : {}),
            })
          : await speak({
            data: { text: s.narration, voice, ...(voiceStyle ? { style: voiceStyle } : {}) },
            ...(signal ? { signal } : {}),
          });
      const audio = `data:${r.mime};base64,${r.audio}`;
      patch(s.id, { audio, seconds: await audioSeconds(audio), busy: undefined });
    } catch (e) {
      patch(s.id, { busy: undefined });
      throw e;
    }
  }

  async function makeImage(s: Scene, signal?: AbortSignal) {
    if (!user) throw new Error("Sign in to create images.");
    setImageError(null);
    patch(s.id, { busy: "Painting…", imageFinal: false, video: undefined, jobId: undefined });
    try {
      await streamImage(
        "/api/generate-image",
        {
          prompt: `${s.imagePrompt}. Style: ${look}. ${exportOpts.format === "9:16" ? "Tall vertical 9:16" : exportOpts.format === "1:1" ? "Square 1:1" : "Wide 16:9"} composition, no text.`,
        },
        (image, f) => patch(s.id, { image, imageFinal: f }),
        signal,
      );
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        setImageError({ sceneId: s.id, message: (e as Error).message });
      throw e;
    } finally {
      patch(s.id, { busy: undefined });
    }
  }

  async function animateScene(s: Scene) {
    if (!user) {
      toast.error("Sign in to animate scenes.");
      return;
    }
    if (!s.image) {
      toast.error("Create the image first.");
      return;
    }
    const controller = new AbortController();
    jobs.current.set(s.id, controller);
    patch(s.id, { busy: "Animating…" });
    try {
      const url = await animate({
        signal: controller.signal,
        jobId: s.jobId,
        onJobStarted: (id) => patch(s.id, { jobId: id }),
        prompt: `${s.imagePrompt}. Camera: ${s.motion}`,
        image: s.image,
        seconds: Math.min(10, Math.max(3, Math.ceil(s.seconds ?? 8))),
        onProgress: (p) => patch(s.id, { busy: `Animating… ${Math.round(p)}%` }),
      });
      patch(s.id, { video: url, jobId: undefined, busy: undefined });
    } catch (e) {
      patch(s.id, { busy: undefined });
      if ((e as Error).name === "VideoJobFailedError") patch(s.id, { jobId: undefined });
      if ((e as Error).name === "AbortError")
        toast.message("Animation paused. Resume it to check the same job.");
      else toast.error((e as Error).message);
    } finally {
      jobs.current.delete(s.id);
    }
  }

  async function makeAll() {
    if (!user) {
      toast.error("Sign in to make scenes.");
      return;
    }
    setMaking(true);
    try {
      for (const s of scenesRef.current) {
        const cur = scenesRef.current.find((x) => x.id === s.id);
        if (!cur) continue;
        if (!cur.audio) await makeVoice(cur);
        if (!cur.image) await makeImage(cur);
      }
      toast.success("All scenes ready — press Play.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setMaking(false);
    }
  }

  const renderScenes = toRenderScenes(scenes);

  async function exportReady(items: Scene[], signal: AbortSignal, saveToLibrary = false) {
    setExporting("Preparing export…");
    try {
      const blob = await exportVideo(
        toRenderScenes(items),
        (i) => setExporting(`Recording scene ${i + 1} of ${items.length}… keep this tab open`),
        { ...videoOpts, signal },
      );
      signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      download(url, `vocalis-video.${blob.type.includes("mp4") ? "mp4" : "webm"}`);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast.success("Your video downloaded.");
      notifyVocalisCompletion("export", "/video");
      let savedToLibrary = false;
      if (saveToLibrary) {
        setAutoStep("Saving your finished video to My Library…");
        try {
          await saveVideo(blob, script || items.map((s) => s.narration).join(" "));
          savedToLibrary = true;
          setGuideSaved(true);
          toast.success("Finished video saved to My Library.");
        } catch (e) {
          toast.error(
            `Downloaded, but couldn't save to My Library: ${(e as Error).message}`,
          );
        }
      }
      return savedToLibrary;
    } finally {
      setExporting(null);
      exportAbort.current = null;
    }
  }

  async function doExport() {
    const current = scenesRef.current;
    if (current.some((s) => !s.image || !s.audio)) {
      toast.error("Every scene needs a voice and an image first — use Make all scenes.");
      return;
    }
    const ctrl = new AbortController();
    exportAbort.current = ctrl;
    try {
      await exportReady(current, ctrl.signal);
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast.error((e as Error).message);
    } finally {
      exportAbort.current = null;
    }
  }

  async function autoProduce() {
    if (!user) {
      toast.error("Sign in to create a finished video.");
      return;
    }
    if (!scenesRef.current.length && !script.trim()) {
      toast.error("Write or paste a script first.");
      return;
    }
    const ctrl = new AbortController();
    productionAbort.current = ctrl;
    setConfirmAuto(false);
    setAutoRunning(true);
    setAutoStep("Getting your video ready…");
    try {
      if (!scenesRef.current.length) {
        setAutoStep("Planning your scenes…");
        const r = await plan({ data: { script, look }, signal: ctrl.signal });
        ctrl.signal.throwIfAborted();
        replaceScenes(r.scenes.map((s) => ({ ...s, id: crypto.randomUUID() })));
      }

      const ids = scenesRef.current.map((s) => s.id);
      for (const [index, id] of ids.entries()) {
        ctrl.signal.throwIfAborted();
        const current = scenesRef.current.find((s) => s.id === id);
        if (!current) continue;
        if (!current.audio) {
          setAutoStep(`Voicing scene ${index + 1} of ${ids.length}…`);
          await makeVoice(current, ctrl.signal);
        }
        ctrl.signal.throwIfAborted();
        const withAudio = scenesRef.current.find((s) => s.id === id);
        if (withAudio && !withAudio.image) {
          setAutoStep(`Creating picture ${index + 1} of ${ids.length}…`);
          await makeImage(withAudio, ctrl.signal);
        }
      }

      const ready = scenesRef.current;
      if (!ready.length || ready.some((s) => !s.image || !s.audio))
        throw new Error("Some scenes are not ready. Start again to finish the missing pieces.");
      setAutoStep("Recording your finished video… keep this tab open");
      exportAbort.current = ctrl;
      const savedToLibrary = await exportReady(ready, ctrl.signal, true);
      setAutoStep(
        savedToLibrary
          ? "Finished — your video downloaded and is ready in My Library."
          : "Finished — your video downloaded, but it could not be saved to My Library.",
      );
    } catch (e) {
      if (ctrl.signal.aborted || (e as Error).name === "AbortError") {
        setAutoStep("Stopped. Your finished scenes are kept; start again to resume.");
        toast.message("Stopped — finished scenes kept. Start again to resume.");
      } else {
        setAutoStep("Paused on an error. Fix it, then resume without replacing finished scenes.");
        toast.error((e as Error).message);
      }
    } finally {
      productionAbort.current = null;
      exportAbort.current = null;
      setAutoRunning(false);
    }
  }

  async function dub() {
    if (!user) {
      toast.error("Sign in to translate.");
      return;
    }
    setDubbing(true);
    try {
      const r = await translate({
        data: { lines: scenesRef.current.map((s) => s.narration), language: dubLang },
      });
      replaceScenes(
        scenesRef.current.map((x, i) => ({
          ...x,
          narration: r.lines[i] ?? x.narration,
          audio: undefined,
          seconds: undefined,
        })),
      );
      toast.success(
        "Translated — press Make all scenes to voice it. Pick one of your saved voices to dub in your own voice.",
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDubbing(false);
    }
  }

  const total = scenes.reduce((a, s) => a + (s.seconds ?? 0), 0);
  const autoEstimate = estimateProduction(script, scenes, isPremiumSelection(voice));

  return (
    <div className="min-h-screen bg-background bg-glow font-sans">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-6 pb-16">
        <h1 className="font-display text-4xl font-bold">
          Video <span className="text-primary">studio</span>
        </h1>
        <p className="mt-2 text-muted-foreground">
          Paste a script of any length. Claude splits it into scenes, each gets a voiceover and a
          picture — animate any scene into real motion.
        </p>
        {!user && <AISignIn draftId={initialDraftId} />}
        {guide.project && <FirstProjectGuide kind="video" completed={[!!script.trim(), scenes.length > 0 && scenes.every((s) => !!s.audio && !!s.image), guideSaved]}
          next={!script.trim() ? "Write the narration for your first video." : scenes.length > 0 && scenes.every((s) => !!s.audio && !!s.image) ? "Review the scenes, then finish and export your video. It will also save to My Library." : "Choose a voice and look, then review the credit estimate before creating your finished video."}
          action={() => document.getElementById("video-project-inputs")?.scrollIntoView({ block: "start", behavior: "smooth" })}
          actionLabel={!script.trim() ? "Add narration" : "Review and create"} dismiss={guide.dismiss} />}
        {user && <VideoDrafts key={user.id} userId={user.id} initialDraftId={initialDraftId}
          content={{ script, look, voice, scenes, settings: { ...exportSettings, dubLang } }}
          working={autoRunning || planning || making || dubbing || !!exporting || scenes.some(s => !!s.busy)}
          onOpen={(draft) => {
            guide.dismiss();
            jobs.current.forEach(c => c.abort()); setPlaying(null);
            setScript(draft.script); setLook(draft.look); setVoice(draft.voice);
            replaceScenes(draft.scenes); restoreExport(draft.settings); setDubLang(draft.settings.dubLang); setAutoStep("");
          }} />}

        {user && <SeriesTemplates key={`series-${user.id}`} userId={user.id}
          value={{ ...series, captions: exportSettings.captions, format: exportSettings.format, look }}
          disabled={autoRunning}
          onChange={(patch) => setSeries((prev) => ({ ...prev, ...patch }))}
          onApply={(t, preset) => {
            setSeries({ introText: t.introText, outroText: t.outroText, voicePresetId: t.voicePresetId });
            restoreExport({ ...exportSettings, captions: t.captions, format: t.format });
            if (t.look) setLook(t.look);
            if (preset) { setVoice(preset.voice); setVoiceStyle(preset.style); }
          }} />}

        <div id="video-project-inputs" className="mt-6 scroll-mt-28 rounded-2xl border bg-card p-5">
          <Textarea
            value={script}
            onChange={(e) => setScript(e.target.value)}
            rows={7}
            placeholder="Paste or write your script here…"
            disabled={autoRunning}
          />
          <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]">
            <Input
              value={look}
              onChange={(e) => setLook(e.target.value)}
              placeholder="Visual style, e.g. watercolor, anime, 1970s film"
              disabled={autoRunning}
            />
            <select
              value={voice}
              onChange={(e) => { setVoice(e.target.value); setVoiceStyle(""); }}
              className="h-9 rounded-md border bg-background px-3 text-sm"
              aria-label="Voice"
              disabled={autoRunning}
            >
              {VOICES.map((v) => (
                <option key={v}>{v}</option>
              ))}
              {saved.data?.map((v) => (
                <option key={v.id} value={`saved:${v.id}`}>
                  {v.name} (your voice)
                </option>
              ))}
              {!!library.data?.voices?.length && (
                <optgroup label="Premium voices — 12 credits / 1,000 chars">
                  {library.data.voices.map((v) => (
                    <option key={v.id} value={elevenSelection(v.id)}>
                      {v.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
          <fieldset disabled={autoRunning} className="mt-4">
            {exportPanel}
          </fieldset>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              size="lg"
              onClick={() => setConfirmAuto(true)}
              disabled={
                autoRunning ||
                planning ||
                making ||
                !!exporting ||
                !user ||
                (!script.trim() && !scenes.length)
              }
            >
              {autoRunning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {autoRunning
                ? "Creating your video…"
                : scenes.length
                  ? "Finish & export video"
                  : "Create finished video"}
            </Button>
            <Button
              variant="outline"
              onClick={doPlan}
              disabled={autoRunning || planning || making || !script.trim() || !user}
            >
              {planning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Wand2 className="h-4 w-4" />
              )}{" "}
              Plan scenes manually
            </Button>
            {autoRunning && (
              <Button variant="ghost" onClick={() => productionAbort.current?.abort()}>
                <X className="h-4 w-4" /> Stop production
              </Button>
            )}
          </div>
          <p className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            {script.length.toLocaleString()} characters · no length limit on the finished video
            <span>
              {autoEstimate.exact ? "Remaining" : "Estimated"} cost: {productionCostLabel(autoEstimate)}
            </span>
            <span>Export and library saving are free</span>
          </p>
          {autoStep && (
            <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
              {autoRunning && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />}
              {autoStep}
            </p>
          )}
        </div>

        {scenes.length > 0 && (
          <>
            <div className="mt-6 flex flex-wrap items-center gap-2">
              <Button onClick={makeAll} disabled={making || autoRunning}>
                {making ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Clapperboard className="h-4 w-4" />
                )}{" "}
                Make all scenes
              </Button>
              <Button
                variant="secondary"
                onClick={() => setPlaying(0)}
                disabled={!scenes.every((s) => s.image && s.audio)}
              >
                <Play className="h-4 w-4" />
                Play
              </Button>
              <Button variant="secondary" onClick={doExport} disabled={!!exporting || autoRunning}>
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Export video
              </Button>
              {exporting && (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Cancel export"
                  onClick={() => exportAbort.current?.abort()}
                >
                  <X className="h-4 w-4" />
                </Button>
              )}
              <SrtButton
                scenes={renderScenes}
                options={videoOpts}
                disabled={!scenes.every((s) => s.seconds)}
              />
              <span className="text-sm text-muted-foreground">
                {scenes.length} scenes · {Math.round(total)}s{exporting ? ` · ${exporting}` : ""}
              </span>
              <CostHint
                kind={isPremiumSelection(voice) ? "cloned_tts" : "tts"}
                units={scenes.filter((s) => !s.audio).map((s) => isPremiumSelection(voice) ? s.narration.length : speechUnits(s.narration, voiceStyle))}
                className="ml-auto"
              />
              <span className="text-xs text-muted-foreground">
                + <CostHint kind="image" units={1} times={scenes.filter((s) => !s.image).length} />{" "}
                to make all
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <Languages className="h-4 w-4 text-primary" />
              <span>Translate &amp; dub into</span>
              <select
                value={dubLang}
                onChange={(e) => setDubLang(e.target.value)}
                className="h-9 rounded-md border bg-background px-3"
                aria-label="Dub language"
                disabled={autoRunning}
              >
                {DUB_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                onClick={dub}
                disabled={dubbing || !!exporting || making || autoRunning}
              >
                {dubbing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Languages className="h-4 w-4" />
                )}
                Translate scenes
              </Button>
              <CostHint
                kind="translation"
                units={scenes.reduce((a, s) => a + s.narration.length, 0)}
              />
            </div>
            {playing !== null && (
              <Player scenes={scenes} start={playing} onClose={() => setPlaying(null)} />
            )}
            {imageError && (
              <PersistentError
                message={`Scene ${scenes.findIndex((x) => x.id === imageError.sceneId) + 1} image failed: ${imageError.message}`}
                onRetry={() => {
                  const scene = scenesRef.current.find((x) => x.id === imageError.sceneId);
                  if (scene) void makeImage(scene).catch(() => undefined);
                }}
                onDismiss={() => setImageError(null)}
                dismissLabel="Dismiss scene image error"
              />
            )}
            <div className="mt-6 flex flex-col gap-4">
              {scenes.map((s, i) => (
                <div
                  key={s.id}
                  className="grid gap-4 rounded-2xl border bg-card p-4 md:grid-cols-[320px_1fr]"
                >
                  <div className="relative aspect-video overflow-hidden rounded-xl bg-muted">
                    {s.video ? (
                      <video
                        src={s.video}
                        muted
                        loop
                        autoPlay
                        playsInline
                        className="h-full w-full object-cover"
                      />
                    ) : s.image ? (
                      <img
                        src={s.image}
                        alt=""
                        className={`h-full w-full object-cover transition-[filter] ${s.imageFinal ? "blur-0" : "blur-xl"}`}
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-muted-foreground">
                        <ImageIcon className="h-8 w-8" />
                      </div>
                    )}
                    {s.busy && (
                      <div className="absolute inset-0 flex items-center justify-center gap-2 bg-background/60 text-sm">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {s.busy}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        Scene {i + 1}
                        {s.seconds ? ` · ${s.seconds.toFixed(1)}s` : ""}
                      </span>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Remove scene"
                        disabled={autoRunning}
                        onClick={() => {
                          jobs.current.get(s.id)?.abort();
                          replaceScenes(scenesRef.current.filter((x) => x.id !== s.id));
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                    <Textarea
                      value={s.narration}
                      rows={2}
                      onChange={(e) =>
                        patch(s.id, {
                          narration: e.target.value,
                          audio: undefined,
                          seconds: undefined,
                        })
                      }
                      aria-label="Narration"
                      disabled={autoRunning}
                    />
                    <Input
                      value={s.imagePrompt}
                      onChange={(e) => patch(s.id, { imagePrompt: e.target.value })}
                      aria-label="Picture description"
                      disabled={autoRunning}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={autoRunning || !!s.busy}
                        onClick={() => makeVoice(s).catch((e) => toast.error(e.message))}
                      >
                        <Mic className="h-4 w-4" />
                        {s.audio ? "Re-voice" : "Voice"}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={autoRunning || !!s.busy}
                        onClick={() => makeImage(s).catch(() => undefined)}
                      >
                        <ImageIcon className="h-4 w-4" />
                        {s.image ? "New picture" : "Picture"}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={autoRunning || !!s.busy || !s.image}
                        onClick={() => animateScene(s)}
                      >
                        <Film className="h-4 w-4" />
                        {s.jobId ? "Resume animation" : s.video ? "Re-animate" : "Animate"}
                      </Button>
                      {s.busy?.startsWith("Animating") && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => jobs.current.get(s.id)?.abort()}
                        >
                          Pause animation
                        </Button>
                      )}
                      <CostHint
                        kind="video"
                        units={Math.min(10, Math.max(3, Math.ceil(s.seconds ?? 8)))}
                      />
                      {s.audio && <audio src={s.audio} controls className="h-8" />}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <Dialog open={confirmAuto} onOpenChange={setConfirmAuto}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create your finished video</DialogTitle>
              <DialogDescription>
                Vocalis will plan the scenes, create only missing narration and pictures, add your
                captions and brand settings, then download the video and save it to My Library.
              </DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-3 rounded-xl border bg-muted/40 p-4 text-sm">
              <span className="text-muted-foreground">Scenes</span>
              <span className="text-right font-semibold">
                {autoEstimate.scenes === autoEstimate.maxScenes
                  ? autoEstimate.scenes
                  : `${autoEstimate.scenes}–${autoEstimate.maxScenes}`}
                {autoEstimate.exact ? "" : " estimated"}
              </span>
              <span className="text-muted-foreground">Voice</span>
              <span className="text-right font-semibold">
                {isPremiumSelection(voice)
                  ? saved.data?.find((v) => `saved:${v.id}` === voice)?.name ||
                    library.data?.voices?.find((v) => elevenSelection(v.id) === voice)?.name ||
                    "Premium voice"
                  : voice}
              </span>
              <span className="text-muted-foreground">Size</span>
              <span className="text-right font-semibold">{exportOpts.format}</span>
              <span className="text-muted-foreground">
                {autoEstimate.exact ? "Exact remaining cost" : "Estimated cost"}
              </span>
              <span className="text-right font-semibold text-primary">
                {productionCostLabel(autoEstimate)}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              {autoEstimate.exact
                ? "Finished scenes will be reused, so you will not pay for them again."
                : "The scene count can vary after planning. You can stop at any point and resume without replacing finished work."}{" "}
              Paid motion clips are not started automatically; gentle picture motion is included
              during export.
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmAuto(false)}>
                Not yet
              </Button>
              <Button onClick={autoProduce}>
                <Sparkles className="h-4 w-4" /> Start creating
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>
    </div>
  );
}

function Player({
  scenes,
  start,
  onClose,
}: {
  scenes: Scene[];
  start: number;
  onClose: () => void;
}) {
  const [i, setI] = useState(start);
  const audio = useRef<HTMLAudioElement>(null);
  const s = scenes[i];
  useEffect(() => {
    if (!s) onClose();
    else audio.current?.play().catch(() => {});
  }, [i, s, onClose]);
  if (!s) return null;
  return (
    <div className="mt-6 overflow-hidden rounded-2xl border bg-card">
      <div className="relative aspect-video bg-muted">
        {s.video ? (
          <video
            key={s.id}
            src={s.video}
            muted
            loop
            autoPlay
            playsInline
            className="h-full w-full object-cover"
          />
        ) : (
          <img
            key={s.id}
            src={s.image}
            alt=""
            className="h-full w-full animate-[kenburns_var(--d)_linear_forwards] object-cover"
            style={{ ["--d" as string]: `${s.seconds ?? 5}s` }}
          />
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-background/90 to-transparent p-4 text-sm">
          {s.narration}
        </div>
      </div>
      <audio key={s.id} ref={audio} src={s.audio} onEnded={() => setI((x) => x + 1)} autoPlay />
      <div className="flex items-center justify-between p-3 text-sm text-muted-foreground">
        <span>
          Scene {i + 1} of {scenes.length}
        </span>
        <Button size="sm" variant="ghost" onClick={onClose}>
          <Square className="h-4 w-4" />
          Stop
        </Button>
      </div>
    </div>
  );
}
