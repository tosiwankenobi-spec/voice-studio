import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Download, ListPlus, Plus, Trash2, Upload, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { DEFAULT_CHAPTER_SETTINGS, detectChapters, formatYoutubeTime } from "@/lib/chapters";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import {
  chapteredFileName,
  chaptersToText,
  mp3ChaptersSummary,
  parseChapterText,
  parseChapterTime,
  parseMp3Chapters,
  validateMp3Chapters,
  writeMp3Chapters,
  type EmbeddedChapter,
  type Mp3Chapter,
} from "@/lib/mp3-chapters";
import { detectTagFormat, parseMp3Tags, tagSummary } from "@/lib/tag-editor";

/**
 * MP3 chapter markers (Studio Sound page, under Voice leveller).
 * Embed ID3v2.3 CHAP + CTOC chapters into one MP3 — upload your own
 * MP3 or render the recording above to MP3 first — then re-parse the
 * output in the panel as round-trip proof before download. Existing
 * tags are preserved and the audio is byte-exact. Free and
 * browser-local, works signed out. Honest limit: some players
 * ignore embedded chapters entirely.
 */

type Loaded = {
  name: string;
  bytes: Uint8Array;
  duration: number | null;
  channels: Float32Array[] | null;
  sampleRate: number;
  existing: EmbeddedChapter[];
  tags: string;
};

type Row = { id: number; time: string; title: string };

let nextRowId = 1;
const toRows = (chapters: readonly Mp3Chapter[]): Row[] =>
  chapters.map((c) => ({ id: nextRowId++, time: formatYoutubeTime(c.start), title: c.title }));

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function Mp3Chapters({ source }: { source: SilenceTrimSource | null }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [paste, setPaste] = useState("");
  const [output, setOutput] = useState<{
    bytes: Uint8Array;
    url: string;
    readback: EmbeddedChapter[];
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      if (output) URL.revokeObjectURL(output.url);
    },
    [output],
  );

  const chapters = useMemo<Mp3Chapter[]>(
    () =>
      rows.map((r) => ({
        start: parseChapterTime(r.time) ?? Number.NaN,
        title: r.title.trim() || "Chapter",
      })),
    [rows],
  );
  const badTimes = rows.filter((r) => parseChapterTime(r.time) === null);
  const errors = useMemo(() => {
    const list = badTimes.map((r) => `"${r.time}" isn't a timestamp (use mm:ss or h:mm:ss).`);
    if (!badTimes.length && rows.length)
      list.push(...validateMp3Chapters(chapters, loaded?.duration));
    return list;
  }, [badTimes, rows.length, chapters, loaded?.duration]);

  function adopt(next: Loaded) {
    setLoaded(next);
    setOutput(null);
    if (next.existing.length) {
      setRows(toRows(next.existing));
      toast.success(
        `Loaded ${next.name} — it already has ${next.existing.length} embedded chapters, shown below.`,
      );
    } else {
      setRows(toRows([{ start: 0, title: "Intro" }]));
      toast.success(`Loaded ${next.name} — add chapters below, then embed.`);
    }
  }

  async function loadFile(file: File | undefined) {
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (detectTagFormat(bytes) !== "mp3") {
        toast.error(
          "That isn't an MP3 — chapter markers embed in MP3 files. Convert first with the Audio converter above.",
        );
        return;
      }
      let duration: number | null = null;
      let channels: Float32Array[] | null = null;
      let sampleRate = 44100;
      try {
        const ctx = new AudioContext();
        const buffer = await ctx.decodeAudioData(bytes.slice().buffer as ArrayBuffer);
        duration = buffer.duration;
        sampleRate = buffer.sampleRate;
        channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
          buffer.getChannelData(i).slice(),
        );
        void ctx.close();
      } catch {
        /* duration unknown — validation skips the bounds check */
      }
      adopt({
        name: file.name,
        bytes,
        duration,
        channels,
        sampleRate,
        existing: parseMp3Chapters(bytes),
        tags: tagSummary(parseMp3Tags(bytes)),
      });
    } catch {
      toast.error(`Couldn't read ${file.name}.`);
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  async function useRecording() {
    if (!source) return;
    try {
      const blob = encodeMp3Samples(source.channels, source.sampleRate, 192);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      adopt({
        name: source.name.replace(/\.[^.]+$/, "") + ".mp3",
        bytes,
        duration: source.seconds,
        channels: source.channels,
        sampleRate: source.sampleRate,
        existing: [],
        tags: "No tags",
      });
    } catch {
      toast.error("Couldn't render the recording above to MP3.");
    }
  }

  function applyPaste(text: string) {
    const parsed = parseChapterText(text);
    if (parsed.errors.length) toast.error(parsed.errors[0]);
    if (!parsed.chapters.length) {
      if (!parsed.errors.length)
        toast.error("No timestamp lines found — use lines like 00:00 Intro.");
      return;
    }
    setRows(toRows(parsed.chapters));
    setOutput(null);
    toast.success(`Imported ${parsed.chapters.length} chapters — check the list, then embed.`);
  }

  async function importTextFile(file: File | undefined) {
    if (!file) return;
    try {
      applyPaste(await file.text());
    } catch {
      toast.error(`Couldn't read ${file.name}.`);
    }
    if (textRef.current) textRef.current.value = "";
  }

  function autoFromPauses() {
    if (!loaded?.channels) {
      toast.error(
        "Auto chapters need decoded audio — this file couldn't be decoded in the browser.",
      );
      return;
    }
    const plan = detectChapters(loaded.channels, loaded.sampleRate, DEFAULT_CHAPTER_SETTINGS);
    if (plan.allSilent) {
      toast.error(
        "The whole file reads as silence at the default threshold — add chapters by hand instead.",
      );
      return;
    }
    setRows(toRows(plan.chapters.map((c, i) => ({ start: c.start, title: `Chapter ${i + 1}` }))));
    setOutput(null);
    toast.success(
      `Found ${plan.chapters.length} chapters at long pauses — rename them, then embed. Pause-based, not speech-aware.`,
    );
  }

  function embed() {
    if (!loaded || errors.length) return;
    const out = writeMp3Chapters(loaded.bytes, chapters, loaded.duration);
    if (!out) {
      toast.error("Couldn't embed chapters — check the list above.");
      return;
    }
    const readback = parseMp3Chapters(out);
    const url = URL.createObjectURL(
      new Blob([out.slice().buffer as ArrayBuffer], { type: "audio/mpeg" }),
    );
    setOutput({ bytes: out, url, readback });
    toast.success(
      `Embedded ${readback.length} chapters and read them back out of the file — download when ready.`,
    );
  }

  function downloadOutput() {
    if (!loaded || !output) return;
    const name = chapteredFileName(loaded.name);
    download(output.url, name);
    toast.success(`Downloaded ${name} (${formatBytes(output.bytes.length)}).`);
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="MP3 chapter markers">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <BookOpen className="h-5 w-5 text-primary" /> MP3 chapter markers
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Embed chapters inside one MP3 (ID3 CHAP/CTOC) so listeners can jump between sections — Apple
        Podcasts, Overcast, Pocket Casts and most audiobook players read them. Upload an MP3 or
        render the recording above to MP3, list the chapters, embed, and download; the panel
        re-reads the finished file to prove the markers are really in there. Existing tags are
        preserved and the audio is byte-exact. Free in your browser, nothing uploaded, works signed
        out. Honest limit: some players ignore embedded chapters entirely — chapters.txt from the
        Chapter splitter is still the portable version for YouTube.
      </p>

      <div className="mt-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => fileRef.current?.click()}>
            <Upload className="mr-1 h-4 w-4" /> Upload MP3
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".mp3,audio/mpeg"
            className="hidden"
            onChange={(e) => void loadFile(e.target.files?.[0])}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!source}
            onClick={() => void useRecording()}
          >
            Use recording above (render MP3)
          </Button>
          {loaded ? (
            <span className="text-sm text-muted-foreground">
              {loaded.name} · {formatBytes(loaded.bytes.length)}
              {loaded.duration
                ? ` · ${formatYoutubeTime(loaded.duration)}`
                : " · duration unknown"}{" "}
              · tags: {loaded.tags}
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">
              Add an MP3 and embed its chapters here.
            </span>
          )}
        </div>

        {loaded && (
          <>
            {loaded.existing.length > 0 && (
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">Already embedded:</span>{" "}
                {mp3ChaptersSummary(loaded.existing)} — embedding below replaces them.
              </p>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">Chapters</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setRows((r) => [
                      ...r,
                      {
                        id: nextRowId++,
                        time: formatYoutubeTime(
                          Math.min(
                            loaded.duration ?? 0,
                            (parseChapterTime(r[r.length - 1]?.time ?? "00:00") ?? 0) + 60,
                          ),
                        ),
                        title: `Chapter ${r.length + 1}`,
                      },
                    ]);
                    setOutput(null);
                  }}
                >
                  <Plus className="mr-1 h-4 w-4" /> Add chapter
                </Button>
                <Button size="sm" variant="outline" onClick={autoFromPauses}>
                  <Wand2 className="mr-1 h-4 w-4" /> Auto from long pauses
                </Button>
                <Button size="sm" variant="outline" onClick={() => textRef.current?.click()}>
                  <ListPlus className="mr-1 h-4 w-4" /> Import chapters.txt
                </Button>
                <input
                  ref={textRef}
                  type="file"
                  accept=".txt,text/plain"
                  className="hidden"
                  onChange={(e) => void importTextFile(e.target.files?.[0])}
                />
              </div>
              {rows.map((row, i) => (
                <div key={row.id} className="flex items-center gap-2">
                  <Input
                    value={row.time}
                    onChange={(e) => {
                      setRows((r) =>
                        r.map((x) => (x.id === row.id ? { ...x, time: e.target.value } : x)),
                      );
                      setOutput(null);
                    }}
                    className="w-24 shrink-0"
                    aria-label={`Chapter ${i + 1} start time`}
                  />
                  <Input
                    value={row.title}
                    onChange={(e) => {
                      setRows((r) =>
                        r.map((x) => (x.id === row.id ? { ...x, title: e.target.value } : x)),
                      );
                      setOutput(null);
                    }}
                    placeholder={`Chapter ${i + 1} title`}
                    aria-label={`Chapter ${i + 1} title`}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove chapter ${i + 1}`}
                    onClick={() => {
                      setRows((r) => r.filter((x) => x.id !== row.id));
                      setOutput(null);
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              {errors.map((error) => (
                <p key={error} className="text-sm text-destructive">
                  {error}
                </p>
              ))}
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="mp3-chapters-paste">
                Or paste timestamp lines (YouTube format)
              </label>
              <Textarea
                id="mp3-chapters-paste"
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                placeholder={"00:00 Intro\n04:35 Main topic\n12:10 Finale"}
                rows={4}
              />
              <Button size="sm" variant="outline" onClick={() => applyPaste(paste)}>
                Use pasted chapters
              </Button>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={!rows.length || errors.length > 0} onClick={embed}>
                <BookOpen className="mr-1 h-4 w-4" /> Embed chapters
              </Button>
              {output && (
                <Button size="sm" onClick={downloadOutput}>
                  <Download className="mr-1 h-4 w-4" /> Download chaptered MP3
                </Button>
              )}
            </div>

            {output && (
              <div className="space-y-2 rounded-xl border p-3">
                <p className="text-sm">
                  <span className="font-medium">Read back from the finished file:</span>{" "}
                  {mp3ChaptersSummary(output.readback)}
                </p>
                <pre className="whitespace-pre-wrap text-sm text-muted-foreground">
                  {chaptersToText(output.readback)}
                </pre>
                <audio
                  controls
                  src={output.url}
                  className="w-full"
                  aria-label="Chaptered MP3 preview"
                />
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
