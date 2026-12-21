import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Copy, Download, ListVideo, Play, Save, Square } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { buildZip } from "@/lib/batch";
import {
  DEFAULT_CHAPTER_SETTINGS,
  MAX_CHAPTERS,
  chapterFileNames,
  chaptersZipName,
  defaultChapterTitle,
  detectChapters,
  formatChapterTime,
  publishChaptersKey,
  sliceChapter,
  youtubeChapterWarnings,
  youtubeChaptersText,
  type ChapterSettings,
} from "@/lib/chapters";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Chapter splitter panel (Studio Sound page) — find chapter breaks at
 * a long recording's long pauses, split it into numbered files, and
 * export a YouTube-format chapters.txt. Free and entirely in the
 * browser; detection/rendering are pure in src/lib/chapters, nothing
 * leaves the device until Save, and the original is never overwritten.
 * Pause-based, not speech-aware — titles are the user's to edit.
 */

export function ChapterSplitter({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<ChapterSettings>(DEFAULT_CHAPTER_SETTINGS);
  const [titles, setTitles] = useState<string[]>([]);
  const [format, setFormat] = useState<"mp3" | "wav">("mp3");
  const [playing, setPlaying] = useState<number | null>(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const playEndRef = useRef(0);

  const plan = useMemo(
    () =>
      source
        ? detectChapters(source.channels, source.sampleRate, settings)
        : { chapters: [], originalSeconds: 0, allSilent: false, droppedBreaks: 0 },
    [source, settings],
  );
  const chapters = plan.chapters;
  const effectiveTitles = chapters.map((c, i) => titles[i] ?? defaultChapterTitle(i));
  const chaptersTxt = useMemo(
    () => youtubeChaptersText(chapters, effectiveTitles),
    [chapters, effectiveTitles],
  );
  const warnings = useMemo(() => youtubeChapterWarnings(chapters), [chapters]);

  // New source or new split shape → titles reset to defaults (a title
  // typed for one split must not silently label a different chapter).
  const shapeKey = source
    ? `${source.url}|${chapters.map((c) => c.start.toFixed(1)).join(",")}`
    : "";
  const lastShape = useRef("");
  useEffect(() => {
    if (shapeKey !== lastShape.current) {
      lastShape.current = shapeKey;
      setTitles([]);
      setSavedCount(0);
      setPlaying(null);
    }
  }, [shapeKey]);

  const slider = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    unit: string,
    hint: string,
    onChange: (v: number) => void,
  ) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {label}{" "}
        <span>
          {value}
          {unit}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-primary"
        aria-label={label}
      />
      <span className="text-xs text-muted-foreground">{hint}</span>
    </label>
  );

  function playFrom(index: number) {
    const audio = audioRef.current;
    const chapter = chapters[index];
    if (!audio || !chapter) return;
    if (playing === index) {
      audio.pause();
      setPlaying(null);
      return;
    }
    playEndRef.current = chapter.end;
    audio.currentTime = chapter.start;
    void audio.play().catch(() => undefined);
    setPlaying(index);
  }

  function downloadText(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    download(url, name);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function downloadZip() {
    if (!source || !chapters.length) return;
    try {
      const names = chapterFileNames(effectiveTitles, format);
      const files: Array<{ name: string; data: Uint8Array }> = [];
      for (let i = 0; i < chapters.length; i++) {
        const slice = sliceChapter(source.channels, source.sampleRate, chapters[i]!);
        const blob =
          format === "mp3"
            ? encodeMp3Samples(slice, source.sampleRate)
            : encodeWavSamples(slice, source.sampleRate);
        files.push({ name: names[i]!, data: new Uint8Array(await blob.arrayBuffer()) });
      }
      files.push({ name: "chapters.txt", data: new TextEncoder().encode(chaptersTxt) });
      const zip = buildZip(files);
      const url = URL.createObjectURL(
        new Blob([zip.buffer as ArrayBuffer], { type: "application/zip" }),
      );
      download(url, chaptersZipName(source.name));
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast.success(
        `Downloaded ${chapters.length} chapter${chapters.length === 1 ? "" : "s"} + chapters.txt as a zip.`,
      );
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't build the chapter zip."));
    }
  }

  async function saveAllToLibrary() {
    if (!source || !user || saving) return;
    setSaving(true);
    setSavedCount(0);
    let saved = 0;
    try {
      for (let i = 0; i < chapters.length; i++) {
        const chapter = chapters[i]!;
        const title = effectiveTitles[i]!.trim() || defaultChapterTitle(i);
        const slice = sliceChapter(source.channels, source.sampleRate, chapter);
        const blob = encodeWavSamples(slice, source.sampleRate);
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("Couldn't read a chapter's audio."));
          reader.readAsDataURL(blob);
        });
        await saveClip({
          dataUrl,
          voice: title,
          text: `${source.name} — ${title}, ${formatChapterTime(chapter.start)}–${formatChapterTime(chapter.end)} of ${formatChapterTime(plan.originalSeconds)} (chapter split at long pauses)`,
        });
        saved++;
        setSavedCount(saved);
      }
      toast.success(`Saved ${saved} chapter${saved === 1 ? "" : "s"} to My Library.`);
      setConfirmSave(false);
    } catch (e) {
      toast.error(
        `Saved ${saved} of ${chapters.length} chapters, then stopped: ${errorMessage(e, "save failed")}`,
      );
      setConfirmSave(false);
    } finally {
      setSaving(false);
    }
  }

  function sendToPublishKit() {
    sessionStorage.setItem(publishChaptersKey, chaptersTxt);
    void navigate({ to: "/publish" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Chapter splitter">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <ListVideo className="h-5 w-5 text-primary" /> Chapter splitter
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Split a long recording into chapters at its long pauses — numbered files plus a
        YouTube-format chapters.txt. Free, in your browser, original never overwritten. Nothing
        leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a long recording above and its chapter breaks will be found at the long pauses.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            {slider(
              "Minimum pause",
              settings.minPause,
              0.5,
              5,
              0.1,
              "s",
              "Only pauses this long can be chapter breaks.",
              (v) => setSettings((s) => ({ ...s, minPause: v })),
            )}
            {slider(
              "Silence threshold",
              settings.thresholdDb,
              -60,
              -25,
              1,
              " dB",
              "Quieter than this counts as pause. Raise it for room tone.",
              (v) => setSettings((s) => ({ ...s, thresholdDb: v })),
            )}
            {slider(
              "Minimum chapter",
              settings.minChapter,
              5,
              120,
              5,
              "s",
              "Shorter segments merge into a neighbour.",
              (v) => setSettings((s) => ({ ...s, minChapter: v })),
            )}
          </div>

          {plan.allSilent ? (
            <p className="flex gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              This recording sits below the silence threshold throughout, so no pauses can be found.
              Raise the threshold or check the recording level.
            </p>
          ) : chapters.length <= 1 ? (
            <p className="text-sm text-muted-foreground">
              No chapter breaks found — no pause of {settings.minPause}s or more leaves chapters of{" "}
              {settings.minChapter}s on both sides. Try a shorter minimum pause or chapter length.
            </p>
          ) : (
            <p className="text-sm">
              <strong>{chapters.length} chapters</strong> in{" "}
              {formatChapterTime(plan.originalSeconds)}
              {plan.droppedBreaks > 0
                ? ` — capped at ${MAX_CHAPTERS}, ${plan.droppedBreaks} more break${plan.droppedBreaks === 1 ? "" : "s"} merged. Raise the minimums for fewer, longer chapters.`
                : "."}
            </p>
          )}

          {chapters.length > 0 && (
            <ol className="space-y-2">
              {chapters.map((chapter, i) => (
                <li
                  key={chapter.start}
                  className="flex flex-wrap items-center gap-2 rounded-xl border p-2"
                >
                  <span className="w-14 shrink-0 text-sm tabular-nums text-muted-foreground">
                    {formatChapterTime(chapter.start)}
                  </span>
                  <input
                    type="text"
                    value={effectiveTitles[i]}
                    maxLength={120}
                    onChange={(e) =>
                      setTitles((t) => {
                        const next = chapters.map((_, j) => t[j] ?? defaultChapterTitle(j));
                        next[i] = e.target.value;
                        return next;
                      })
                    }
                    className="min-w-40 flex-1 rounded-md border bg-background px-2 py-1.5 text-sm"
                    aria-label={`Chapter ${i + 1} title`}
                  />
                  <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                    {formatChapterTime(chapter.seconds)}
                    {chapter.pauseSeconds !== null
                      ? ` · after ${chapter.pauseSeconds.toFixed(1)}s pause`
                      : ""}
                  </span>
                  <Button size="sm" variant="outline" onClick={() => playFrom(i)}>
                    {playing === i ? (
                      <Square className="mr-1 h-4 w-4" />
                    ) : (
                      <Play className="mr-1 h-4 w-4" />
                    )}
                    {playing === i ? "Stop" : "Play"}
                  </Button>
                </li>
              ))}
            </ol>
          )}

          <audio
            ref={audioRef}
            src={source.url}
            preload="metadata"
            className="hidden"
            onTimeUpdate={() => {
              const audio = audioRef.current;
              if (audio && playing !== null && audio.currentTime >= playEndRef.current - 0.02) {
                audio.pause();
                setPlaying(null);
              }
            }}
            onEnded={() => setPlaying(null)}
          />

          {warnings.map((warning) => (
            <p
              key={warning}
              className="flex gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {warning}
            </p>
          ))}

          <p className="text-xs text-muted-foreground">
            Pause-based detection, not speech-aware: a long thoughtful pause looks like a chapter
            break, and a break with music under it won't be found. Play each chapter start to check,
            and edit the titles — they're yours. No embedded chapter markers are written;
            chapters.txt is the portable version YouTube and podcast apps read.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm">
              Split format
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as "mp3" | "wav")}
                className="rounded-md border bg-background px-2 py-1.5"
                aria-label="Split file format"
              >
                <option value="mp3">MP3</option>
                <option value="wav">WAV</option>
              </select>
            </label>
            <Button size="sm" disabled={!chapters.length} onClick={() => void downloadZip()}>
              <Download className="mr-1 h-4 w-4" /> Zip of chapters
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!chapters.length}
              onClick={() => downloadText("chapters.txt", chaptersTxt)}
            >
              <Download className="mr-1 h-4 w-4" /> chapters.txt
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!chapters.length}
              onClick={() => {
                void navigator.clipboard
                  .writeText(chaptersTxt)
                  .then(() => toast.success("Chapters copied — paste into your description."))
                  .catch(() => toast.error("Copy failed — download chapters.txt instead."));
              }}
            >
              <Copy className="mr-1 h-4 w-4" /> Copy chapters
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={chapters.length < 2}
              onClick={sendToPublishKit}
            >
              <ListVideo className="mr-1 h-4 w-4" /> Send to Publish Kit
            </Button>
            {user ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!chapters.length || saving}
                onClick={() => setConfirmSave(true)}
              >
                <Save className="mr-1 h-4 w-4" />
                {saving
                  ? `Saving ${savedCount}/${chapters.length}…`
                  : `Save ${chapters.length} to Library`}
              </Button>
            ) : (
              <Button size="sm" asChild>
                <Link to="/auth">Sign in to save</Link>
              </Button>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmSave}
        onOpenChange={setConfirmSave}
        title={`Save ${chapters.length} chapters to My Library?`}
        description={`Each chapter saves as its own clip under its title (cap ${MAX_CHAPTERS}). The original recording is not changed. This uploads ${chapters.length} file${chapters.length === 1 ? "" : "s"} — on a long recording that can take a while; keep this tab open.`}
        confirmLabel={saving ? `Saving ${savedCount}/${chapters.length}…` : "Save chapters"}
        busy={saving}
        onConfirm={() => void saveAllToLibrary()}
      />
    </section>
  );
}
