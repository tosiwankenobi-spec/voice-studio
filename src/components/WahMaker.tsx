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
  WAH_DEFAULTS,
  WAH_PRESETS,
  wahFileName,
  wahLabel,
  wahSummary,
  matchingWahPreset,
  renderWah,
  sanitizeWah,
  type WahSettings,
} from "@/lib/wah-maker";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Wah & auto-wah maker panel (Studio Sound) — resonant
 * bandpass sweep: manual position, envelope auto-wah, LFO
 * wah; Funky auto-wah / Slow sweep / Talk-box-ish /
 * Telephone-ish presets (labelled approximations, classic
 * DSP not a modelled pedal or vocoder). Free, in the
 * browser, original never overwritten; signed-out can
 * render/download.
 */

export function WahMaker({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<WahSettings>(WAH_DEFAULTS);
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
  const clean = sanitizeWah(settings);
  const label = wahLabel(clean);
  const activePreset = matchingWahPreset(clean);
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
    const channels = renderWah(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — wah (${wahSummary(clean)})`,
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
      name: "Position",
      value: clean.position,
      display: `${clean.position}%`,
      min: 0, max: 100, step: 1,
      hint: "Heel (dark) to toe (bright). Parked spot in manual, home base in auto/LFO.",
      set: (v: number) => setSettings((s) => ({ ...s, position: v })),
    },
    ...(clean.mode !== "manual"
      ? [{
          name: "Depth",
          value: clean.depth,
          display: `${clean.depth}%`,
          min: 0, max: 100, step: 1,
          hint: "How far the filter travels when it sweeps.",
          set: (v: number) => setSettings((s) => ({ ...s, depth: v })),
        }]
      : []),
    ...(clean.mode === "auto"
      ? [{
          name: "Sensitivity",
          value: clean.sensitivity,
          display: `${clean.sensitivity}%`,
          min: 0, max: 100, step: 1,
          hint: "How hard loud notes kick the filter open.",
          set: (v: number) => setSettings((s) => ({ ...s, sensitivity: v })),
        }]
      : []),
    ...(clean.mode === "lfo"
      ? [{
          name: "Rate",
          value: clean.rate,
          display: `${clean.rate} Hz`,
          min: 0.05, max: 8, step: 0.05,
          hint: "LFO sweep speed — slow drift to fast wobble.",
          set: (v: number) => setSettings((s) => ({ ...s, rate: v })),
        }]
      : []),
    {
      name: "Resonance",
      value: clean.resonance,
      display: `${clean.resonance}%`,
      min: 0, max: 100, step: 1,
      hint: "Peak sharpness — higher honks more, vowel-like.",
      set: (v: number) => setSettings((s) => ({ ...s, resonance: v })),
    },
    {
      name: "Mix",
      value: clean.mix,
      display: `${clean.mix}%`,
      min: 0, max: 100, step: 1,
      hint: "Blend swept against dry. Zero is the original unchanged.",
      set: (v: number) => setSettings((s) => ({ ...s, mix: v })),
    },
  ];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Wah and auto-wah maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Wah &amp; auto-wah maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        A resonant filter that sweeps like a wah pedal. Funky auto-wah lets
        loud notes kick the filter open; Slow sweep drifts it with an LFO;
        Talk-box-ish honks vowel-ish at high resonance; Telephone-ish parks
        it narrow and midrange. Position, depth, sensitivity or rate,
        resonance and mix are yours to tune. Honest limits: classic DSP, not
        a modelled pedal — Talk-box-ish is a filter approximation, not a
        vocoder or a real talk box. Free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and sweep it here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Wah preset">
              {WAH_PRESETS.map((p) => (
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
            <span className="font-medium">Sweep</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Wah sweep mode">
              {([["auto", "Auto-wah (envelope)"], ["lfo", "LFO wah"], ["manual", "Manual position"]] as const).map(([mode, name]) => (
                <Button key={mode} size="sm" variant={clean.mode === mode ? "default" : "outline"}
                  onClick={() => setSettings((s) => ({ ...s, mode }))}>{name}</Button>
              ))}
            </div>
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

          <p className="text-sm">{wahSummary(clean)}</p>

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
                  download(url, wahFileName(source.name, ext));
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
