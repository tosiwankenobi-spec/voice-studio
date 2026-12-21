import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Repeat, Rewind, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import {
  DEFAULT_REVERSE_LOOP,
  MAX_CROSSFADE_MS,
  MAX_LOOP_FADE_SECONDS,
  MAX_REPEATS,
  MIN_REPEATS,
  loopUnit,
  renderReverseLoop,
  reverseLoopFileName,
  reverseLoopLabel,
  reverseLoopOutputSamples,
  sanitizeReverseLoop,
  type ReverseLoopSettings,
} from "@/lib/reverse-loop";
import { errorMessage } from "@/lib/timeline";

/**
 * Reverse & loop maker panel (Studio Sound page) — backwards
 * playback, seamless loops with join crossfades, ping-pong passes
 * and silence auto-trim, free and entirely in the browser
 * (src/lib/reverse-loop). Nothing leaves the device until Save,
 * the original is never overwritten, signed-out users can render
 * and download.
 */

export function ReverseLoop({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<ReverseLoopSettings>(DEFAULT_REVERSE_LOOP);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeReverseLoop(settings);
  const duration = source?.seconds ?? 0;
  const unitSeconds = source
    ? loopUnit(source.channels, source.sampleRate, clean.mode === "loop" && clean.autoTrim)[0]!
        .length / source.sampleRate
    : 0;
  const outputSeconds = source
    ? reverseLoopOutputSamples(
        clean,
        Math.round(unitSeconds * source.sampleRate),
        source.sampleRate,
      ) / source.sampleRate
    : 0;
  const trimmedSeconds = clean.mode === "loop" && clean.autoTrim ? duration - unitSeconds : 0;
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;
  const label = reverseLoopLabel(clean);

  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  const patch = (p: Partial<ReverseLoopSettings>) =>
    setSettings((prev) => sanitizeReverseLoop({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderReverseLoop(source.channels, source.sampleRate, clean);
    const blob = encodeWavSamples(channels, source.sampleRate);
    const next = { key: renderKey, channels, blob, url: URL.createObjectURL(blob) };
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
        text: `${source.name} — ${label.toLowerCase()}, ${formatClock(outputSeconds)}`,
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
          title: label,
          path,
          seconds: Math.max(0.5, outputSeconds),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Reverse and loop maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Repeat className="h-5 w-5 text-primary" /> Reverse &amp; loop maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Play the recording backwards, or repeat it as a seamless loop — join crossfades hide the
        seams, ping-pong runs forward then backwards. Free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and reverse or loop it.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Mode">
            <Button
              size="sm"
              variant={clean.mode === "loop" ? "default" : "outline"}
              onClick={() => patch({ mode: "loop" })}
            >
              <Repeat className="mr-1 h-4 w-4" /> Loop
            </Button>
            <Button
              size="sm"
              variant={clean.mode === "reverse" ? "default" : "outline"}
              onClick={() => patch({ mode: "reverse" })}
            >
              <Rewind className="mr-1 h-4 w-4" /> Reverse
            </Button>
          </div>

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {label} · runs{" "}
            <strong>{formatClock(outputSeconds)}</strong>
            {trimmedSeconds > 0.05 &&
              ` (auto-trim removes ${trimmedSeconds.toFixed(1)}s of silent head/tail first)`}
          </p>

          {clean.mode === "loop" && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="flex justify-between font-medium">
                    {clean.pingPong ? "Passes" : "Repeats"}{" "}
                    <span className="tabular-nums">x{clean.repeats}</span>
                  </span>
                  <input
                    type="range"
                    min={MIN_REPEATS}
                    max={MAX_REPEATS}
                    step={1}
                    value={clean.repeats}
                    onChange={(e) => patch({ repeats: Number(e.target.value) })}
                    className="w-full accent-primary"
                    aria-label="Loop repeats"
                  />
                  <span className="text-muted-foreground">
                    {clean.pingPong
                      ? "Forward, reversed, forward… each pass counts once."
                      : "How many times the clip plays."}
                  </span>
                </label>
                <label className="block text-sm">
                  <span className="flex justify-between font-medium">
                    Join crossfade <span className="tabular-nums">{clean.crossfadeMs} ms</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={MAX_CROSSFADE_MS}
                    step={10}
                    value={clean.crossfadeMs}
                    onChange={(e) => patch({ crossfadeMs: Number(e.target.value) })}
                    className="w-full accent-primary"
                    aria-label="Join crossfade in milliseconds"
                  />
                  <span className="text-muted-foreground">
                    Overlaps each join so it doesn't click; 0 is a hard cut.
                  </span>
                </label>
                <label className="block text-sm">
                  <span className="flex justify-between font-medium">
                    Fade in <span className="tabular-nums">{clean.fadeInSeconds.toFixed(1)}s</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={MAX_LOOP_FADE_SECONDS}
                    step={0.1}
                    value={clean.fadeInSeconds}
                    onChange={(e) => patch({ fadeInSeconds: Number(e.target.value) })}
                    className="w-full accent-primary"
                    aria-label="Fade in seconds"
                  />
                </label>
                <label className="block text-sm">
                  <span className="flex justify-between font-medium">
                    Fade out{" "}
                    <span className="tabular-nums">{clean.fadeOutSeconds.toFixed(1)}s</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={MAX_LOOP_FADE_SECONDS}
                    step={0.1}
                    value={clean.fadeOutSeconds}
                    onChange={(e) => patch({ fadeOutSeconds: Number(e.target.value) })}
                    className="w-full accent-primary"
                    aria-label="Fade out seconds"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={clean.pingPong}
                    onChange={(e) => patch({ pingPong: e.target.checked })}
                    className="accent-primary"
                  />
                  Ping-pong (forward, reversed, forward…)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={clean.autoTrim}
                    onChange={(e) => patch({ autoTrim: e.target.checked })}
                    className="accent-primary"
                  />
                  Auto-trim silent head/tail before looping
                </label>
              </div>
              <p className="text-sm text-muted-foreground">
                Auto-trim is a simple loudness threshold, not speech-aware — very quiet starts or
                endings can be trimmed. A crossfade hides clicks but can't make mismatched music
                harmonize; ping-pong is the trick for ambient beds.
              </p>
            </>
          )}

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
                <audio ref={previewRef} controls src={rendered.url} className="mt-1 w-full" />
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
                if (out) download(out.url, reverseLoopFileName(source.name, clean, "wav"));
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
                download(url, reverseLoopFileName(source.name, clean, "mp3"));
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
