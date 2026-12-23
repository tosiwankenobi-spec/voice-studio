import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Waves, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  SLOWED_REVERB_DEFAULTS,
  SLOWED_REVERB_PRESETS,
  slowedReverbFileName,
  slowedReverbLabel,
  slowedOutputSeconds,
  slowedReverbSummary,
  matchingSlowedReverbPreset,
  renderSlowedReverb,
  sanitizeSlowedReverb,
  type SlowedReverbSettings,
} from "@/lib/slowed-reverb";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Slowed + reverb maker panel (Studio Sound) — varispeed
 * slowdown + generated-impulse convolution reverb
 * (src/lib/slowed-reverb). Pitch drops with speed by design.
 * Free, in the browser, original never overwritten;
 * signed-out can render/download.
 */

export function SlowedReverb({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<SlowedReverbSettings>(SLOWED_REVERB_DEFAULTS);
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
  const clean = sanitizeSlowedReverb(settings);
  const label = slowedReverbLabel(clean);
  const activePreset = matchingSlowedReverbPreset(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;
  const monoIn = (source?.channels.length ?? 0) < 2;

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
    const channels = renderSlowedReverb(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — slowed + reverb (${slowedReverbSummary(clean, duration)})`,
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
          seconds: Math.max(0.5, slowedOutputSeconds(duration, clean)),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Slowed + reverb maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Waves className="h-5 w-5 text-primary" /> Slowed + reverb maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        The viral slowed + reverb sound: varispeed slowdown washed in a long generated reverb, with
        a bass shelf for weight. Pitch drops with the speed — that deep, woozy pitch is the sound,
        not a side effect. Honest limits: the reverb is a generated impulse, not a real hall. Only
        transform audio you have the rights to. Free, in your browser, original never overwritten.
        Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and slow it down here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Slowed + reverb preset">
              {SLOWED_REVERB_PRESETS.map((p) => (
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

          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                [
                  "Speed",
                  "speed",
                  0.6,
                  1.4,
                  0.01,
                  `${clean.speed.toFixed(2)}x`,
                  "Below 1x slows and deepens; above 1x is sped-up + reverb.",
                ],
                ["Reverb", "reverb", 0, 100, 1, `${clean.reverb}%`, "Wet level. 0% is dry."],
                [
                  "Reverb decay",
                  "decaySec",
                  0.5,
                  6,
                  0.1,
                  `${clean.decaySec.toFixed(1)}s`,
                  "Tail length; output extends by this much.",
                ],
                ["Bass boost", "bassDb", 0, 12, 1, `+${clean.bassDb} dB`, "Low-end shelf weight."],
              ] as const
            ).map(([name, key, min, max, step, shown, hint]) => (
              <label key={key} className="block text-sm">
                <span className="flex justify-between font-medium">
                  {name} <span className="tabular-nums">{shown}</span>
                </span>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={clean[key]}
                  onChange={(e) => setSettings((s) => ({ ...s, [key]: Number(e.target.value) }))}
                  className="w-full accent-primary"
                  aria-label={name}
                />
                <span className="text-muted-foreground">{hint}</span>
              </label>
            ))}
          </div>

          <p className="text-sm">
            {slowedReverbSummary(clean, duration)}
            {monoIn ? " Mono in, stereo out." : ""}
          </p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label} · {formatClock(slowedOutputSeconds(duration, clean))}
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
                  download(url, slowedReverbFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Slowed {ext.toUpperCase()}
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
