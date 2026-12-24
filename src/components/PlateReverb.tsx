import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Waves, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import {
  PLATE_DEFAULTS,
  PLATE_PRESETS,
  matchingPlatePreset,
  renderPlate,
  sanitizePlate,
  plateFileName,
  plateLabel,
  plateSummary,
  plateTailSeconds,
  type PlateSettings,
} from "@/lib/plate-reverb";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Plate reverb maker panel (Studio Sound) — dense bright
 * Dattorro-style figure-eight tank; Vocal plate / Snare
 * plate / Vintage dark plate / Ambient wash presets.
 * Classic DSP approximation, not a modelled plate. Free, in the browser,
 * original never overwritten; signed-out can render/download.
 */

export function PlateReverb({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<PlateSettings>(PLATE_DEFAULTS);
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
  const clean = sanitizePlate(settings);
  const label = plateLabel(clean);
  const activePreset = matchingPlatePreset(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;
  const renderedDuration = duration + plateTailSeconds(clean);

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
    const channels = renderPlate(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — plate reverb (${plateSummary(clean)})`,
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
          seconds: Math.max(0.5, renderedDuration),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const sliders = [
    {
      name: "Decay",
      value: clean.decay,
      display: `${clean.decay}%`,
      min: 0, max: 100, step: 1,
      hint: "How long the plate rings. Low is a short drum plate; high washes for seconds.",
      set: (v: number) => setSettings((s) => ({ ...s, decay: v })),
    },
    {
      name: "Pre-delay",
      value: clean.preDelayMs,
      display: `${clean.preDelayMs} ms`,
      min: 0, max: 200, step: 1,
      hint: "Gap before the wash starts, so words stay clear of the plate.",
      set: (v: number) => setSettings((s) => ({ ...s, preDelayMs: v })),
    },
    {
      name: "Tone",
      value: clean.tone,
      display: `${clean.tone > 0 ? "+" : ""}${clean.tone}`,
      min: -50, max: 50, step: 1,
      hint: "Dark plates sit behind the voice; bright plates shine upfront.",
      set: (v: number) => setSettings((s) => ({ ...s, tone: v })),
    },
    {
      name: "Mix",
      value: clean.mix,
      display: `${clean.mix}%`,
      min: 0, max: 100, step: 1,
      hint: "Plate level against the full dry signal. Zero is unchanged.",
      set: (v: number) => setSettings((s) => ({ ...s, mix: v })),
    },
  ];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Plate reverb maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Waves className="h-5 w-5 text-primary" /> Plate reverb maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        The dense, bright studio plate behind classic vocals and
        snares — a figure-eight tank that builds a smooth wash
        with no obvious echoes. Vocal plate tucks behind the
        voice; Snare plate is short and snappy; Vintage dark
        plate sits further back; Ambient wash rings long.
        Honest limits: classic DSP approximation, not a modelled
        plate or studio hardware, and presets are labelled
        approximations — for natural rooms use the Reverb maker,
        for splashy drip the Spring reverb maker. Free, in your
        browser, original never overwritten. Nothing leaves this
        device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and add plate reverb here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Plate preset">
              {PLATE_PRESETS.map((p) => (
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
          {activePreset && (
            <p className="text-sm text-muted-foreground">{activePreset.blurb}</p>
          )}

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Tail</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Plate tail">
              <Button
                size="sm"
                variant={clean.extendTail ? "default" : "outline"}
                onClick={() => setSettings((s) => ({ ...s, extendTail: true }))}
              >
                Extend for tail
              </Button>
              <Button
                size="sm"
                variant={!clean.extendTail ? "default" : "outline"}
                onClick={() => setSettings((s) => ({ ...s, extendTail: false }))}
              >
                Same length
              </Button>
            </div>
            <span className="text-muted-foreground">
              Extend lets the plate ring out past the end; same length cuts it.
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {sliders.map((slider) => (
              <label key={slider.name} className="block text-sm">
                <span className="flex justify-between font-medium">
                  {slider.name} <span className="tabular-nums">{slider.display}</span>
                </span>
                <input
                  type="range"
                  min={slider.min}
                  max={slider.max}
                  step={slider.step}
                  value={slider.value}
                  onChange={(e) => slider.set(Number(e.target.value))}
                  className="w-full accent-primary"
                  aria-label={slider.name}
                />
                <span className="text-muted-foreground">{slider.hint}</span>
              </label>
            ))}
          </div>

          <p className="text-sm">{plateSummary(clean)}</p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label} · {formatClock(renderedDuration)}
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
                  download(url, plateFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Effect {ext.toUpperCase()}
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
