import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Disc3, Download, Layers, Play, Save } from "lucide-react";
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
  TAPE_DEFAULTS,
  TAPE_LIMITS,
  TAPE_MODE_NAMES,
  renderTapeStop,
  sanitizeTape,
  tapeFileName,
  tapeLabel,
  tapeOutputSeconds,
  tapeSummary,
  type TapeCurve,
  type TapeMode,
  type TapeSettings,
} from "@/lib/tape-stop";
import { errorMessage } from "@/lib/timeline";

/**
 * Tape stop & spin-up panel (Studio Sound) — varispeed ramp
 * (src/lib/tape-stop). Honest limits: pitch dives with speed
 * by design, not pitch-preserved, not a DJ scratch. Free, in
 * the browser, original never overwritten; signed-out can
 * render/download.
 */

export function TapeStop({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<TapeSettings>(TAPE_DEFAULTS);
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
  const clean = sanitizeTape(settings);
  const label = tapeLabel(clean);
  const outSeconds = tapeOutputSeconds(duration, clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  // Default the stop point to mid-clip when a new source arrives.
  const sourceUrl = source?.url;
  useEffect(() => {
    if (sourceUrl && duration > 0) {
      setSettings((s) => ({ ...s, pointSec: Math.round(duration * 5) / 10 }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceUrl]);

  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderTapeStop(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — tape stop & spin-up (${tapeSummary(clean, duration)})`,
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
        { title: label, path, seconds: Math.max(0.5, outSeconds), text: source.name },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const slider = (
    name: string,
    value: string,
    min: number,
    max: number,
    step: number,
    current: number,
    onChange: (v: number) => void,
    hint: string,
  ) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {name} <span className="tabular-nums">{value}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={current}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-primary"
        aria-label={name}
      />
      <span className="text-muted-foreground">{hint}</span>
    </label>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Tape stop & spin-up">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Disc3 className="h-5 w-5 text-primary" /> Tape stop &amp; spin-up
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        The record-player stop: playback slows to a halt, pitch diving with speed, then spins
        back up where it left off — or spin up from silence as an intro. Honest varispeed: pitch
        follows speed by design (not pitch-preserved), the slowest moment is rumble, and it is
        not a DJ scratch. Free, in your browser, original never overwritten. Nothing leaves this
        device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and stop the tape here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Mode</span>
            <div className="flex gap-1" role="group" aria-label="Tape mode">
              {(Object.keys(TAPE_MODE_NAMES) as TapeMode[]).map((id) => (
                <Button
                  key={id}
                  size="sm"
                  variant={clean.mode === id ? "default" : "outline"}
                  onClick={() => setSettings((s) => ({ ...s, mode: id }))}
                >
                  {TAPE_MODE_NAMES[id]}
                </Button>
              ))}
            </div>
            <span className="font-medium">Curve</span>
            <div className="flex gap-1" role="group" aria-label="Ramp curve">
              {(
                [
                  ["exponential", "Exponential"],
                  ["linear", "Linear"],
                ] as [TapeCurve, string][]
              ).map(([id, name]) => (
                <Button
                  key={id}
                  size="sm"
                  variant={clean.curve === id ? "default" : "outline"}
                  onClick={() => setSettings((s) => ({ ...s, curve: id }))}
                >
                  {name}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {clean.mode !== "spin-intro" &&
              slider(
                "Stop point",
                `${clean.pointSec.toFixed(1)}s`,
                0,
                Math.max(0.1, Math.round(duration * 10) / 10),
                0.1,
                Math.min(clean.pointSec, duration),
                (v) => setSettings((s) => ({ ...s, pointSec: v })),
                "Where the slowdown begins. At the very end, nothing changes.",
              )}
            {slider(
              "Ramp time",
              `${clean.rampSec.toFixed(1)}s`,
              TAPE_LIMITS.rampSec.min,
              TAPE_LIMITS.rampSec.max,
              0.1,
              clean.rampSec,
              (v) => setSettings((s) => ({ ...s, rampSec: v })),
              "How long the stop (and spin-up) takes. Short = DJ cut, long = dying batteries.",
            )}
            {clean.mode === "stop-spin" &&
              slider(
                "Held silence",
                `${clean.holdSec.toFixed(1)}s`,
                TAPE_LIMITS.holdSec.min,
                TAPE_LIMITS.holdSec.max,
                0.1,
                clean.holdSec,
                (v) => setSettings((s) => ({ ...s, holdSec: v })),
                "Dead air at full stop before it spins back up.",
              )}
          </div>

          <p className="text-sm">{tapeSummary(clean, duration)}</p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label} · {formatClock(outSeconds)}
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
            {(["wav", "mp3"] as const).map((ext) => (
              <Button
                key={ext}
                size="sm"
                variant="outline"
                onClick={() => {
                  const out = renderNow();
                  if (!out) return;
                  const blob =
                    ext === "wav" ? out.blob : encodeMp3Samples(out.channels, source.sampleRate);
                  const url = URL.createObjectURL(blob);
                  download(url, tapeFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Tape stop {ext.toUpperCase()}
              </Button>
            ))}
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
