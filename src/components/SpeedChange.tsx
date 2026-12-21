import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Gauge, Layers, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock, parseClockInput } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import {
  MAX_SPEED,
  MIN_SPEED,
  SPEED_PRESETS,
  clampSpeed,
  formatSpeed,
  renderSpeedChange,
  speedDuration,
  speedFileName,
  speedForTarget,
  speedLabel,
  type SpeedMode,
} from "@/lib/speed-change";
import { errorMessage } from "@/lib/timeline";

/**
 * Speed changer panel (Studio Sound page) — speed a recording up or
 * slow it down free, entirely in the browser. Two honest modes:
 * keep pitch (overlap-add time-stretch; artefacts grow at the
 * extremes) or pitch shifts (resampling — faster is chipmunk,
 * slower is deep). Maths/DSP are pure in src/lib/speed-change;
 * nothing leaves the device until Save, the original is never
 * overwritten, signed-out users can render and download.
 */

export function SpeedChange({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [speed, setSpeed] = useState(1.25);
  const [mode, setMode] = useState<SpeedMode>("keep-pitch");
  const [targetText, setTargetText] = useState<string | null>(null);
  const [targetNote, setTargetNote] = useState<string | null>(null);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const duration = source?.seconds ?? 0;
  const clamped = clampSpeed(speed);
  const newDuration = useMemo(() => speedDuration(duration, clamped), [duration, clamped]);
  const renderKey = source ? `${source.url}|${clamped}|${mode}` : "";
  const previewReady = rendered?.key === renderKey;

  useEffect(() => {
    setSavedPath(null);
    setTargetNote(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  function applyTarget() {
    if (!source || targetText === null) return;
    const target = parseClockInput(targetText);
    if (target === null || target <= 0) {
      setTargetNote("Enter a target length in seconds or m:ss, e.g. 0:45.");
      return;
    }
    const result = speedForTarget(duration, target);
    setSpeed(result.speed);
    setTargetNote(
      result.clamped
        ? `${formatClock(target)} would need a speed outside ${MIN_SPEED}x–${MAX_SPEED}x, so this uses ${formatSpeed(result.speed)} and lands at ${formatClock(result.achievedSeconds)}.`
        : `${formatClock(duration)} → ${formatClock(target)} is ${formatSpeed(result.speed)}.`,
    );
  }

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderSpeedChange(source.channels, clamped, mode);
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
        reader.onerror = () => reject(new Error("Couldn't read the speed-changed audio."));
        reader.readAsDataURL(out.blob);
      });
      const label = speedLabel(clamped, mode);
      const saved = await saveClip({
        dataUrl,
        voice: label,
        text: `${source.name} — ${formatSpeed(clamped)} ${
          mode === "keep-pitch" ? "with pitch kept" : "with pitch shifted"
        }, ${formatClock(duration)} → ${formatClock(newDuration)}`,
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
          title: speedLabel(clamped, mode),
          path,
          seconds: Math.max(0.5, newDuration),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Speed changer">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Gauge className="h-5 w-5 text-primary" /> Speed changer
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Speed the recording above up or slow it down — free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and pick a speed.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · at{" "}
            <strong>{formatSpeed(clamped)}</strong> it runs{" "}
            <strong>{formatClock(newDuration)}</strong>
          </p>

          <div>
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Speed <span>{formatSpeed(clamped)}</span>
              </span>
              <input
                type="range"
                min={MIN_SPEED}
                max={MAX_SPEED}
                step={0.05}
                value={clamped}
                onChange={(e) => {
                  setSpeed(Number(e.target.value));
                  setTargetNote(null);
                }}
                className="w-full accent-primary"
                aria-label="Playback speed multiplier"
              />
            </label>
            <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Speed presets">
              {SPEED_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  size="sm"
                  variant={clamped === preset ? "default" : "outline"}
                  onClick={() => {
                    setSpeed(preset);
                    setTargetNote(null);
                  }}
                >
                  {formatSpeed(preset)}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <label className="block text-sm">
              <span className="font-medium">Or fit to a target length</span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="e.g. 0:45"
                value={targetText ?? ""}
                onChange={(e) => setTargetText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") applyTarget();
                }}
                className="mt-1 w-32 rounded-md border bg-background px-2 py-1.5 tabular-nums"
                aria-label="Target length in seconds or minutes:seconds"
              />
            </label>
            <Button size="sm" variant="outline" onClick={applyTarget}>
              Set speed from target
            </Button>
          </div>
          {targetNote && <p className="text-sm text-muted-foreground">{targetNote}</p>}

          <fieldset>
            <legend className="text-sm font-medium">Mode</legend>
            <div className="mt-1 grid gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer gap-2 rounded-xl border p-3 text-sm">
                <input
                  type="radio"
                  name="speed-mode"
                  checked={mode === "keep-pitch"}
                  onChange={() => setMode("keep-pitch")}
                  className="mt-0.5 accent-primary"
                />
                <span>
                  <span className="font-medium">Keep pitch</span>
                  <span className="block text-muted-foreground">
                    Time-stretch: the voice stays itself. Artefacts grow at the extremes — past
                    about 1.5x or under 0.7x it can sound echoey.
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer gap-2 rounded-xl border p-3 text-sm">
                <input
                  type="radio"
                  name="speed-mode"
                  checked={mode === "pitch-shift"}
                  onChange={() => setMode("pitch-shift")}
                  className="mt-0.5 accent-primary"
                />
                <span>
                  <span className="font-medium">Pitch shifts</span>
                  <span className="block text-muted-foreground">
                    Resampling: faster is chipmunk, slower is deep. Clean, but the voice changes.
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {speedLabel(clamped, mode)} · {formatClock(newDuration)}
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
                if (out) download(out.url, speedFileName(source.name, clamped, mode, "wav"));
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
                download(url, speedFileName(source.name, clamped, mode, "mp3"));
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
