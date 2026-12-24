import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  Download,
  Languages,
  Layers,
  Library,
  Loader2,
  Mic,
  Save,
  Sparkles,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { RecordStudio } from "@/components/RecordStudio";
import { useAuth } from "@/hooks/useAuth";
import { usePronunciationDictionary } from "@/hooks/usePronunciation";
import { applyPronunciationsDetailed, dictionaryAppliedNote } from "@/lib/pronunciation";
import { useMonthUsage } from "@/hooks/useMonthUsage";
import { supabase } from "@/integrations/supabase/client";
import { DUB_LANGUAGES, languageName, timingReview } from "@/lib/dub";
import {
  activeSegment,
  applyTranslations,
  dubCaptionFile,
  dubSourceBlock,
  dubbingTimelineKey,
  dubbedFileName,
  dubbedLabel,
  dubbedText,
  joinedTranslation,
  nextDubStage,
  revoiceCredits,
  scaledSegments,
  segmentsFromText,
  segmentsFromWords,
  sourceChars,
  transcribeEstimate,
  translateCredits,
  MAX_DUB_CHARS,
  type DubSegment,
  type DubStage,
  type DubVoiceKind,
} from "@/lib/dubbing";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { taggedDownloadUrl } from "@/lib/ai-tag";
import {
  VOICES,
  generateSpeech,
  listVoiceLibrary,
  speakWithLibraryVoice,
  speakWithMyVoice,
  transcribeRecording,
} from "@/lib/studio.functions";
import { translateLines } from "@/lib/voice.functions";
import { errorMessage } from "@/lib/timeline";
import { listVoices } from "@/lib/voices";

/**
 * Dubbing studio: transcribe → translate → revoice, with an exact estimate
 * and an explicit approve tap before each paid stage (or one approve-all
 * with an itemised total). Segment timing is preserved through translation
 * and scaled onto the dub for captions/sync-highlight. No lip-sync is
 * claimed; voice identity is preserved only with your own copied voice.
 */

type SourceFile = { file: File; name: string; seconds: number; url: string };
type VoiceOption = { id: string; name: string; kind: DubVoiceKind };
type LibraryClip = { id: string; voice: string; text: string; storage_path: string };

function probeSeconds(url: string): Promise<number> {
  return new Promise((resolve) => {
    const el = document.createElement("video");
    el.preload = "metadata";
    el.onloadedmetadata = () => resolve(Number.isFinite(el.duration) ? el.duration : 0);
    el.onerror = () => resolve(0);
    el.src = url;
  });
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function DubbingStudio() {
  const { user } = useAuth();
  const usage = useMonthUsage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const runTranscribe = useServerFn(transcribeRecording);
  const runTranslate = useServerFn(translateLines);
  const runStock = useServerFn(generateSpeech);
  const runPremium = useServerFn(speakWithLibraryVoice);
  const runCopied = useServerFn(speakWithMyVoice);
  const loadLibrary = useServerFn(listVoiceLibrary);

  const [tab, setTab] = useState<"paste" | "upload" | "record" | "library">("paste");
  const [pasteText, setPasteText] = useState("");
  const [source, setSource] = useState<SourceFile | null>(null);
  const [segments, setSegments] = useState<DubSegment[]>([]);
  const [stage, setStage] = useState<DubStage>("source");
  const [busy, setBusy] = useState("");
  const [stageError, setStageError] = useState("");
  const [sourceLang, setSourceLang] = useState("auto");
  const [targetLang, setTargetLang] = useState("fr");
  const [voices, setVoices] = useState<VoiceOption[]>(
    VOICES.map((v) => ({ id: `stock:${v}`, name: `${v} (stock)`, kind: "stock" as const })),
  );
  const [voiceId, setVoiceId] = useState("stock:Kore");
  const [approveAll, setApproveAll] = useState(false);
  const [result, setResult] = useState<{ url: string; blob: Blob; seconds: number } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [playT, setPlayT] = useState(0);
  const [libraryClips, setLibraryClips] = useState<LibraryClip[]>([]);
  const [loadingClip, setLoadingClip] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const voice = voices.find((v) => v.id === voiceId) ?? voices[0]!;
  const targetName = languageName(targetLang) ?? targetLang;
  const originalSeconds = source?.seconds ?? segments[segments.length - 1]?.end ?? 0;
  const hasTranscript = segments.length > 0 && segments.some((s) => s.source.trim());
  const hasTranslation = segments.some((s) => s.translation.trim());
  const translationText = joinedTranslation(segments);
  const creditsLeft = user ? usage.left : null;

  const transcribeEst = source ? transcribeEstimate(source.seconds) : null;
  const translateEst = hasTranscript ? translateCredits(sourceChars(segments)) : 0;
  // Before translation exists, price revoice from the source length and say so.
  // The dictionary substitutes server-side, so price the substituted text.
  const dictionary = usePronunciationDictionary();
  const revoicePronounced = applyPronunciationsDetailed(
    hasTranslation ? translationText : segments.map((s) => s.source).join(" "),
    dictionary.entries,
  );
  const revoiceEst = revoiceCredits(voice.kind, revoicePronounced.text);
  const approveAllTotal =
    (source && stage === "source" ? (transcribeEst?.expected ?? 0) : 0) +
    (stage !== "translated" && stage !== "revoiced" ? translateEst : 0) +
    revoiceEst;
  const overBudget = creditsLeft !== null && approveAllTotal > creditsLeft;

  useEffect(() => {
    if (!user) return;
    let live = true;
    void Promise.allSettled([loadLibrary(), listVoices()]).then(([lib, mine]) => {
      if (!live) return;
      const out: VoiceOption[] = VOICES.map((v) => ({
        id: `stock:${v}`,
        name: `${v} (stock)`,
        kind: "stock" as const,
      }));
      if (lib.status === "fulfilled" && lib.value.available)
        out.push(
          ...lib.value.voices.map((v) => ({
            id: `premium:${v.id}`,
            name: `${v.name} (premium)`,
            kind: "premium" as const,
          })),
        );
      if (mine.status === "fulfilled")
        out.push(
          ...mine.value.map((v) => ({
            id: `copied:${v.eleven_voice_id}`,
            name: `${v.name} (your copied voice)`,
            kind: "copied" as const,
          })),
        );
      setVoices(out);
    });
    void supabase
      .from("clips")
      .select("id, voice, text, storage_path")
      .order("created_at", { ascending: false })
      .limit(30)
      .then(({ data }) => {
        if (live && data) setLibraryClips(data);
      });
    return () => {
      live = false;
    };
  }, [user, loadLibrary]);

  function refreshUsage() {
    void queryClient.invalidateQueries({ queryKey: ["usage", "month", user?.id] });
  }

  function resetResult() {
    setResult(null);
    setSavedPath(null);
    setPlayT(0);
  }

  async function acceptFile(file: File, name: string) {
    const url = URL.createObjectURL(file);
    const seconds = await probeSeconds(url);
    const problem = dubSourceBlock({ seconds, bytes: file.size, type: file.type });
    setSource({ file, name, seconds, url });
    setSegments([]);
    setStage("source");
    setStageError("");
    resetResult();
    if (problem) toast.error(problem);
  }

  async function pickLibraryClip(clip: LibraryClip) {
    setLoadingClip(clip.id);
    try {
      const { data, error } = await supabase.storage
        .from("clips")
        .createSignedUrl(clip.storage_path, 600);
      if (error || !data) throw new Error("Couldn't load that clip.");
      const blob = await (await fetch(data.signedUrl)).blob();
      const ext = clip.storage_path.split(".").pop() || "mp3";
      const name = (clip.text || clip.voice || "Library clip").slice(0, 60);
      await acceptFile(
        new File([blob], `${name}.${ext}`, { type: blob.type || "audio/mpeg" }),
        name,
      );
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't load that clip."));
    } finally {
      setLoadingClip(null);
    }
  }

  function usePastedText() {
    const text = pasteText.trim().slice(0, MAX_DUB_CHARS);
    if (!text) {
      toast.error("Paste a transcript first.");
      return;
    }
    setSource(null);
    setSegments(segmentsFromText(text));
    setStage("transcribed");
    setStageError("");
    resetResult();
    toast.success("Transcript ready — no transcription charge. Now translate it.");
  }

  async function doTranscribe(): Promise<DubSegment[] | null> {
    if (!user || !source) return null;
    setBusy("Transcribing…");
    setStageError("");
    try {
      const fd = new FormData();
      fd.append("file", source.file, source.file.name);
      fd.append("seconds", String(Math.round(source.seconds)));
      const out = await runTranscribe({ data: fd });
      const segs = out.words?.length
        ? segmentsFromWords(out.words)
        : segmentsFromText(out.text, source.seconds);
      if (!segs.length) throw new Error("No speech was found in that recording.");
      setSegments(segs);
      setStage((s) => nextDubStage(s, "transcribe"));
      refreshUsage();
      toast.success(`Transcribed into ${segs.length} segment${segs.length === 1 ? "" : "s"}.`);
      return segs;
    } catch (e) {
      const msg = errorMessage(e, "Transcription failed.");
      setStageError(msg);
      toast.error(msg);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function doTranslate(current: DubSegment[]): Promise<DubSegment[] | null> {
    if (!user || !current.length) return null;
    setBusy("Translating…");
    setStageError("");
    try {
      const out = await runTranslate({
        data: { lines: current.map((s) => s.source), language: targetLang },
      });
      const segs = applyTranslations(current, out.lines);
      setSegments(segs);
      setStage((s) => nextDubStage(s === "source" ? "transcribed" : s, "translate"));
      resetResult();
      refreshUsage();
      toast.success(`Translated into ${targetName} — review it before revoicing.`);
      return segs;
    } catch (e) {
      const msg = errorMessage(e, "Translation failed.");
      setStageError(msg);
      toast.error(msg);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function doRevoice(current: DubSegment[]): Promise<boolean> {
    if (!user) return false;
    const text = joinedTranslation(current);
    if (!text) {
      toast.error("Translate first, then revoice.");
      return false;
    }
    setBusy("Revoicing…");
    setStageError("");
    try {
      const rawId = voice.id.split(":").slice(1).join(":");
      const out =
        voice.kind === "stock"
          ? await runStock({ data: { text, voice: rawId } })
          : voice.kind === "premium"
            ? await runPremium({ data: { text, voiceId: rawId } })
            : await runCopied({ data: { text, voiceId: rawId } });
      const blob = await (await fetch(`data:${out.mime};base64,${out.audio}`)).blob();
      const url = URL.createObjectURL(blob);
      const seconds = await probeSeconds(url);
      setResult({ url, blob, seconds });
      setSavedPath(null);
      setStage((s) => nextDubStage(s, "revoice"));
      refreshUsage();
      toast.success(`Dubbed into ${targetName} (AI-generated).`);
      return true;
    } catch (e) {
      const msg = errorMessage(e, "Revoicing failed.");
      setStageError(msg);
      toast.error(msg);
      return false;
    } finally {
      setBusy("");
    }
  }

  async function runApproveAll() {
    if (!user || busy || overBudget) return;
    let current = segments;
    if (source && stage === "source") {
      const segs = await doTranscribe();
      if (!segs) return;
      current = segs;
    }
    if (!current.some((s) => s.translation.trim())) {
      const segs = await doTranslate(current);
      if (!segs) return;
      current = segs;
    }
    await doRevoice(current);
  }

  const displaySegments =
    result && originalSeconds > 0
      ? scaledSegments(segments, originalSeconds, result.seconds)
      : segments;
  const active = result ? activeSegment(displaySegments, playT) : -1;
  const review =
    result && originalSeconds > 0 ? timingReview(originalSeconds, result.seconds) : null;

  async function saveToLibrary(): Promise<string | null> {
    if (!result) return null;
    if (savedPath) return savedPath;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the dubbed audio."));
        reader.readAsDataURL(result.blob);
      });
      const saved = await saveClip({
        dataUrl,
        voice: dubbedLabel(targetName, voice.name.replace(/ \(.*\)$/, "")),
        text: dubbedText(targetName, translationText),
      });
      setSavedPath(saved.path);
      toast.success("Saved to My Library (labelled AI-generated).");
      return saved.path;
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't save to My Library."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendToTimeline() {
    if (!user || !result) return;
    const path = await saveToLibrary();
    if (!path) return;
    sessionStorage.setItem(
      dubbingTimelineKey(user.id),
      JSON.stringify({
        title: dubbedLabel(targetName, voice.name.replace(/ \(.*\)$/, "")),
        path,
        seconds: Math.max(0.5, result.seconds),
        text: translationText,
        captions: displaySegments
          .filter((s) => s.translation.trim())
          .map((s) => ({ start: s.start, end: s.end, text: s.translation.trim() })),
      }),
    );
    void navigate({ to: "/timeline" });
  }

  function downloadCaptions(format: "srt" | "vtt") {
    const blob = new Blob([dubCaptionFile(displaySegments, format)], { type: "text/plain" });
    download(URL.createObjectURL(blob), `vocalis-dub-${targetLang}.${format}`);
  }

  const stageBadge = (done: boolean, label: string) => (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${done ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"}`}
    >
      {label}
    </span>
  );

  return (
    <div className="grid gap-5">
      <section className="rounded-2xl border bg-card p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-lg font-bold">1 · Source</h2>
          {stageBadge(hasTranscript, hasTranscript ? "Transcript ready" : "Needs transcript")}
          {stageBadge(hasTranslation, hasTranslation ? "Translated" : "Not translated")}
          {stageBadge(!!result, result ? "Dubbed" : "Not dubbed")}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Upload or record a performance (up to 15 minutes, 25 MB), pick a Library clip, or paste a
          transcript to skip transcription. Segment timing is kept through the dub — lip-sync is not
          claimed, and your voice identity carries over only with your own copied voice.
        </p>
        <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Dubbing source">
          {(
            [
              ["paste", Languages, "Paste transcript"],
              ["upload", Upload, "Upload"],
              ["record", Mic, "Record"],
              ["library", Library, "My Library"],
            ] as const
          ).map(([id, Icon, label]) => (
            <Button
              key={id}
              variant={tab === id ? "default" : "outline"}
              size="sm"
              onClick={() => setTab(id)}
            >
              <Icon className="h-4 w-4" /> {label}
            </Button>
          ))}
        </div>

        {tab === "paste" && (
          <div className="mt-4 grid gap-2">
            <Textarea
              aria-label="Transcript to dub"
              rows={4}
              placeholder="Paste the transcript here — one or two sentences is plenty to try it."
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
            />
            <Button variant="outline" onClick={usePastedText} disabled={!pasteText.trim()}>
              Use this transcript (free — no transcription)
            </Button>
          </div>
        )}
        {tab === "upload" && (
          <div className="mt-4">
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,video/*"
              className="hidden"
              aria-label="Upload audio or video to dub"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void acceptFile(f, f.name);
              }}
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <Upload className="h-4 w-4" /> Choose audio or video
            </Button>
          </div>
        )}
        {tab === "record" && (
          <div className="mt-4">
            <RecordStudio
              signedIn={!!user}
              useLabel="Use this recording"
              onUse={(file) => void acceptFile(file, "My recording")}
            />
          </div>
        )}
        {tab === "library" && (
          <div className="mt-4 grid max-h-64 gap-1 overflow-y-auto">
            {!user && (
              <p className="text-sm text-muted-foreground">Sign in to pick a Library clip.</p>
            )}
            {user && !libraryClips.length && (
              <p className="text-sm text-muted-foreground">No clips in My Library yet.</p>
            )}
            {libraryClips.map((clip) => (
              <Button
                key={clip.id}
                variant="outline"
                size="sm"
                className="justify-start"
                disabled={loadingClip === clip.id}
                onClick={() => void pickLibraryClip(clip)}
              >
                {loadingClip === clip.id && <Loader2 className="h-4 w-4 animate-spin" />}
                <span className="truncate">
                  {clip.voice} — {(clip.text || "").slice(0, 60)}
                </span>
              </Button>
            ))}
          </div>
        )}

        {source && (
          <div className="mt-4 grid gap-2 rounded-xl bg-muted p-3">
            <p className="text-sm font-medium">
              {source.name} · {fmt(source.seconds)}
            </p>
            <audio controls src={source.url} className="w-full" aria-label="Original recording" />
            {transcribeEst && stage === "source" && (
              <>
                <p className="text-xs text-muted-foreground">
                  Transcribe estimate: {transcribeEst.expected} credits (transcription{" "}
                  {transcribeEst.base} + word timing; worst case {transcribeEst.worst} if the timing
                  fallback also runs). Nothing spends until you approve.
                </p>
                <Button
                  onClick={() => void doTranscribe()}
                  disabled={
                    !user || !!busy || (creditsLeft !== null && transcribeEst.worst > creditsLeft)
                  }
                >
                  {busy === "Transcribing…" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  Approve &amp; transcribe — {transcribeEst.expected} credits
                </Button>
                {!user && (
                  <p className="text-xs text-muted-foreground">Sign in to run paid stages.</p>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {hasTranscript && (
        <section className="rounded-2xl border bg-card p-5">
          <h2 className="font-display text-lg font-bold">2 · Translate &amp; review</h2>
          <div className="mt-3 grid min-w-0 gap-2 sm:grid-cols-3">
            <label className="grid min-w-0 gap-1 text-xs font-semibold">
              From
              <select
                value={sourceLang}
                onChange={(e) => setSourceLang(e.target.value)}
                className="h-9 w-full min-w-0 max-w-full truncate rounded-md border bg-background px-2 text-sm"
                aria-label="Source language"
              >
                <option value="auto">Detect automatically</option>
                {DUB_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-semibold">
              Into
              <select
                value={targetLang}
                onChange={(e) => {
                  setTargetLang(e.target.value);
                  setSegments((segs) => segs.map((s) => ({ ...s, translation: "" })));
                  setStage((s) => (s === "source" ? s : "transcribed"));
                  resetResult();
                }}
                className="h-9 w-full min-w-0 max-w-full truncate rounded-md border bg-background px-2 text-sm"
                aria-label="Target language"
              >
                {DUB_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-semibold">
              Voice
              <select
                value={voiceId}
                onChange={(e) => setVoiceId(e.target.value)}
                className="h-9 w-full min-w-0 max-w-full truncate rounded-md border bg-background px-2 text-sm"
                aria-label="Dub voice"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Languages: {DUB_LANGUAGES.map((l) => l.name).join(", ")}. Stock, premium and copied
            voices all speak them; only your copied voice keeps your identity. Emotion tags like
            [whispers] in the translation are honoured and never charged.
          </p>

          <div className="mt-4 grid gap-2">
            {segments.map((seg, i) => (
              <div
                key={seg.id}
                className={`grid gap-2 rounded-xl border p-3 sm:grid-cols-2 ${active === i ? "border-primary bg-primary/5" : ""}`}
              >
                <label className="grid min-w-0 gap-1 text-xs font-semibold">
                  {fmt(seg.start)}–{fmt(seg.end)} · original
                  <Textarea
                    aria-label={`Original segment ${i + 1}`}
                    rows={2}
                    value={seg.source}
                    disabled={!!busy}
                    onChange={(e) => {
                      setSegments((segs) =>
                        segs.map((s) => (s.id === seg.id ? { ...s, source: e.target.value } : s)),
                      );
                      setStage((s) => nextDubStage(s, "edit-source"));
                    }}
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-xs font-semibold">
                  {targetName}
                  <Textarea
                    aria-label={`Translated segment ${i + 1}`}
                    rows={2}
                    value={seg.translation}
                    placeholder="Translation appears here — edit freely."
                    disabled={!!busy}
                    onChange={(e) => {
                      setSegments((segs) =>
                        segs.map((s) =>
                          s.id === seg.id ? { ...s, translation: e.target.value } : s,
                        ),
                      );
                      setStage((s) => nextDubStage(s, "edit-translation"));
                      resetResult();
                    }}
                  />
                </label>
              </div>
            ))}
          </div>

          {stageError && (
            <p role="alert" className="mt-3 flex items-center gap-2 text-sm text-destructive">
              <AlertTriangle className="h-4 w-4" /> {stageError} Completed stages are kept — fix and
              retry only the failed stage.
            </p>
          )}

          <div className="mt-4 flex items-center gap-2">
            <Checkbox
              id="dub-approve-all" aria-label="Approve all remaining stages in one go"
              checked={approveAll}
              onCheckedChange={(v) => setApproveAll(v === true)}
            />
            <label htmlFor="dub-approve-all" className="text-sm">
              Approve all remaining stages in one go (itemised below)
            </label>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Estimates: translate {translateEst} credit{translateEst === 1 ? "" : "s"} (
            {sourceChars(segments).toLocaleString()} chars) · revoice {revoiceEst} credit
            {revoiceEst === 1 ? "" : "s"}
            {hasTranslation ? "" : " (priced from source length until translated)"}
            {revoicePronounced.count > 0 &&
              ` · ${dictionaryAppliedNote(revoicePronounced).toLowerCase()}`}
            {creditsLeft !== null && ` · you have ${creditsLeft.toLocaleString()} credits left`}
            {overBudget && " — not enough credits for the remaining stages."}
          </p>

          {approveAll ? (
            <Button
              className="mt-3 w-full"
              disabled={!user || !!busy || overBudget}
              onClick={() => void runApproveAll()}
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Languages className="h-4 w-4" />
              )}
              {busy || `Approve all — about ${approveAllTotal} credits`}
            </Button>
          ) : (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <Button
                variant="outline"
                disabled={!user || !!busy}
                onClick={() => void doTranslate(segments)}
              >
                {busy === "Translating…" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Languages className="h-4 w-4" />
                )}
                Approve &amp; translate — {translateEst} credit{translateEst === 1 ? "" : "s"}
              </Button>
              <Button
                disabled={!user || !!busy || !hasTranslation}
                onClick={() => void doRevoice(segments)}
              >
                {busy === "Revoicing…" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                Approve &amp; revoice — {revoiceEst} credit{revoiceEst === 1 ? "" : "s"}
              </Button>
            </div>
          )}
          {!user && (
            <p className="mt-2 text-xs text-muted-foreground">
              Signed out you can set everything up and see exact estimates — sign in to run the paid
              stages.
            </p>
          )}
        </section>
      )}

      {result && (
        <section className="rounded-2xl border bg-card p-5">
          <h2 className="font-display text-lg font-bold">
            3 · Your {targetName} dub (AI-generated)
          </h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {source && (
              <label className="grid min-w-0 gap-1 text-xs font-semibold">
                Original · {fmt(source.seconds)}
                <audio controls src={source.url} className="w-full" aria-label="Original" />
              </label>
            )}
            <label className="grid min-w-0 gap-1 text-xs font-semibold">
              Dubbed · {fmt(result.seconds)}
              <audio
                controls
                src={result.url}
                className="w-full"
                aria-label="Dubbed audio"
                onTimeUpdate={(e) => setPlayT(e.currentTarget.currentTime)}
              />
            </label>
          </div>
          {review && (
            <p className="mt-2 text-xs text-muted-foreground">
              Timing{" "}
              {review.fit === "fits" ? "fits" : review.fit === "long" ? "runs long" : "runs short"}:
              original {originalSeconds.toFixed(1)}s, dub {result.seconds.toFixed(1)}s (
              {review.percent}%). Captions scale to the dub; segment timing is approximate.
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void saveToLibrary()} disabled={saving || !!savedPath}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {savedPath ? "Saved to Library" : "Save to Library"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={async () =>
                download(
                  await taggedDownloadUrl(result.url),
                  dubbedFileName(targetLang, result.blob.type.includes("mpeg") ? "mp3" : "wav"),
                )
              }
            >
              <Download className="h-4 w-4" /> Download dub
            </Button>
            <Button size="sm" variant="outline" onClick={() => downloadCaptions("srt")}>
              <Download className="h-4 w-4" /> SRT captions
            </Button>
            <Button size="sm" variant="outline" onClick={() => downloadCaptions("vtt")}>
              <Download className="h-4 w-4" /> VTT captions
            </Button>
            <Button size="sm" variant="outline" onClick={() => void sendToTimeline()}>
              <Layers className="h-4 w-4" /> Send to Timeline
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Send to Timeline lands the dub on the Voice track with translated captions ready for
            Karaoke/Bold Pop styling.
          </p>
        </section>
      )}
    </div>
  );
}
