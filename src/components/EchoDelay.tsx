import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Repeat, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  ECHO_DEFAULTS,
  ECHO_DIVISIONS,
  ECHO_PRESETS,
  echoDelayMs,
  echoFileName,
  echoLabel,
  echoOutputSeconds,
  echoSummary,
  matchingEchoPreset,
  renderEcho,
  sanitizeEcho,
  type EchoDivision,
  type EchoSettings,
} from "@/lib/echo-delay";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Echo & delay maker panel (Studio Sound) — dedicated feedback
 * delay (src/lib/echo-delay, same DSP core as the Effects rack
 * echo) with BPM sync, ping-pong bounce and a labelled tail.
 * Free, in the browser, original never overwritten; signed-out
 * can render/download.
 */

export function EchoDelay({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<EchoSettings>(ECHO_DEFAULTS);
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
  const clean = sanitizeEcho(settings);
  const outDuration = echoOutputSeconds(duration, clean);
  const label = echoLabel(clean);
  const activePreset = matchingEchoPreset(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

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
    const channels = renderEcho(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — echo & delay (${echoSummary(clean)})`,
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
          seconds: Math.max(0.5, outDuration),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Echo and delay maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Repeat className="h-5 w-5 text-primary" /> Echo &amp; delay maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Feedback delay with the full controls: time in milliseconds or synced to BPM,
        feedback for how many repeats, darkening so each bounce loses top end, and
        ping-pong so repeats bounce left-right-left. The render extends past the clip
        end for the echo tail. Honest limits: classic feedback delay, not a modelled
        tape machine or a real space, and high feedback on dense audio turns to wash.
        Free, in your browser, original never overwritten. Nothing leaves this device
        until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and echo it here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Echo preset">
              {ECHO_PRESETS.map((p) => (
                <Button
                  key={p.id}
                  size="sm"
                  variant={activePreset?.id === p.id ? "default" : "outline"}
                  onClick={() => setSettings(p.settings)}
                >
                  {p.name}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Time</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Delay time mode">
              {(
                [
                  ["bpm", "BPM sync"],
                  ["ms", "Milliseconds"],
                ] as const
              ).map(([mode, name]) => (
                <Button
                  key={mode}
                  size="sm"
                  variant={clean.mode === mode ? "default" : "outline"}
                  onClick={() => setSettings((s) => ({ ...s, mode }))}
                >
                  {name}
                </Button>
              ))}
            </div>
            <span className="text-muted-foreground tabular-nums">= {echoDelayMs(clean)} ms</span>
          </div>

          {clean.mode === "bpm" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="flex justify-between font-medium">
                  Tempo <span className="tabular-nums">{clean.bpm} BPM</span>
                </span>
                <input
                  type="range"
                  min={40}
                  max={240}
                  step={1}
                  value={clean.bpm}
                  onChange={(e) => setSettings((s) => ({ ...s, bpm: Number(e.target.value) }))}
                  className="w-full accent-primary"
                  aria-label="Tempo in BPM"
                />
                <span className="text-muted-foreground">Match your track's tempo.</span>
              </label>
              <label className="block text-sm">
                <span className="font-medium">Division</span>
                <select
                  value={clean.division}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, division: e.target.value as EchoDivision }))
                  }
                  className="mt-1 w-full rounded-md border bg-background px-2 py-1.5"
                  aria-label="Beat division"
                >
                  {ECHO_DIVISIONS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <span className="text-muted-foreground">
                  Dotted eighth is the classic rhythmic bounce.
                </span>
              </label>
            </div>
          ) : (
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Delay time <span className="tabular-nums">{clean.delayMs} ms</span>
              </span>
              <input
                type="range"
                min={30}
                max={2000}
                step={5}
                value={clean.delayMs}
                onChange={(e) => setSettings((s) => ({ ...s, delayMs: Number(e.target.value) }))}
                className="w-full accent-primary"
                aria-label="Delay time in milliseconds"
              />
              <span className="text-muted-foreground">
                Around 110 ms is slapback; 400 ms and up reads as distinct echo.
              </span>
            </label>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            {(
              [
                ["Feedback", "feedback", 0, 90, "How many repeats before they fade."],
                ["Mix", "mix", 0, 80, "How loud the repeats sit under the dry sound."],
                ["Darkening", "damping", 0, 95, "Each repeat loses top end, like a real bounce."],
              ] as const
            ).map(([name, key, min, max, hint]) => (
              <label key={key} className="block text-sm">
                <span className="flex justify-between font-medium">
                  {name}{" "}
                  <span className="tabular-nums">{Math.round(clean[key] * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={1}
                  value={Math.round(clean[key] * 100)}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, [key]: Number(e.target.value) / 100 }))
                  }
                  className="w-full accent-primary"
                  aria-label={name}
                />
                <span className="text-muted-foreground">{hint}</span>
              </label>
            ))}
          </div>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={clean.pingPong}
              onChange={(e) => setSettings((prev) => ({ ...prev, pingPong: e.target.checked }))}
              className="mt-1 accent-primary"
            />
            <span>
              <span className="font-medium">Ping-pong stereo</span>{" "}
              <span className="text-muted-foreground">
                Repeats bounce left-right-left. Mono recordings render stereo out with
                the dry sound centre; headphones show it best.
              </span>
            </span>
          </label>

          <p className="text-sm">{echoSummary(clean)}</p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label} · {formatClock(outDuration)}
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
            {([ "wav", "mp3"] as const).map((ext) => (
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
                  download(url, echoFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Echo {ext.toUpperCase()}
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
