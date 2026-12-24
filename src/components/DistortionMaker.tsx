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
  DISTORTION_DEFAULTS,
  DISTORTION_PRESETS,
  distortionFileName,
  distortionLabel,
  distortionSummary,
  matchingDistortionPreset,
  renderDistortion,
  sanitizeDistortion,
  type DistortionSettings,
} from "@/lib/distortion-maker";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Distortion & overdrive maker panel (Studio Sound) —
 * waveshaper drive with warm overdrive, tube-ish, fuzz and
 * bit-crush-ish presets (labelled approximations, classic
 * DSP not modelled amps/pedals). Drive, tone, mix; bit depth
 * and sample-rate reduction sliders appear for crush.
 * Free, in the browser, original never overwritten;
 * signed-out can render/download.
 */

export function DistortionMaker({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<DistortionSettings>(DISTORTION_DEFAULTS);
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
  const clean = sanitizeDistortion(settings);
  const label = distortionLabel(clean);
  const activePreset = matchingDistortionPreset(clean);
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
    const channels = renderDistortion(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — distortion (${distortionSummary(clean)})`,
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
      name: "Drive",
      value: clean.drive,
      display: `${clean.drive}%`,
      min: 0,
      max: 100,
      step: 1,
      hint: "How hard the waveshaper is pushed. Zero is the original unchanged.",
      set: (v: number) => setSettings((s) => ({ ...s, drive: v })),
    },
    {
      name: "Tone",
      value: clean.tone,
      display: `${clean.tone > 0 ? "+" : ""}${clean.tone}`,
      min: -50,
      max: 50,
      step: 1,
      hint: "Dark to bright tilt on the driven sound.",
      set: (v: number) => setSettings((s) => ({ ...s, tone: v })),
    },
    {
      name: "Mix",
      value: clean.mix,
      display: `${clean.mix}%`,
      min: 0,
      max: 100,
      step: 1,
      hint: "Blend driven against dry. Lower mix keeps speech intelligible.",
      set: (v: number) => setSettings((s) => ({ ...s, mix: v })),
    },
    ...(clean.character === "crush" || clean.bits < 16 || clean.downsample > 1
      ? [
          {
            name: "Bit depth",
            value: clean.bits,
            display: `${clean.bits}-bit`,
            min: 2,
            max: 16,
            step: 1,
            hint: "Lower bits, coarser steps — the crunch in bit-crush.",
            set: (v: number) => setSettings((s) => ({ ...s, bits: v })),
          },
          {
            name: "Sample-rate reduction",
            value: clean.downsample,
            display: `${clean.downsample}x`,
            min: 1,
            max: 32,
            step: 1,
            hint: "Holds each sample longer, aliasing highs into grit.",
            set: (v: number) => setSettings((s) => ({ ...s, downsample: v })),
          },
        ]
      : []),
  ];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Distortion and overdrive maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Distortion &amp; overdrive maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Waveshaper drive for grit on purpose. Warm overdrive rounds peaks and
        adds harmonic body; Tube-ish shapes asymmetrically for even harmonics;
        Fuzz hard-clips toward a square wave; Bit-crush-ish quantizes and
        reduces the sample rate for retro digital crunch. Drive, tone and mix
        are yours to tune. Honest limits: classic DSP, not modelled amps,
        tubes or pedals — the preset names are approximations, and heavy drive
        wrecks speech intelligibility. For subtle warmth instead, the
        Saturation &amp; warmth tool is the gentler neighbour. Free, in your
        browser, original never overwritten. Nothing leaves this device until
        you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and drive it here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Distortion preset">
              {DISTORTION_PRESETS.map((p) => (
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

          <p className="text-sm">{distortionSummary(clean)}</p>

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
                  download(url, distortionFileName(source.name, ext));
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
