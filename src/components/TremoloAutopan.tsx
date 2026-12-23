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
  TREMOLO_DEFAULTS,
  TREMOLO_PRESETS,
  matchingTremoloPreset,
  renderTremolo,
  sanitizeTremolo,
  tremoloFileName,
  tremoloLabel,
  tremoloRateHz,
  tremoloSummary,
  type TremoloDivision,
  type TremoloMode,
  type TremoloSettings,
  type TremoloWaveform,
} from "@/lib/tremolo-autopan";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Tremolo & auto-pan maker panel (Studio Sound) — one LFO
 * pulsing the volume (tremolo), swinging the stereo position
 * (auto-pan), or both. Rate in Hz or BPM-synced divisions,
 * sine/triangle/soft-square LFO, left/right phase offset.
 * Classic modulation, not modelled hardware. Free, in the
 * browser, original never overwritten; signed-out can
 * render/download.
 */

const MODES: { id: TremoloMode; name: string }[] = [
  { id: "tremolo", name: "Tremolo" },
  { id: "autopan", name: "Auto-pan" },
  { id: "both", name: "Both" },
];

const WAVEFORMS: { id: TremoloWaveform; name: string }[] = [
  { id: "sine", name: "Sine" },
  { id: "triangle", name: "Triangle" },
  { id: "square", name: "Square (soft)" },
];

const DIVISIONS: TremoloDivision[] = ["1/4", "1/8", "1/16"];

export function TremoloAutopan({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<TremoloSettings>(TREMOLO_DEFAULTS);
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
  const clean = sanitizeTremolo(settings);
  const label = tremoloLabel(clean);
  const activePreset = matchingTremoloPreset(clean);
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
    const channels = renderTremolo(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — tremolo/auto-pan (${tremoloSummary(clean)})`,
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
    ...(clean.sync
      ? [
          {
            name: "Tempo",
            value: clean.bpm,
            display: `${clean.bpm} BPM · ${clean.division} = ${tremoloRateHz(clean).toFixed(2)} Hz`,
            min: 40,
            max: 240,
            step: 1,
            hint: "The pulse locks to this tempo at the chosen division.",
            set: (v: number) => setSettings((s) => ({ ...s, bpm: v })),
          },
        ]
      : [
          {
            name: "Rate",
            value: clean.rateHz,
            display: `${clean.rateHz.toFixed(2)} Hz`,
            min: 0.05,
            max: 16,
            step: 0.01,
            hint: "How fast the pulse or swing cycles. Slow is a swell, fast is a chop.",
            set: (v: number) => setSettings((s) => ({ ...s, rateHz: v })),
          },
        ]),
    {
      name: "Depth",
      value: Math.round(clean.depth * 100),
      display: `${Math.round(clean.depth * 100)}%`,
      min: 0,
      max: 100,
      step: 1,
      hint:
        clean.mode === "autopan"
          ? "How far the sound swings toward each speaker."
          : "How deep the volume dips. 100% reaches silence at the trough.",
      set: (v: number) => setSettings((s) => ({ ...s, depth: v / 100 })),
    },
    ...(clean.mode !== "autopan"
      ? [
          {
            name: "Stereo phase offset",
            value: clean.phaseOffsetDeg,
            display: `${clean.phaseOffsetDeg}°`,
            min: 0,
            max: 180,
            step: 1,
            hint: "0° pulses both sides together; 180° alternates left and right.",
            set: (v: number) => setSettings((s) => ({ ...s, phaseOffsetDeg: v })),
          },
        ]
      : []),
  ];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Tremolo and auto-pan maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Tremolo &amp; auto-pan maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        One LFO, two classic movement effects. Tremolo pulses the volume up and
        down — surf guitar throb, organ swell, rhythmic chopper gate. Auto-pan
        swings the sound left and right across the stereo field. Run both at
        once for a pulse that travels. Rate in Hz or synced to a BPM at quarter,
        eighth or sixteenth notes, with sine, triangle or soft-square LFO shapes
        and a left/right phase offset. Presets: Gentle tremolo, Surf tremolo,
        Chopper and Wide auto-pan. Honest limits: classic modulation, not
        modelled hardware; deep fast settings chop speech up, and auto-pan needs
        stereo playback. Free, in your browser, original never overwritten.
        Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and set it pulsing or swinging here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Mode</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Effect mode">
              {MODES.map((mode) => (
                <Button
                  key={mode.id}
                  size="sm"
                  variant={clean.mode === mode.id ? "default" : "outline"}
                  onClick={() => setSettings((s) => ({ ...s, mode: mode.id }))}
                >
                  {mode.name}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Tremolo preset">
              {TREMOLO_PRESETS.map((p) => (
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
            <span className="font-medium">LFO shape</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="LFO waveform">
              {WAVEFORMS.map((wave) => (
                <Button
                  key={wave.id}
                  size="sm"
                  variant={clean.waveform === wave.id ? "default" : "outline"}
                  onClick={() => setSettings((s) => ({ ...s, waveform: wave.id }))}
                >
                  {wave.name}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Rate</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Rate mode">
              <Button
                size="sm"
                variant={!clean.sync ? "default" : "outline"}
                onClick={() => setSettings((s) => ({ ...s, sync: false }))}
              >
                Hz
              </Button>
              <Button
                size="sm"
                variant={clean.sync ? "default" : "outline"}
                onClick={() => setSettings((s) => ({ ...s, sync: true }))}
              >
                BPM sync
              </Button>
              {clean.sync &&
                DIVISIONS.map((division) => (
                  <Button
                    key={division}
                    size="sm"
                    variant={clean.division === division ? "default" : "outline"}
                    onClick={() => setSettings((s) => ({ ...s, division }))}
                  >
                    {division}
                  </Button>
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

          <p className="text-sm">{tremoloSummary(clean)}</p>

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
                  download(url, tremoloFileName(source.name, ext));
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
