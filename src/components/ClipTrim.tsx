import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Repeat, Save, Scissors, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import {
  clampSelection,
  clipTrimFileName,
  clipTrimLabel,
  formatClock,
  nudgeSelection,
  parseClockInput,
  renderClipTrim,
  selectionSummary,
  type ClipSelection,
} from "@/lib/clip-trim";
import { waveformPeaks } from "@/lib/enhance";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Clip trimmer panel (Studio Sound page) — cut the recording above to
 * a start/end selection with equal-power fade in/out, free and
 * entirely in the browser. Selection/render maths are pure in
 * src/lib/clip-trim; nothing leaves the device until Save, the
 * original is never overwritten, and signed-out users can trim and
 * download (saving prompts sign-in, same as Studio Sound).
 */

function SelectionWaveform({
  channels,
  sel,
  seconds,
  onDrag,
}: {
  channels: Float32Array[];
  sel: ClipSelection;
  seconds: number;
  onDrag: (edge: "start" | "end", atSeconds: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragging = useRef<"start" | "end" | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const peaks = waveformPeaks(channels, 160);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    const x0 = seconds ? (sel.start / seconds) * width : 0;
    const x1 = seconds ? (sel.end / seconds) * width : width;
    // Dim what will be removed, tint the kept selection.
    ctx.fillStyle = "rgba(239, 68, 68, 0.20)";
    ctx.fillRect(0, 0, x0, height);
    ctx.fillRect(x1, 0, width - x1, height);
    ctx.fillStyle = "rgba(45, 212, 191, 0.10)";
    ctx.fillRect(x0, 0, x1 - x0, height);
    ctx.fillStyle = getComputedStyle(canvas).color;
    const barW = width / peaks.length;
    peaks.forEach((peak, i) => {
      const h = Math.max(2, peak * height);
      ctx.fillRect(i * barW, (height - h) / 2, Math.max(1, barW - 1), h);
    });
  }, [channels, sel.start, sel.end, seconds]);

  const secondsAt = (clientX: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return 0;
    return ((clientX - rect.left) / rect.width) * seconds;
  };

  const handle = (edge: "start" | "end", at: number, label: string) => (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(seconds * 10) / 10}
      aria-valuenow={Math.round(at * 10) / 10}
      aria-valuetext={formatClock(at)}
      className="absolute top-0 h-full w-3 -translate-x-1/2 cursor-ew-resize touch-none rounded bg-primary/80 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ left: `${seconds ? (at / seconds) * 100 : 0}%` }}
      onPointerDown={(e) => {
        dragging.current = edge;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (dragging.current === edge) onDrag(edge, secondsAt(e.clientX));
      }}
      onPointerUp={() => {
        dragging.current = null;
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 1 : 0.1;
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          onDrag(edge, at - step);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          onDrag(edge, at + step);
        }
      }}
    />
  );

  return (
    <div ref={wrapRef} className="relative">
      <canvas
        ref={canvasRef}
        width={640}
        height={72}
        role="img"
        aria-label="Waveform with the kept selection highlighted and removed head/tail shaded"
        className="h-[72px] w-full text-primary"
      />
      {handle("start", sel.start, "Trim start handle (arrow keys nudge)")}
      {handle("end", sel.end, "Trim end handle (arrow keys nudge)")}
    </div>
  );
}

function TimeInput({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (seconds: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <label className="block text-sm">
      <span className="font-medium">{label}</span>
      <input
        type="text"
        inputMode="decimal"
        value={text ?? formatClock(value)}
        onFocus={() => setText(value.toFixed(1))}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text !== null) {
            const parsed = parseClockInput(text);
            if (parsed !== null) onCommit(parsed);
          }
          setText(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        className="mt-1 w-full rounded-md border bg-background px-2 py-1.5 tabular-nums"
        aria-label={`${label} in seconds or minutes:seconds`}
      />
      <span className="text-xs text-muted-foreground">Seconds or m:ss</span>
    </label>
  );
}

export function ClipTrim({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sel, setSel] = useState<ClipSelection>({ start: 0, end: 0, fadeIn: 0, fadeOut: 0 });
  const [loop, setLoop] = useState(false);
  const [playingSelection, setPlayingSelection] = useState(false);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const previewRef = useRef<HTMLAudioElement>(null);
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const selRef = useRef(sel);
  selRef.current = sel;

  const duration = source?.seconds ?? 0;
  const clamped = useMemo(() => clampSelection(sel, duration), [sel, duration]);
  const summary = useMemo(() => selectionSummary(clamped, duration), [clamped, duration]);
  const renderKey = source
    ? `${source.url}|${clamped.start}|${clamped.end}|${clamped.fadeIn}|${clamped.fadeOut}`
    : "";
  const previewReady = rendered?.key === renderKey;

  // New source → full-clip selection, no fades, stale render dropped.
  useEffect(() => {
    setSel({ start: 0, end: source?.seconds ?? 0, fadeIn: 0, fadeOut: 0 });
    setSavedPath(null);
    setPlayingSelection(false);
  }, [source?.url, source?.seconds]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  const setEdge = (edge: "start" | "end", at: number) =>
    setSel((s) => clampSelection({ ...s, [edge]: at }, duration));
  const nudge = (edge: "start" | "end", delta: number) =>
    setSel((s) => nudgeSelection(s, edge, delta, duration));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderClipTrim(source.channels, source.sampleRate, clamped);
    const blob = encodeWavSamples(channels, source.sampleRate);
    const next = { key: renderKey, channels, blob, url: URL.createObjectURL(blob) };
    setRendered(next);
    return next;
  }

  function playSelection() {
    const audio = audioRef.current;
    if (!audio || !source) return;
    if (playingSelection) {
      audio.pause();
      setPlayingSelection(false);
      return;
    }
    audio.currentTime = clamped.start;
    void audio.play().catch(() => undefined);
    setPlayingSelection(true);
  }

  function onTimeUpdate() {
    const audio = audioRef.current;
    if (!audio || !playingSelection) return;
    if (audio.currentTime >= selRef.current.end - 0.02) {
      if (loopRef.current) {
        audio.currentTime = selRef.current.start;
      } else {
        audio.pause();
        setPlayingSelection(false);
      }
    }
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!source) return null;
    if (savedPath) return savedPath;
    const out = renderNow();
    if (!out) return null;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the trimmed audio."));
        reader.readAsDataURL(out.blob);
      });
      const label = clipTrimLabel(clamped);
      const saved = await saveClip({
        dataUrl,
        voice: label,
        text: `${source.name} — trimmed ${formatClock(clamped.start)}–${formatClock(clamped.end)} of ${formatClock(duration)}, fade in ${clamped.fadeIn.toFixed(1)}s, fade out ${clamped.fadeOut.toFixed(1)}s`,
      });
      setSavedPath(saved.path);
      toast.success(`Saved to My Library as ${label}.`);
      return saved.path;
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't save to My Library."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendToTimeline() {
    if (!user || !source) return;
    const path = await saveToLibrary();
    if (!path) return;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([
        {
          title: clipTrimLabel(clamped),
          path,
          seconds: Math.max(0.5, summary.selectionSeconds),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const nudgeButtons = (edge: "start" | "end") => (
    <div className="mt-1 flex gap-1" role="group" aria-label={`Nudge ${edge}`}>
      {[-1, -0.1, 0.1, 1].map((d) => (
        <Button key={d} size="sm" variant="outline" onClick={() => nudge(edge, d)}>
          {d > 0 ? `+${d}` : d}s
        </Button>
      ))}
    </div>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Clip trimmer">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Scissors className="h-5 w-5 text-primary" /> Clip trimmer
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Cut the recording above down to the part you want, with fade in/out — free, in your browser,
        original never overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and drag the handles to choose what to keep.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <SelectionWaveform
            channels={source.channels}
            sel={clamped}
            seconds={duration}
            onDrag={setEdge}
          />
          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(summary.originalSeconds)}</strong> · keeping{" "}
            <strong>{formatClock(summary.selectionSeconds)}</strong> ({formatClock(clamped.start)}–
            {formatClock(clamped.end)}) · removes {formatClock(summary.removedHead)} from the head,{" "}
            {formatClock(summary.removedTail)} from the tail
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <TimeInput
                label="Start"
                value={clamped.start}
                onCommit={(v) => setEdge("start", v)}
              />
              {nudgeButtons("start")}
            </div>
            <div>
              <TimeInput label="End" value={clamped.end} onCommit={(v) => setEdge("end", v)} />
              {nudgeButtons("end")}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Fade in <span>{clamped.fadeIn.toFixed(1)}s</span>
              </span>
              <input
                type="range"
                min={0}
                max={5}
                step={0.1}
                value={clamped.fadeIn}
                onChange={(e) =>
                  setSel((s) => clampSelection({ ...s, fadeIn: Number(e.target.value) }, duration))
                }
                className="w-full accent-primary"
                aria-label="Fade in length in seconds"
              />
              <span className="text-xs text-muted-foreground">Equal-power curve from silence.</span>
            </label>
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Fade out <span>{clamped.fadeOut.toFixed(1)}s</span>
              </span>
              <input
                type="range"
                min={0}
                max={5}
                step={0.1}
                value={clamped.fadeOut}
                onChange={(e) =>
                  setSel((s) => clampSelection({ ...s, fadeOut: Number(e.target.value) }, duration))
                }
                className="w-full accent-primary"
                aria-label="Fade out length in seconds"
              />
              <span className="text-xs text-muted-foreground">Equal-power curve to silence.</span>
            </label>
          </div>

          <audio
            ref={audioRef}
            src={source.url}
            preload="metadata"
            onTimeUpdate={onTimeUpdate}
            onEnded={() => setPlayingSelection(false)}
            className="hidden"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={playSelection}>
              {playingSelection ? (
                <Square className="mr-1 h-4 w-4" />
              ) : (
                <Play className="mr-1 h-4 w-4" />
              )}
              {playingSelection ? "Stop" : "Play selection"}
            </Button>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox aria-label="Loop selection" checked={loop} onCheckedChange={(v) => setLoop(v === true)} />
              <Repeat className="h-4 w-4" /> Loop selection
            </label>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = renderNow();
                if (out) {
                  // Let the element pick up the new src, then play the render.
                  requestAnimationFrame(() => {
                    void previewRef.current?.play().catch(() => undefined);
                  });
                }
              }}
            >
              <Play className="mr-1 h-4 w-4" /> Preview trimmed + faded
            </Button>
          </div>
          {previewReady && rendered && (
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                Trimmed preview · {formatClock(summary.selectionSeconds)}
                {clamped.fadeIn > 0 || clamped.fadeOut > 0
                  ? ` · fade in ${clamped.fadeIn.toFixed(1)}s, fade out ${clamped.fadeOut.toFixed(1)}s`
                  : ""}
              </p>
              <audio ref={previewRef} controls src={rendered.url} className="mt-1 w-full" />
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {user ? (
              <Button size="sm" disabled={saving} onClick={() => void saveToLibrary()}>
                <Save className="mr-1 h-4 w-4" /> {savedPath ? "In My Library" : "Save to Library"}
              </Button>
            ) : (
              <Button size="sm" asChild>
                <Link to="/auth">Sign in to save</Link>
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = renderNow();
                if (out) download(out.url, clipTrimFileName(source.name, clamped, "wav"));
              }}
            >
              <Download className="mr-1 h-4 w-4" /> WAV
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = renderNow();
                if (!out) return;
                const blob = encodeMp3Samples(out.channels, source.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, clipTrimFileName(source.name, clamped, "mp3"));
                setTimeout(() => URL.revokeObjectURL(url), 5000);
              }}
            >
              <Download className="mr-1 h-4 w-4" /> MP3
            </Button>
            {user && (
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => void sendToTimeline()}
              >
                <Layers className="mr-1 h-4 w-4" /> Send to Timeline
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
