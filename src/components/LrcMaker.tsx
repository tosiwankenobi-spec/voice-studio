import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Captions, Download, Mic2, Play, RotateCcw, Timer, Undo2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import {
  activeLineIndex,
  buildLrc,
  buildSrt,
  buildVtt,
  distributeEvenly,
  formatLrcTime,
  lrcFileName,
  lrcTimelineKey,
  lyricCues,
  lyricsToLines,
  nudgeLine,
  parseLrc,
  parseSrt,
  parseTimeInput,
  setLineStart,
  stampNextLine,
  stampedCount,
  undoLastStamp,
  type LyricLine,
  type LrcMeta,
} from "@/lib/lrc-maker";
import { download } from "@/lib/media-client";

/**
 * Karaoke lyrics / LRC maker (Studio Sound page, under the Audio
 * converter, sharing its source). Paste lyrics, play the recording,
 * tap Stamp (or Space while the panel has focus) as each line starts.
 * Exports standard .lrc, SRT and VTT, plus optional enhanced LRC
 * whose word timings are ESTIMATED by spreading words across the
 * line — labelled in the UI and in the file. Free and browser-local,
 * works signed out; nothing leaves the device.
 */

export function LrcMaker({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [lines, setLines] = useState<LyricLine[]>([]);
  const [paste, setPaste] = useState("");
  const [meta, setMeta] = useState<LrcMeta>({ title: "", artist: "", album: "" });
  const [enhanced, setEnhanced] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const duration = source?.seconds ?? 0;
  const counts = stampedCount(lines);
  const active = activeLineIndex(lines, now);
  const nextIndex = lines.findIndex((l) => l.text.trim() && l.start === null);

  useEffect(() => {
    setPlaying(false);
    setNow(0);
  }, [source?.url]);

  useEffect(() => {
    if (active < 0) return;
    listRef.current
      ?.querySelector(`[data-line="${active}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);

  function loadPaste() {
    const parsed = lyricsToLines(paste);
    if (!parsed.length) {
      toast.error("Paste some lyrics first — one line per row.");
      return;
    }
    setLines(parsed);
    toast.success(`${stampedCount(parsed).sung} lyric lines loaded. Press play and stamp.`);
  }

  async function importFile(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      if (/\.lrc$/i.test(file.name) || /^\s*\[(ti|ar|al|\d+:\d\d)/m.test(text)) {
        const parsed = parseLrc(text);
        if (!parsed.lines.length) throw new Error("empty");
        setLines(parsed.lines);
        setMeta((m) => ({
          title: parsed.meta.title || m.title,
          artist: parsed.meta.artist || m.artist,
          album: parsed.meta.album || m.album,
        }));
        toast.success(`Imported ${parsed.lines.length} timed lines from ${file.name}.`);
      } else {
        const parsed = parseSrt(text);
        if (!parsed.length) throw new Error("empty");
        setLines(parsed);
        toast.success(`Imported ${parsed.length} cues from ${file.name}.`);
      }
    } catch {
      toast.error(`Couldn't read ${file.name} — expected an .lrc, .srt or .vtt file.`);
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  function stamp() {
    const time = audioRef.current?.currentTime ?? now;
    const result = stampNextLine(lines, time, duration);
    if (result.stampedIndex < 0) {
      toast.info("Every line is stamped. Undo or edit a time to change one.");
      return;
    }
    setLines(result.lines);
  }

  function seekTo(seconds: number) {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, seconds);
    setNow(audio.currentTime);
    void audio.play().catch(() => undefined);
  }

  function saveText(content: string, ext: string, mime: string) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    download(url, lrcFileName(meta, ext));
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function exportFile(kind: "lrc" | "srt" | "vtt") {
    if (!counts.stamped) {
      toast.error("Stamp at least one line first.");
      return;
    }
    if (kind === "lrc") {
      saveText(buildLrc(lines, meta, { duration, enhancedWords: enhanced }), "lrc", "text/plain");
    } else if (kind === "srt") {
      saveText(buildSrt(lines, duration), "srt", "text/plain");
    } else {
      saveText(buildVtt(lines, duration), "vtt", "text/vtt");
    }
    toast.success(`Downloaded ${lrcFileName(meta, kind)} (${counts.stamped} timed lines).`);
  }

  function sendToTimeline() {
    if (!counts.stamped) {
      toast.error("Stamp at least one line first.");
      return;
    }
    if (!user) {
      toast.info("Sign in to send captions to Timeline — exports work signed out.");
      return;
    }
    const title = [meta.artist, meta.title].filter(Boolean).join(" - ") || "Karaoke lyrics";
    sessionStorage.setItem(
      lrcTimelineKey(user.id),
      JSON.stringify({ title, captions: lyricCues(lines, duration) }),
    );
    toast.success("Captions ready — opening Timeline.");
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Karaoke lyrics and LRC maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Mic2 className="h-5 w-5 text-primary" /> Karaoke lyrics / LRC maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Sync lyrics to the recording above, free in your browser — paste the words, play, and stamp
        each line as it starts. Exports .lrc for music players plus SRT/VTT captions, or send the
        captions to Timeline. Nothing is uploaded and it works signed out. Word-level timing in
        enhanced LRC is estimated by spreading words across each line, not measured — the file says
        so too.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and sync its lyrics here.
        </p>
      ) : (
        <div
          className="mt-4 space-y-4"
          tabIndex={0}
          onKeyDown={(e) => {
            if (
              e.code === "Space" &&
              !(e.target instanceof HTMLInputElement) &&
              !(e.target instanceof HTMLTextAreaElement)
            ) {
              e.preventDefault();
              stamp();
            }
          }}
        >
          <audio
            ref={audioRef}
            src={source.url}
            controls
            className="w-full"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
          />

          <div className="grid gap-3 sm:grid-cols-3">
            <Input
              placeholder="Song title"
              value={meta.title}
              onChange={(e) => setMeta((m) => ({ ...m, title: e.target.value }))}
              aria-label="Song title"
            />
            <Input
              placeholder="Artist"
              value={meta.artist}
              onChange={(e) => setMeta((m) => ({ ...m, artist: e.target.value }))}
              aria-label="Artist"
            />
            <Input
              placeholder="Album (optional)"
              value={meta.album}
              onChange={(e) => setMeta((m) => ({ ...m, album: e.target.value }))}
              aria-label="Album"
            />
          </div>

          <div className="space-y-2">
            <Textarea
              placeholder={
                "Paste lyrics here, one line per row.\nBlank rows become section breaks."
              }
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              rows={5}
              aria-label="Paste lyrics"
            />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={loadPaste}>
                Load lyrics
              </Button>
              <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload className="mr-1 h-4 w-4" /> Import .lrc / .srt / .vtt
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".lrc,.srt,.vtt,text/plain"
                className="hidden"
                onChange={(e) => void importFile(e.target.files?.[0])}
              />
              {lines.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setLines(distributeEvenly(lines, 0, duration))}
                >
                  <Timer className="mr-1 h-4 w-4" /> Auto-distribute evenly
                </Button>
              )}
            </div>
          </div>

          {lines.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={stamp} disabled={nextIndex < 0}>
                  <Timer className="mr-1 h-4 w-4" /> Stamp line (Space)
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setLines(undoLastStamp(lines))}
                  disabled={!counts.stamped}
                >
                  <Undo2 className="mr-1 h-4 w-4" /> Undo stamp
                </Button>
                <Button variant="outline" onClick={() => seekTo(0)}>
                  <RotateCcw className="mr-1 h-4 w-4" /> Restart
                </Button>
                <span className="text-sm text-muted-foreground">
                  {counts.stamped}/{counts.sung} lines stamped
                  {playing ? ` · playing ${formatLrcTime(now)}` : ""}
                </span>
              </div>

              <div
                ref={listRef}
                className="max-h-80 space-y-1 overflow-y-auto rounded-xl border bg-background/40 p-2"
              >
                {lines.map((line, i) => {
                  if (!line.text.trim()) {
                    return <div key={line.id} className="h-3" aria-hidden />;
                  }
                  const isActive = i === active;
                  const isNext = i === nextIndex;
                  return (
                    <div
                      key={line.id}
                      data-line={i}
                      className={`flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${
                        isActive
                          ? "bg-primary/15 font-semibold text-foreground"
                          : isNext
                            ? "bg-muted/60"
                            : ""
                      }`}
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate text-left"
                        title="Play from this line"
                        onClick={() => line.start !== null && seekTo(line.start)}
                      >
                        {isNext && <Play className="mr-1 inline h-3.5 w-3.5 text-primary" />}
                        {line.text}
                      </button>
                      <Input
                        className="h-8 w-24 font-mono text-xs"
                        placeholder="--:--.--"
                        defaultValue={line.start === null ? "" : formatLrcTime(line.start)}
                        key={`${line.id}-${line.start ?? "none"}`}
                        aria-label={`Start time for line ${i + 1}`}
                        onBlur={(e) => {
                          const parsed = parseTimeInput(e.target.value);
                          if (e.target.value.trim() && parsed === null) {
                            toast.error("Use mm:ss.xx or plain seconds.");
                            e.target.value = line.start === null ? "" : formatLrcTime(line.start);
                            return;
                          }
                          setLines(setLineStart(lines, i, parsed, duration));
                        }}
                      />
                      <div className="flex gap-1">
                        {[-0.5, -0.1, 0.1, 0.5].map((delta) => (
                          <Button
                            key={delta}
                            size="sm"
                            variant="ghost"
                            className="h-8 px-1.5 font-mono text-xs"
                            disabled={line.start === null}
                            onClick={() => setLines(nudgeLine(lines, i, delta, duration))}
                          >
                            {delta > 0 ? `+${delta}` : delta}
                          </Button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              <label className="flex items-center gap-2 text-sm">
                <Checkbox aria-label="Enhanced LRC with estimated word timings" checked={enhanced} onCheckedChange={(v) => setEnhanced(v === true)} />
                Enhanced LRC with estimated word timings
              </label>

              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => exportFile("lrc")}>
                  <Download className="mr-1 h-4 w-4" /> Download .lrc
                </Button>
                <Button size="sm" variant="outline" onClick={() => exportFile("srt")}>
                  <Download className="mr-1 h-4 w-4" /> SRT
                </Button>
                <Button size="sm" variant="outline" onClick={() => exportFile("vtt")}>
                  <Download className="mr-1 h-4 w-4" /> VTT
                </Button>
                <Button size="sm" variant="outline" onClick={sendToTimeline}>
                  <Captions className="mr-1 h-4 w-4" /> Send captions to Timeline
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
