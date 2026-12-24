import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Repeat, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import {
  SLAPBACK_DEFAULTS,
  SLAPBACK_PRESETS,
  matchingSlapbackPreset,
  renderSlapback,
  sanitizeSlapback,
  slapbackFileName,
  slapbackLabel,
  slapbackSummary,
  slapbackTailSeconds,
  type SlapbackSettings,
} from "@/lib/slapback-delay";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Slapback delay maker panel (Studio Sound) — one short
 * 30-250 ms echo with feedback and repeat tone; Rockabilly /
 * Elvis-ish / Thickener / Dub slap presets. Classic delay
 * line, not a modelled tape machine. Free, in the browser,
 * original never overwritten; signed-out can render/download.
 */

export function SlapbackDelay({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<SlapbackSettings>(SLAPBACK_DEFAULTS);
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
  const clean = sanitizeSlapback(settings);
  const label = slapbackLabel(clean);
  const activePreset = matchingSlapbackPreset(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;
  const renderedDuration = duration + slapbackTailSeconds(clean);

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
    const channels = renderSlapback(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — slapback delay (${slapbackSummary(clean)})`,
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
      name: "Echo time",
      value: clean.delayMs,
      display: `${clean.delayMs} ms`,
      min: 30, max: 250, step: 1,
      hint: "Under 60 ms thickens; 90-140 ms is the classic slap; past 180 ms you hear separate bounces.",
      set: (v: number) => setSettings((s) => ({ ...s, delayMs: v })),
    },
    {
      name: "Feedback",
      value: clean.feedback,
      display: `${clean.feedback}%`,
      min: 0, max: 60, step: 1,
      hint: "How many decaying repeats. Zero is a single bounce; high values trail off dub-style.",
      set: (v: number) => setSettings((s) => ({ ...s, feedback: v })),
    },
    {
      name: "Tone",
      value: clean.tone,
      display: `${clean.tone > 0 ? "+" : ""}${clean.tone}`,
      min: -50, max: 50, step: 1,
      hint: "Dark repeats sit behind the voice; bright repeats stay upfront and splashy.",
      set: (v: number) => setSettings((s) => ({ ...s, tone: v })),
    },
    {
      name: "Mix",
      value: clean.mix,
      display: `${clean.mix}%`,
      min: 0, max: 100, step: 1,
      hint: "Echo level against the full dry signal. Zero is unchanged.",
      set: (v: number) => setSettings((s) => ({ ...s, mix: v })),
    },
  ];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Slapback delay maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Repeat className="h-5 w-5 text-primary" /> Slapback delay maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        One short echo that bounces straight back — the rockabilly
        guitar and early Elvis vocal sound. Rockabilly is the classic
        120 ms slap; Elvis-ish is brighter and tighter; Thickener
        fattens a thin voice with no audible echo; Dub slap trails a
        few dark repeats. Honest limits: classic feedback delay line,
        not a modelled tape machine or studio room, and Elvis-ish is
        an approximation. For long rhythmic repeats use Echo &amp;
        delay. Free, in your browser, original never overwritten.
        Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and add slapback here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Slapback preset">
              {SLAPBACK_PRESETS.map((p) => (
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
            <div className="flex flex-wrap gap-1" role="group" aria-label="Slapback tail">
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
              Extend lets repeats ring out past the end; same length cuts them.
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

          <p className="text-sm">{slapbackSummary(clean)}</p>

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
                  download(url, slapbackFileName(source.name, ext));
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
