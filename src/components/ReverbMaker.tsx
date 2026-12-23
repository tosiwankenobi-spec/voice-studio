import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioLines, Download, Layers, Play, Save } from "lucide-react";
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
  REVERB_DEFAULTS,
  REVERB_PRESETS,
  matchingReverbPreset,
  renderReverb,
  reverbFileName,
  reverbLabel,
  reverbOutputSeconds,
  reverbSummary,
  sanitizeReverb,
  type ReverbSettings,
} from "@/lib/reverb-maker";
import { errorMessage } from "@/lib/timeline";

/**
 * Reverb maker panel (Studio Sound) — dedicated convolution
 * reverb (src/lib/reverb-maker, generated impulses shaped per
 * space) with decay, pre-delay, damping, mix and width.
 * Free, in the browser, original never overwritten; signed-out
 * can render/download.
 */

export function ReverbMaker({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<ReverbSettings>(REVERB_DEFAULTS);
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
  const clean = sanitizeReverb(settings);
  const outDuration = reverbOutputSeconds(duration, clean);
  const label = reverbLabel(clean);
  const activePreset = matchingReverbPreset(clean);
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
    const channels = renderReverb(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — reverb (${reverbSummary(clean)})`,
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

  const sliders = [
    {
      name: "Decay",
      value: clean.decaySec,
      display: `${clean.decaySec.toFixed(1)}s`,
      min: 0.3,
      max: 8,
      step: 0.1,
      hint: "How long the tail rings after the sound stops.",
      set: (v: number) => setSettings((s) => ({ ...s, decaySec: v })),
    },
    {
      name: "Pre-delay",
      value: clean.preDelayMs,
      display: `${clean.preDelayMs} ms`,
      min: 0,
      max: 200,
      step: 1,
      hint: "Gap before the wash starts — keeps words clear of the tail.",
      set: (v: number) => setSettings((s) => ({ ...s, preDelayMs: v })),
    },
    {
      name: "Mix",
      value: Math.round(clean.mix * 100),
      display: `${Math.round(clean.mix * 100)}%`,
      min: 0,
      max: 80,
      step: 1,
      hint: "How loud the wash sits against the dry sound.",
      set: (v: number) => setSettings((s) => ({ ...s, mix: v / 100 })),
    },
    {
      name: "Damping",
      value: Math.round(clean.damping * 100),
      display: `${Math.round(clean.damping * 100)}%`,
      min: 0,
      max: 95,
      step: 1,
      hint: "Higher makes the tail darker, like soft furnishings.",
      set: (v: number) => setSettings((s) => ({ ...s, damping: v / 100 })),
    },
    {
      name: "Width",
      value: Math.round(clean.width * 100),
      display: `${Math.round(clean.width * 100)}%`,
      min: 0,
      max: 100,
      step: 1,
      hint: "Stereo spread of the wash. Mono renders stereo out.",
      set: (v: number) => setSettings((s) => ({ ...s, width: v / 100 })),
    },
  ];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Reverb maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Reverb maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Convolution reverb with the full controls: space presets from small room to
        cathedral (plus plate-ish and spring-ish approximations), decay, pre-delay so
        words stay clear, damping for a darker tail, mix and stereo width. The render
        extends past the clip end so the tail rings out. Honest limits: the impulses
        are generated, not recordings of real spaces — smooth wash, no recognisable
        architecture. Free, in your browser, original never overwritten. Nothing leaves
        this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and put it in a space here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Space</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Reverb space">
              {REVERB_PRESETS.map((p) => (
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

          <p className="text-sm">{reverbSummary(clean)}</p>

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
                  download(url, reverbFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Reverb {ext.toUpperCase()}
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
