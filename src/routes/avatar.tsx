import { CostHint } from "@/components/CostHint";
import { publicSeoHead } from "@/lib/seo";
import { estimateSpeechSeconds } from "@/lib/costs";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Play, Pause, Download, Loader2, Upload, Save, X, AudioLines } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { AISignIn } from "@/components/AISignIn";
import { PronunciationHints } from "@/components/PronunciationHints";
import { FaceEditor } from "@/components/FaceEditor";
import { PhotoFaceEditor } from "@/components/PhotoFaceEditor";
import { PersistentError } from "@/components/PersistentError";
import { AvatarPerformanceEditor } from "@/components/AvatarPerformanceEditor";
import { DEFAULT_PERFORMANCE, parsePerformance, type AvatarPerformance } from "@/lib/avatar-performance";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  generateSpeech,
  speakWithLibraryVoice,
  speakWithMyVoice,
  transcribeRecording,
  VOICES,
} from "@/lib/studio.functions";
import { alignTranscriptWords } from "@/lib/patch";
import type { Word } from "@/lib/audio";
import { audioExtension } from "@/lib/studio-validation";
import { listVoices } from "@/lib/voices";
import { elevenIdOf, elevenSelection, isElevenSelection, isPremiumSelection } from "@/lib/voice-library";
import { useVoiceLibrary } from "@/components/VoiceLibrary";
import { useAuth } from "@/hooks/useAuth";
import { drawAvatar, splitNarration, decodeNarration, exportAvatar } from "@/lib/avatar";
import {
  DEFAULT_FACE,
  DEFAULT_PHOTO_FACE,
  parseFace,
  parsePhotoFace,
  type AvatarFace,
  type PhotoFaceSettings,
} from "@/lib/face";
import { mouthShapeAt, visemeFrameAt, visemeTimeline, VISEME_SHAPES } from "@/lib/viseme";
import { supabase } from "@/integrations/supabase/client";
export const Route = createFileRoute("/avatar")({
  head: () => publicSeoHead({ title: "Talking Avatar Studio — Vocalis by Verolane", description: "Design a talking face and sync narration in Vocalis by Verolane.", path: "/avatar" }),
  component: Avatar,
});
function Avatar() {
  const { user } = useAuth(),
    speak = useServerFn(generateSpeech),
    mine = useServerFn(speakWithMyVoice),
    speakLibrary = useServerFn(speakWithLibraryVoice),
    transcribe = useServerFn(transcribeRecording);
  const voices = useQuery({ queryKey: ["voices"], queryFn: listVoices, enabled: !!user });
  const library = useVoiceLibrary(!!user);
  const [text, setText] = useState(""),
    [voice, setVoice] = useState("Kore"),
    [mode, setMode] = useState<"animated" | "photo">("animated"),
    [face, setFace] = useState<AvatarFace>({ ...DEFAULT_FACE }),
    [photoSettings, setPhotoSettings] = useState<PhotoFaceSettings>({ ...DEFAULT_PHOTO_FACE }),
    [photo, setPhoto] = useState<{ image: HTMLImageElement; name: string } | null>(null),
    [editorsReady, setEditorsReady] = useState(false),
    [portrait, setPortrait] = useState(false);
  const [performance, setPerformance] = useState<AvatarPerformance>({ ...DEFAULT_PERFORMANCE, cues: [] });
  // Portrait problems stay on screen until dismissed or a good file loads.
  const [portraitError, setPortraitError] = useState<string | null>(null);
  const [previewTime, setPreviewTime] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null),
    [rawWords, setRawWords] = useState<Word[]>([]),
    [currentViseme, setCurrentViseme] = useState("rest"),
    [playing, setPlaying] = useState(false),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState(""),
    [result, setResult] = useState(""),
    [mime, setMime] = useState("");
  const words = useMemo(
    () =>
      buffer && text.trim() && rawWords.length
        ? alignTranscriptWords(text, rawWords, buffer.duration)
        : rawWords,
    [buffer, rawWords, text],
  );
  const frames = useMemo(() => visemeTimeline(words), [words]);
  const canvas = useRef<HTMLCanvasElement>(null),
    input = useRef<HTMLInputElement>(null),
    photoInput = useRef<HTMLInputElement>(null),
    playback = useRef<{ ctx: AudioContext; source: AudioBufferSourceNode; start: number } | null>(
      null,
    ),
    abort = useRef<AbortController | null>(null);
  const resultRef = useRef("");
  useEffect(() => {
    setFace(parseFace(localStorage.getItem("vocalis.avatar-face.v1")));
    setPhotoSettings(parsePhotoFace(localStorage.getItem("vocalis.photo-face.v1")));
    setPerformance(parsePerformance(localStorage.getItem("vocalis.avatar-performance.v1")));
    setEditorsReady(true);
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(preference.matches);
    update();
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!editorsReady) return;
    localStorage.setItem("vocalis.avatar-face.v1", JSON.stringify(face));
    localStorage.setItem("vocalis.photo-face.v1", JSON.stringify(photoSettings));
    localStorage.setItem("vocalis.avatar-performance.v1", JSON.stringify(performance));
  }, [editorsReady, face, photoSettings, performance]);
  function stop() {
    const p = playback.current;
    playback.current = null;
    if (p) {
      setPreviewTime(Math.max(0, p.ctx.currentTime - p.start));
      try {
        p.source.stop();
      } catch {
        /* ended */
      }
      void p.ctx.close();
    }
    setPlaying(false);
  }
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    let frame = 0;
    const renderPhoto = mode === "photo" && photo ? { image: photo.image, settings: photoSettings } : undefined;
    const tick = () => {
      const p = playback.current,
        t = p ? Math.max(0, p.ctx.currentTime - p.start) : previewTime;
      drawAvatar(
        ctx,
        c.width,
        c.height,
        face,
        buffer ? mouthShapeAt(frames, t) : { ...VISEME_SHAPES.rest },
        t,
        renderPhoto,
        performance,
        reducedMotion,
      );
      const active = buffer ? visemeFrameAt(frames, t) : null;
      const label = active?.viseme ?? "rest";
      setCurrentViseme((previous) => (previous === label ? previous : label));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [buffer, frames, face, mode, photo, photoSettings, portrait, previewTime, performance, reducedMotion]);
  useEffect(
    () => () => {
      abort.current?.abort();
      const p = playback.current;
      if (p) void p.ctx.close();
      if (resultRef.current) URL.revokeObjectURL(resultRef.current);
    },
    [],
  );
  function clearResult() {
    if (resultRef.current) URL.revokeObjectURL(resultRef.current);
    resultRef.current = "";
    setResult("");
  }
  async function alignAudio(url: string, mime: string, offset = 0, duration?: number) {
    const seconds = duration ?? (await decodeNarration([url])).duration;
    const blob = await (await fetch(url)).blob();
    const fd = new FormData();
    fd.append("file", new File([blob], `avatar-narration.${audioExtension(mime)}`, { type: mime }));
    fd.append("seconds", String(seconds));
    const aligned = await transcribe({ data: fd });
    if (!aligned.words.length)
      throw new Error("Word timings unavailable, so the mouth shapes can't match this audio yet.");
    return {
      text: aligned.text,
      duration: seconds,
      words: aligned.words.map((word) => ({ ...word, s: word.s + offset, e: word.e + offset })),
    };
  }
  async function narrate() {
    if (!user) return;
    stop();
    setPreviewTime(0);
    clearResult();
    setBusy(true);
    setRawWords([]);
    try {
      const parts = splitNarration(text),
        urls: string[] = [],
        timed: Word[] = [],
        saved = voices.data?.find((v) => voice === `saved:${v.id}`);
      let offset = 0;
      for (let i = 0; i < parts.length; i++) {
        setStatus(`Generating narration ${i + 1} of ${parts.length}…`);
        const part = parts[i];
        if (!part) continue;
        const r = saved
          ? await mine({ data: { text: part, voiceId: saved.eleven_voice_id } })
          : isElevenSelection(voice)
            ? await speakLibrary({ data: { text: part, voiceId: elevenIdOf(voice)! } })
            : await speak({ data: { text: part, voice } });
        const url = `data:${r.mime};base64,${r.audio}`;
        urls.push(url);
        setStatus(`Matching mouth shapes ${i + 1} of ${parts.length}…`);
        const aligned = await alignAudio(url, r.mime, offset);
        timed.push(...aligned.words);
        offset += aligned.duration;
      }
      setStatus("Preparing phoneme lip-sync…");
      const combined = await decodeNarration(urls);
      setRawWords(timed);
      setBuffer(combined);
      toast.success("Narration and lip-sync ready");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Narration failed.");
    } finally {
      setBusy(false);
      setStatus("");
    }
  }
  async function upload(file: File) {
    if (!user) {
      toast.error("Sign in to match mouth shapes to your narration.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      toast.error("Narration must be under 25 MB.");
      return;
    }
    stop();
    clearResult();
    setBusy(true);
    setRawWords([]);
    setStatus("Opening narration…");
    setPreviewTime(0);
    const url = URL.createObjectURL(file);
    try {
      const decoded = await decodeNarration([url]);
      setStatus("Matching mouth shapes to your recording…");
      const aligned = await alignAudio(url, file.type, 0, decoded.duration);
      setRawWords(aligned.words);
      setBuffer(decoded);
      if (!text.trim()) setText(aligned.text);
      toast.success("Narration and lip-sync ready");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open audio.");
    } finally {
      URL.revokeObjectURL(url);
      setBusy(false);
      setStatus("");
    }
  }
  function uploadPortrait(file: File) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setPortraitError("Choose a PNG, JPEG or WebP portrait.");
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setPortraitError("Portraits must be under 12 MB.");
      return;
    }
    setPortraitError(null);
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      setPhoto({ image, name: file.name });
      setMode("photo");
      clearResult();
      toast.success("Portrait ready — place the mouth over the lips.");
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setPortraitError("Could not open that portrait. Try a different PNG, JPEG or WebP file.");
    };
    image.src = url;
  }
  async function play() {
    if (playing) {
      stop();
      return;
    }
    if (!buffer) return;
    try {
      const ctx = new AudioContext();
      await ctx.resume();
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const offset = previewTime < buffer.duration ? previewTime : 0;
      playback.current = { ctx, source, start: ctx.currentTime - offset };
      source.onended = () => stop();
      source.start(0, offset);
      setPlaying(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Preview failed.");
    }
  }
  async function render() {
    const c = canvas.current;
    if (!c || !buffer) return;
    stop();
    clearResult();
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const blob = await exportAvatar(
        buffer,
        frames,
        face,
        portrait,
        (percent) => setStatus(`Creating video… ${Math.round(percent)}%`),
        controller.signal,
        mode === "photo" && photo ? { image: photo.image, settings: photoSettings } : undefined,
        performance,
        reducedMotion,
      );
      const url = URL.createObjectURL(blob);
      resultRef.current = url;
      setResult(url);
      setMime(blob.type);
      toast.success("Video ready");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Video export failed.");
    } finally {
      setBusy(false);
      setStatus("");
      abort.current = null;
    }
  }
  async function save() {
    if (!user || !result) return;
    setBusy(true);
    setStatus("Saving video…");
    try {
      const blob = await (await fetch(result)).blob();
      const path = `${user.id}/avatars/${crypto.randomUUID()}.${mime.includes("mp4") ? "mp4" : "webm"}`;
      const up = await supabase.storage
        .from("clips")
        .upload(path, blob, { contentType: blob.type });
      if (up.error) throw up.error;
      const { error } = await supabase.from("media").insert({
        kind: "video",
        prompt: `Talking face: ${text || "Uploaded narration"}`.slice(0, 2000),
        storage_path: path,
      });
      if (error) {
        await supabase.storage.from("clips").remove([path]);
        throw error;
      }
      toast.success("Video saved to My Library");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save video.");
    } finally {
      setBusy(false);
      setStatus("");
    }
  }
  return (
    <div className="min-h-screen bg-background bg-glow">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-6 pb-16">
        <h1 className="font-display text-4xl font-bold">Talking face studio</h1>
        <p className="mt-2 text-muted-foreground">
          Design an animated face or upload a portrait · Phoneme-matched lip-sync.
        </p>
        {!user && <AISignIn />}
        <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_360px]">
          <div className="min-w-0">
            <canvas
              ref={canvas}
              width={portrait ? 720 : 1280}
              height={portrait ? 1280 : 720}
              aria-label={mode === "photo" ? "Talking portrait preview" : "Talking avatar preview"}
              className={`mx-auto w-full bg-background ${portrait ? "aspect-[9/16] max-w-80" : "aspect-video"}`}
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted px-4 py-3 text-sm">
              <span className="font-semibold text-primary">Phoneme lip-sync</span>
              <span className="text-muted-foreground">
                {frames.length
                  ? `${words.length} timed words · ${frames.length} mouth shapes`
                  : "Generate or upload narration to align the mouth"}
              </span>
              <span aria-live="polite" className="min-w-24 text-right font-mono text-xs uppercase">
                {currentViseme === "rest" ? "Lips closed" : currentViseme.replace("-", " ")}
              </span>
            </div>
            <label className="mt-4 block text-sm">
              Preview at <output className="float-right font-mono text-muted-foreground">{previewTime.toFixed(1)} s</output>
              <input type="range" aria-label="Preview time" min={0} max={buffer?.duration ?? Math.max(10, ...performance.cues.map((c) => c.time + 1.2))}
                step={0.05} value={previewTime} disabled={playing || busy} className="mt-2 w-full accent-primary"
                onChange={(e) => setPreviewTime(Number(e.target.value))} />
            </label>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button variant="outline" disabled={!buffer || !frames.length || busy} onClick={play}>
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {playing ? "Pause" : "Preview"}
              </Button>
              <span className="text-sm text-muted-foreground">
                {buffer ? `${buffer.duration.toFixed(1)} s narration` : "No narration yet"}
              </span>
              <Button
                className="ml-auto"
                disabled={!buffer || !frames.length || busy}
                onClick={render}
              >
                <Download className="h-4 w-4" />
                Create video
              </Button>
            </div>
            {status && (
              <div role="status" className="mt-4 flex items-center gap-2 text-sm text-primary">
                <Loader2 className="h-4 w-4 animate-spin" />
                {status}
                {abort.current && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Cancel export"
                    onClick={() => abort.current?.abort()}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
            )}
            {result && (
              <div className="mt-6">
                <video
                  controls
                  src={result}
                  aria-label="Created avatar video"
                  className="max-h-96 w-full"
                />
                <div className="mt-3 flex gap-3">
                  <Button asChild>
                    <a
                      href={result}
                      download={`vocalis-avatar.${mime.includes("mp4") ? "mp4" : "webm"}`}
                    >
                      <Download className="h-4 w-4" />
                      Download video
                    </a>
                  </Button>
                  <Button variant="outline" disabled={!user || busy} onClick={save}>
                    <Save className="h-4 w-4" />
                    Save to library
                  </Button>
                </div>
              </div>
            )}
          </div>
          <aside className="min-w-0 space-y-6">
            <div>
              <h2 className="mb-3 font-display text-lg font-bold">Face type</h2>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant={mode === "animated" ? "default" : "outline"}
                  disabled={busy}
                  onClick={() => {
                    setMode("animated");
                    clearResult();
                  }}
                >
                  Animated
                </Button>
                <Button
                  variant={mode === "photo" ? "default" : "outline"}
                  disabled={busy}
                  onClick={() => {
                    setMode("photo");
                    clearResult();
                  }}
                >
                  Photo portrait
                </Button>
              </div>
            </div>
            {portraitError && (
              <PersistentError
                message={portraitError}
                onRetry={() => photoInput.current?.click()}
                retryLabel="Choose another portrait"
                onDismiss={() => setPortraitError(null)}
                dismissLabel="Dismiss portrait error"
              />
            )}
            {mode === "animated" ? (
              <FaceEditor
                face={face}
                disabled={busy}
                onChange={(next) => {
                  setFace(next);
                  clearResult();
                }}
              />
            ) : (
              <PhotoFaceEditor
                face={face}
                settings={photoSettings}
                hasPhoto={!!photo}
                photoName={photo?.name ?? ""}
                disabled={busy}
                onFaceChange={(next) => {
                  setFace(next);
                  clearResult();
                }}
                onChange={(next) => {
                  setPhotoSettings(next);
                  clearResult();
                }}
                onUpload={() => photoInput.current?.click()}
                onClear={() => {
                  setPhoto(null);
                  clearResult();
                }}
              />
            )}
            <AvatarPerformanceEditor value={performance} duration={buffer?.duration ?? 0} time={previewTime}
              disabled={busy} photo={mode === "photo"} onChange={(next) => { setPerformance(next); clearResult(); }} />
            <input
              ref={photoInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              aria-label="Upload face portrait"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) uploadPortrait(file);
                event.target.value = "";
              }}
            />
            <div>
              <h2 className="mb-3 font-display text-lg font-bold">Video size</h2>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={!portrait ? "default" : "outline"}
                  disabled={busy}
                  onClick={() => {
                    setPortrait(false);
                    clearResult();
                  }}
                >
                  YouTube · 16:9
                </Button>
                <Button
                  size="sm"
                  variant={portrait ? "default" : "outline"}
                  disabled={busy}
                  onClick={() => {
                    setPortrait(true);
                    clearResult();
                  }}
                >
                  Shorts · 9:16
                </Button>
              </div>
            </div>
            <div>
              <label className="font-display text-lg font-bold" htmlFor="avatar-script">
                Script
              </label>
              <Textarea
                id="avatar-script"
                aria-label="Avatar script"
                className="mt-3 min-h-52"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  clearResult();
                }}
                placeholder="Paste your video script…"
                disabled={busy}
              />
              <PronunciationHints text={text} />
            </div>
            <div>
              <label className="text-sm font-semibold">Voice</label>
              <Select value={voice} onValueChange={setVoice} disabled={busy}>
                <SelectTrigger className="mt-2" aria-label="Avatar voice">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VOICES.map((v) => (
                    <SelectItem key={v} value={v}>
                      {v}
                    </SelectItem>
                  ))}
                  {voices.data?.map((v) => (
                    <SelectItem key={v.id} value={`saved:${v.id}`}>
                      {v.name} (your voice)
                    </SelectItem>
                  ))}
                  {library.data?.voices?.map((v) => (
                    <SelectItem key={v.id} value={elevenSelection(v.id)}>
                      {v.name} (premium)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button className="w-full" disabled={!text.trim() || !user || busy} onClick={narrate}>
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <AudioLines className="h-4 w-4" />
              )}
              Generate & lip-sync
            </Button>
            <div className="text-center text-xs text-muted-foreground">
              <CostHint kind={isPremiumSelection(voice) ? "cloned_tts" : "tts"} units={splitNarration(text).map((p) => p.length)} /> +{" "}
              <CostHint kind="transcription" units={splitNarration(text).map((p) => estimateSpeechSeconds(p.length))} times={3} /> for lip-sync timing
            </div>
            <input
              ref={input}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
                e.target.value = "";
              }}
            />
            <Button
              variant="outline"
              className="w-full"
              disabled={busy || !user}
              onClick={() => input.current?.click()}
            >
              <Upload className="h-4 w-4" />
              Upload & lip-sync narration
            </Button>
          </aside>
        </div>
      </main>
    </div>
  );
}
