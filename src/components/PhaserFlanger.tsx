import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioLines, Download, Layers, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import {
  PHASER_FLANGER_DEFAULTS,
  PHASER_FLANGER_PRESETS,
  phaserFlangerFileName,
  phaserFlangerLabel,
  phaserFlangerSummary,
  matchingPhaserFlangerPreset,
  renderPhaserFlanger,
  sanitizePhaserFlanger,
  type PhaserFlangerSettings,
} from "@/lib/phaser-flanger";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Phaser & flanger maker panel (Studio Sound) — flanger is a
 * short modulated delay (0.1–10 ms) sweeping a comb of
 * notches; phaser is a 4/6/8-stage allpass cascade gliding a
 * few notches. Rate, depth, feedback, mix. Classic DSP, not
 * modelled hardware. Free, in the browser, original never
 * overwritten; signed-out can render/download.
 */

export function PhaserFlanger({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<PhaserFlangerSettings>(PHASER_FLANGER_DEFAULTS);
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
  const clean = sanitizePhaserFlanger(settings);
  const label = phaserFlangerLabel(clean);
  const activePreset = matchingPhaserFlangerPreset(clean);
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
    const channels = renderPhaserFlanger(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — phaser/flanger (${phaserFlangerSummary(clean)})`,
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
          seconds: Math.max(0.5, duration),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const sliders = [
    {
      name: "Rate",
      value: clean.rateHz,
      display: `${clean.rateHz.toFixed(2)} Hz`,
      min: 0.05,
      max: 8,
      step: 0.01,
      hint: "How fast the notches sweep. Slow is a whoosh, fast is a wobble.",
      set: (v: number) => setSettings((s) => ({ ...s, rateHz: v })),
    },
    {
      name: "Depth",
      value: Math.round(clean.depth * 100),
      display: `${Math.round(clean.depth * 100)}%`,
      min: 0,
      max: 100,
      step: 1,
      hint:
        clean.mode === "flanger"
          ? "How far the delay sweeps, up to 10 ms."
          : "How wide the notches glide through the spectrum.",
      set: (v: number) => setSettings((s) => ({ ...s, depth: v / 100 })),
    },
    ...(clean.mode === "phaser"
      ? [
          {
            name: "Stages",
            value: clean.stages,
            display: `${clean.stages}`,
            min: 4,
            max: 8,
            step: 2,
            hint: "Allpass stages: 4 is chewy funk, 8 is deep and woozy.",
            set: (v: number) => setSettings((s) => ({ ...s, stages: v })),
          },
        ]
      : []),
    {
      name: "Mix",
      value: Math.round(clean.mix * 100),
      display: `${Math.round(clean.mix * 100)}%`,
      min: 0,
      max: 80,
      step: 1,
      hint: "50% gives the deepest notches; less is subtler.",
      set: (v: number) => setSettings((s) => ({ ...s, mix: v / 100 })),
    },
    {
      name: "Feedback",
      value: Math.round(clean.feedback * 100),
      display: `${Math.round(clean.feedback * 100)}%`,
      min: 0,
      max: 85,
      step: 1,
      hint: "Sharpens the notches into resonance; high values can whistle.",
      set: (v: number) => setSettings((s) => ({ ...s, feedback: v / 100 })),
    },
  ];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Phaser and flanger maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Phaser &amp; flanger maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        The two sweeping-notch classics in one panel. Flanger mixes a very short
        modulated delay (0.1–10 ms) with your sound so a comb of notches sweeps
        through it — with feedback, the jet-plane whoosh. Phaser runs 4, 6 or 8
        allpass stages so a few notches glide up and down — subtler and chewier,
        the funk-guitar sound. Presets: Jet flanger, Slow phaser, Funk phaser and
        Underwater. Honest limits: classic DSP, not modelled hardware, and high
        feedback can whistle on steady tones. Free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and sweep some notches through it here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Mode</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Effect mode">
              {(["flanger", "phaser"] as const).map((mode) => (
                <Button
                  key={mode}
                  size="sm"
                  variant={clean.mode === mode ? "default" : "outline"}
                  onClick={() => setSettings((s) => ({ ...s, mode }))}
                >
                  {mode === "flanger" ? "Flanger" : "Phaser"}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Phaser and flanger preset">
              {PHASER_FLANGER_PRESETS.map((p) => (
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

          <p className="text-sm">{phaserFlangerSummary(clean)}</p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label} · {formatClock(duration)}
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
                  download(url, phaserFlangerFileName(source.name, ext));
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
