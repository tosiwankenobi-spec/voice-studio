import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { BellRing, Download, Layers, Play, Repeat, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock, parseClockInput } from "@/lib/clip-trim";
import { waveformPeaks } from "@/lib/enhance";
import { saveClip } from "@/lib/library";
import { formatLoudness } from "@/lib/loudness";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import {
  DEFAULT_RINGTONE,
  MAX_LOOP_CROSSFADE_SECONDS,
  MAX_RINGTONE_FADE_SECONDS,
  MAX_RINGTONE_SECONDS,
  RINGTONE_PRESET_SECONDS,
  RINGTONE_TARGET_LUFS,
  clampRingtone,
  renderRingtone,
  ringtoneFileName,
  ringtoneLabel,
  ringtoneOutputSeconds,
  ringtonePreset,
  ringtoneSummary,
  type RingtoneSettings,
} from "@/lib/ringtone";
import { errorMessage } from "@/lib/timeline";

/**
 * Ringtone maker panel (Studio Sound page) — pick up to 40s (the
 * iPhone ringtone limit) with waveform handles, fades, an optional
 * loop-friendly tail-to-head crossfade and loudness normalize.
 * Pure DSP in src/lib/ringtone, free and entirely in the browser.
 * Exports MP3 (Android) and WAV; there is no .m4r export because
 * browsers here cannot encode AAC — the install card says so and
 * gives the GarageBand / computer route for iPhone instead.
 */

function SelectionWaveform({
  channels,
  sel,
  seconds,
  onDrag,
}: {
  channels: Float32Array[];
  sel: RingtoneSettings;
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
        aria-label="Waveform with the ringtone selection highlighted, capped at 40 seconds"
        className="h-[72px] w-full text-primary"
      />
      {handle("start", sel.start, "Ringtone start handle (arrow keys nudge)")}
      {handle("end", sel.end, "Ringtone end handle (arrow keys nudge)")}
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

export function RingtoneMaker({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sel, setSel] = useState<RingtoneSettings>(DEFAULT_RINGTONE);
  const [loopPreview, setLoopPreview] = useState(true);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    seconds: number;
    appliedGainDb: number;
    beforeLufs: number;
    afterLufs: number;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const duration = source?.seconds ?? 0;
  const clamped = useMemo(() => clampRingtone(sel, duration), [sel, duration]);
  const outputSeconds = ringtoneOutputSeconds(clamped, duration);
  const label = ringtoneLabel(outputSeconds);
  const renderKey = source ? `${source.url}|${JSON.stringify(clamped)}` : "";
  const previewReady = rendered?.key === renderKey;
  const atCap =
    clamped.end - clamped.start >= MAX_RINGTONE_SECONDS - 0.001 && duration > MAX_RINGTONE_SECONDS;

  // New source → first 30s (or the whole clip), default fades/normalize.
  useEffect(() => {
    setSel({ ...DEFAULT_RINGTONE, end: Math.min(source?.seconds ?? 0, DEFAULT_RINGTONE.end) });
    setSavedPath(null);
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

  const patch = (p: Partial<RingtoneSettings>) =>
    setSel((s) => clampRingtone({ ...s, ...p }, duration));
  const setEdge = (edge: "start" | "end", at: number) => patch({ [edge]: at });

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const out = renderRingtone(source.channels, source.sampleRate, clamped);
    const blob = encodeWavSamples(out.channels, source.sampleRate);
    const next = {
      key: renderKey,
      channels: out.channels,
      blob,
      url: URL.createObjectURL(blob),
      seconds: out.seconds,
      appliedGainDb: out.appliedGainDb,
      beforeLufs: out.beforeLufs,
      afterLufs: out.afterLufs,
    };
    setRendered(next);
    return next;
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
        reader.onerror = () => reject(new Error("Couldn't read the rendered audio."));
        reader.readAsDataURL(out.blob);
      });
      const saved = await saveClip({
        dataUrl,
        voice: label,
        text: `${source.name} — ${ringtoneSummary(clamped, duration)}`,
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
        { title: label, path, seconds: Math.max(0.5, outputSeconds), text: source.name },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const slider = (name: string, valueLabel: string, input: React.ReactNode, hint: string) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {name} <span className="tabular-nums">{valueLabel}</span>
      </span>
      {input}
      <span className="text-muted-foreground">{hint}</span>
    </label>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Ringtone maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <BellRing className="h-5 w-5 text-primary" /> Ringtone maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Cut up to {MAX_RINGTONE_SECONDS} seconds — the iPhone ringtone limit — with fades, an
        optional loop-friendly crossfade and loudness normalize. Free, in your browser, original
        never overwritten. Nothing leaves this device until you tap Save. Exports are MP3 (Android)
        and WAV; browsers here can't encode AAC, so there's no direct .m4r — iPhone steps are below.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and make a ringtone from it here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Length preset"
          >
            {RINGTONE_PRESET_SECONDS.map((secs) => (
              <Button
                key={secs}
                size="sm"
                variant={
                  Math.abs(clamped.end - clamped.start - secs) < 0.05 ? "default" : "outline"
                }
                onClick={() => setSel((s) => ringtonePreset(s, secs, duration))}
              >
                {secs}s
              </Button>
            ))}
            <span className="ml-1 text-sm text-muted-foreground">
              from the start handle · drag the handles or type times
            </span>
          </div>

          <SelectionWaveform
            channels={source.channels}
            sel={clamped}
            seconds={duration}
            onDrag={setEdge}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <TimeInput label="Start" value={clamped.start} onCommit={(v) => setEdge("start", v)} />
            <TimeInput label="End" value={clamped.end} onCommit={(v) => setEdge("end", v)} />
          </div>

          <p className="text-sm tabular-nums">
            Selection <strong>{formatClock(clamped.end - clamped.start)}</strong> · ringtone runs{" "}
            <strong>{formatClock(outputSeconds)}</strong> · {label}
            {clamped.loopCrossfade > 0 &&
              ` (loop crossfade shortens it by ${clamped.loopCrossfade.toFixed(1)}s)`}
            {atCap && ` · at the ${MAX_RINGTONE_SECONDS}s cap`}
          </p>

          <div className="grid gap-4 sm:grid-cols-3">
            {slider(
              "Fade in",
              `${clamped.fadeIn.toFixed(1)}s`,
              <input
                type="range"
                min={0}
                max={MAX_RINGTONE_FADE_SECONDS}
                step={0.1}
                value={clamped.fadeIn}
                onChange={(e) => patch({ fadeIn: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Fade in seconds"
              />,
              "Gentle start instead of a blast.",
            )}
            {slider(
              "Fade out",
              `${clamped.fadeOut.toFixed(1)}s`,
              <input
                type="range"
                min={0}
                max={MAX_RINGTONE_FADE_SECONDS}
                step={0.1}
                value={clamped.fadeOut}
                onChange={(e) => patch({ fadeOut: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Fade out seconds"
              />,
              "Soft ending before it loops or stops.",
            )}
            {slider(
              "Loop crossfade",
              clamped.loopCrossfade > 0 ? `${clamped.loopCrossfade.toFixed(1)}s` : "off",
              <input
                type="range"
                min={0}
                max={MAX_LOOP_CROSSFADE_SECONDS}
                step={0.1}
                value={clamped.loopCrossfade}
                onChange={(e) => patch({ loopCrossfade: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Loop crossfade seconds"
              />,
              "Blends the tail into the head so repeats don't jump. Shortens the file by this much; skip fades when looping.",
            )}
          </div>

          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={clamped.normalize}
              onCheckedChange={(v) => patch({ normalize: v === true })}
              aria-label="Normalize loudness"
            />
            <span>
              <span className="font-medium">Normalize loudness to {RINGTONE_TARGET_LUFS} LUFS</span>
              <span className="block text-muted-foreground">
                Measured true BS.1770 loudness, -1 dB peak ceiling — loud enough for a phone speaker
                without clipping. Off keeps the original level.
              </span>
            </span>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label} · {formatClock(outputSeconds)}
              </p>
              {previewReady && rendered ? (
                <>
                  <audio
                    ref={previewRef}
                    controls
                    loop={loopPreview}
                    src={rendered.url}
                    className="mt-1 w-full"
                  />
                  <label className="mt-2 flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={loopPreview}
                      onCheckedChange={(v) => setLoopPreview(v === true)}
                      aria-label="Loop preview"
                    />
                    <span className="flex items-center gap-1">
                      <Repeat className="h-4 w-4" /> Loop preview — hear the join repeat
                    </span>
                  </label>
                  {clamped.normalize && Number.isFinite(rendered.afterLufs) && (
                    <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                      Loudness {formatLoudness(rendered.beforeLufs)} →{" "}
                      {formatLoudness(rendered.afterLufs)} (target {RINGTONE_TARGET_LUFS} LUFS
                      {rendered.appliedGainDb !== 0 &&
                        `, ${rendered.appliedGainDb > 0 ? "+" : ""}${rendered.appliedGainDb.toFixed(1)} dB`}
                      ).
                    </p>
                  )}
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => {
                    const out = renderNow();
                    if (out) {
                      requestAnimationFrame(() => {
                        void previewRef.current?.play().catch(() => undefined);
                      });
                    }
                  }}
                >
                  <Play className="mr-1 h-4 w-4" /> Render B and play
                </Button>
              )}
            </div>
          </div>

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
                if (!out) return;
                const blob = encodeMp3Samples(out.channels, source.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, ringtoneFileName(source.name, outputSeconds, "mp3"));
                setTimeout(() => URL.revokeObjectURL(url), 5000);
              }}
            >
              <Download className="mr-1 h-4 w-4" /> MP3 (Android)
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = renderNow();
                if (out) download(out.url, ringtoneFileName(source.name, outputSeconds, "wav"));
              }}
            >
              <Download className="mr-1 h-4 w-4" /> WAV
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

          <div className="rounded-xl border p-3 text-sm">
            <p className="font-medium">Putting it on your phone</p>
            <p className="mt-1 text-muted-foreground">
              <strong className="text-foreground">Android:</strong> download the MP3, then Settings
              → Sound &amp; vibration → Phone ringtone → add/browse and pick the file (wording
              varies by maker; some phones let you set it from the Files or Music app instead).
            </p>
            <p className="mt-1 text-muted-foreground">
              <strong className="text-foreground">iPhone:</strong> iOS only accepts .m4r (AAC,{" "}
              {MAX_RINGTONE_SECONDS}s max) and browsers here can't encode AAC, so Vocalis can't hand
              you a ready .m4r — renaming an MP3 won't work. Two honest routes: import the WAV/MP3
              into GarageBand on the phone and Share → Ringtone, or convert to AAC on a computer,
              rename .m4a to .m4r, and sync it via Finder/iTunes. The {MAX_RINGTONE_SECONDS}s cap
              above keeps either route valid.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
