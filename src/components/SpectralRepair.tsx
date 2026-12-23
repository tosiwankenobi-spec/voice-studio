import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Eraser, Layers, Play, Save, Undo2, X } from "lucide-react";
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
  computeSpectrogram,
  dbToUnit,
  formatHz,
  fractionToFreq,
  freqToFraction,
  spectrogramColor,
} from "@/lib/spectrogram";
import {
  DEFAULT_SPECTRAL_REPAIR,
  MAX_REPAIR_REGIONS,
  renderSpectralRepair,
  sanitizeRegion,
  sanitizeSpectralRepair,
  SPECTRAL_GUIDES,
  spectralRepairFileName,
  spectralRepairLabel,
  spectralRepairSummary,
  type RepairRegion,
  type SpectralGuideId,
  type SpectralRepairSettings,
} from "@/lib/spectral-repair";
import { errorMessage } from "@/lib/timeline";

/**
 * Spectral repair panel (Studio Sound page) — drag-select a
 * time × frequency region on the spectrogram and interpolate it
 * away. Pure DSP in src/lib/spectral-repair, free and entirely
 * in the browser. Nothing leaves the device until Save; original
 * never overwritten; signed-out can render + download.
 */
export function SpectralRepair({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<SpectralRepairSettings>(DEFAULT_SPECTRAL_REPAIR);
  const [guide, setGuide] = useState<SpectralGuideId | null>(null);
  const [regions, setRegions] = useState<RepairRegion[]>([]);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    residualUrl: string;
    treatedFraction: number;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const clean = sanitizeSpectralRepair(settings);
  const duration = source?.seconds ?? 0;
  const label = spectralRepairLabel(regions);
  const renderKey = source
    ? `${source.url}|${JSON.stringify(clean)}|${JSON.stringify(regions)}`
    : "";
  const previewReady = rendered?.key === renderKey;

  // New recording = new spectrogram; old regions don't carry over.
  useEffect(() => {
    setRegions([]);
    setDrag(null);
  }, [source?.url]);
  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) {
        URL.revokeObjectURL(rendered.url);
        URL.revokeObjectURL(rendered.residualUrl);
      }
    },
    [rendered],
  );

  const spectrogram = useMemo(
    () => (source ? computeSpectrogram(source.channels, source.sampleRate, 2048) : null),
    [source],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !spectrogram || !spectrogram.frames) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = canvas;
    const img = ctx.createImageData(width, height);
    const maxHz = Math.min(20_000, spectrogram.sampleRate / 2);
    for (let x = 0; x < width; x++) {
      const frame = Math.min(spectrogram.frames - 1, Math.floor((x / width) * spectrogram.frames));
      for (let y = 0; y < height; y++) {
        const frac = 1 - y / height;
        const hz = fractionToFreq(frac, 20, maxHz);
        const bin = Math.min(spectrogram.bins - 1, Math.max(0, Math.round(hz / spectrogram.binHz)));
        const db = spectrogram.db[frame * spectrogram.bins + bin]!;
        const [r, g, b] = spectrogramColor(dbToUnit(db, -80, 0));
        const idx = (y * width + x) * 4;
        img.data[idx] = r;
        img.data[idx + 1] = g;
        img.data[idx + 2] = b;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [spectrogram]);

  const patch = (p: Partial<SpectralRepairSettings>) => {
    setGuide(null);
    setSettings((prev) => sanitizeSpectralRepair({ ...prev, ...p }));
  };

  function pointFrac(e: React.PointerEvent) {
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  }

  function commitDrag(d: { x0: number; y0: number; x1: number; y1: number }) {
    if (!source) return;
    if (Math.abs(d.x1 - d.x0) < 0.005 || Math.abs(d.y1 - d.y0) < 0.01) return;
    const maxHz = Math.min(20_000, source.sampleRate / 2);
    const region = sanitizeRegion(
      {
        startSec: Math.min(d.x0, d.x1) * duration,
        endSec: Math.max(d.x0, d.x1) * duration,
        lowHz: fractionToFreq(1 - Math.max(d.y0, d.y1), 20, maxHz),
        highHz: fractionToFreq(1 - Math.min(d.y0, d.y1), 20, maxHz),
      },
      duration,
    );
    if (!region) return;
    setRegions((prev) => {
      if (prev.length >= MAX_REPAIR_REGIONS) {
        toast.error(`Up to ${MAX_REPAIR_REGIONS} regions — remove one first.`);
        return prev;
      }
      return [...prev, region];
    });
  }

  function regionStyle(r: RepairRegion): React.CSSProperties {
    const maxHz = source ? Math.min(20_000, source.sampleRate / 2) : 20_000;
    const left = duration > 0 ? (r.startSec / duration) * 100 : 0;
    const width = duration > 0 ? ((r.endSec - r.startSec) / duration) * 100 : 0;
    const top = (1 - freqToFraction(r.highHz, 20, maxHz)) * 100;
    const height = (freqToFraction(r.highHz, 20, maxHz) - freqToFraction(r.lowHz, 20, maxHz)) * 100;
    return { left: `${left}%`, width: `${width}%`, top: `${top}%`, height: `${height}%` };
  }

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderSpectralRepair(source.channels, source.sampleRate, regions, clean);
    const blob = encodeWavSamples(result.channels, source.sampleRate);
    const residualBlob = encodeWavSamples(result.residual, source.sampleRate);
    const next = {
      key: renderKey,
      channels: result.channels,
      blob,
      url: URL.createObjectURL(blob),
      residualUrl: URL.createObjectURL(residualBlob),
      treatedFraction: result.treatedFraction,
    };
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
        text: `${source.name} — ${spectralRepairSummary(regions, clean)} ${formatClock(duration)}`,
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
      JSON.stringify([{ title: label, path, seconds: Math.max(0.5, duration), text: source.name }]),
    );
    void navigate({ to: "/timeline" });
  }

  const slider = (name: string, valueLabel: string, input: React.ReactNode, hint?: string) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {name} <span className="tabular-nums">{valueLabel}</span>
      </span>
      {input}
      {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
  const range = (value: number, onChange: (v: number) => void, aria: string) => (
    <input
      type="range"
      min={0}
      max={100}
      step={5}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-primary"
      aria-label={aria}
    />
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Spectral repair">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Eraser className="h-5 w-5 text-primary" /> Spectral repair
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Paint out a beep, phone ring or chair squeak. Drag a box around the unwanted sound on the
        spectrogram (time across, pitch up) and the panel interpolates that patch from the audio
        around it, feathering the edges. Honest limits: it works on narrowband or short sounds that
        stand out from their surroundings — it cannot remove a voice or music overlapping the wanted
        sound, and a big box leaves a dull patch. Classic spectral editing, not AI. Free, in your
        browser, original never overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and drag-select the sound to repair here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Guide">
            {SPECTRAL_GUIDES.map((g) => (
              <Button
                key={g.id}
                size="sm"
                variant={guide === g.id ? "default" : "outline"}
                onClick={() => {
                  setGuide(g.id);
                  setSettings({ ...g.settings });
                }}
              >
                {g.label}
              </Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {SPECTRAL_GUIDES.find((g) => g.id === guide)?.blurb ??
              "Drag on the spectrogram to box the unwanted sound. Bright thin lines are beeps and whistles; repeating bursts are rings. Add as many regions as you need."}
          </p>

          <div
            ref={boxRef}
            className="relative w-full touch-none overflow-hidden rounded-xl border select-none"
            role="application"
            aria-label="Spectrogram — drag to select a repair region"
            onPointerDown={(e) => {
              const p = pointFrac(e);
              if (!p) return;
              (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
              setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
            }}
            onPointerMove={(e) => {
              if (!drag) return;
              const p = pointFrac(e);
              if (p) setDrag({ ...drag, x1: p.x, y1: p.y });
            }}
            onPointerUp={() => {
              if (drag) commitDrag(drag);
              setDrag(null);
            }}
            onPointerCancel={() => setDrag(null)}
          >
            <canvas
              ref={canvasRef}
              width={880}
              height={320}
              className="block h-64 w-full sm:h-80"
            />
            {regions.map((r, i) => (
              <div
                key={i}
                className="pointer-events-none absolute border-2 border-yellow-300 bg-yellow-300/20"
                style={regionStyle(r)}
              >
                <span className="absolute top-0 left-0 bg-yellow-300 px-1 text-[10px] font-bold text-black">
                  {i + 1}
                </span>
              </div>
            ))}
            {drag && (
              <div
                className="pointer-events-none absolute border-2 border-white bg-white/20"
                style={{
                  left: `${Math.min(drag.x0, drag.x1) * 100}%`,
                  width: `${Math.abs(drag.x1 - drag.x0) * 100}%`,
                  top: `${Math.min(drag.y0, drag.y1) * 100}%`,
                  height: `${Math.abs(drag.y1 - drag.y0) * 100}%`,
                }}
              />
            )}
          </div>
          <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
            <span>0:00 · low pitch at the bottom</span>
            <span>{formatClock(duration)} · high pitch at the top</span>
          </div>

          {regions.length > 0 ? (
            <div className="space-y-2">
              <ul className="space-y-1 text-sm tabular-nums">
                {regions.map((r, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span className="font-medium">Region {i + 1}</span>
                    <span className="text-muted-foreground">
                      {r.startSec.toFixed(2)}–{r.endSec.toFixed(2)}s · {formatHz(r.lowHz)}–
                      {formatHz(r.highHz)}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove region ${i + 1}`}
                      onClick={() => setRegions((prev) => prev.filter((_, j) => j !== i))}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setRegions((prev) => prev.slice(0, -1))}
                >
                  <Undo2 className="mr-1 h-4 w-4" /> Undo region
                </Button>
                <Button size="sm" variant="outline" onClick={() => setRegions([])}>
                  Clear all
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No regions yet — drag a box around the unwanted sound. The render is an exact copy
              until you add one.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {slider(
              "Strength",
              `${clean.strength}`,
              range(clean.strength, (v) => patch({ strength: v }), "Repair strength"),
              "How fully the patch is replaced by the interpolated estimate.",
            )}
            {slider(
              "Feather",
              `${clean.feather}`,
              range(clean.feather, (v) => patch({ feather: v }), "Feather edges"),
              "Softens the patch edges in time and pitch so it doesn't click.",
            )}
          </div>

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
                <>
                  <audio ref={previewRef} controls src={rendered.url} className="mt-1 w-full" />
                  <p className="mt-2 text-sm font-medium">What's removed</p>
                  <audio controls src={rendered.residualUrl} className="mt-1 w-full" />
                  <p className="mt-1 text-sm text-muted-foreground">
                    This should be mostly the beep/ring/squeak. Clear voice in it means a box is too
                    big or strength too high.
                  </p>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  disabled={regions.length === 0}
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
              <Button
                size="sm"
                disabled={saving || regions.length === 0}
                onClick={() => void saveToLibrary()}
              >
                <Save className="mr-1 h-4 w-4" /> {savedPath ? "In My Library" : "Save to Library"}
              </Button>
            ) : (
              <Button size="sm" asChild>
                <Link to="/auth">Sign in to save</Link>
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={regions.length === 0}
              onClick={() => {
                const out = renderNow();
                if (out) download(out.url, spectralRepairFileName(source.name, regions, "wav"));
              }}
            >
              <Download className="mr-1 h-4 w-4" /> WAV
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={regions.length === 0}
              onClick={() => {
                const out = renderNow();
                if (!out) return;
                const blob = encodeMp3Samples(out.channels, source.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, spectralRepairFileName(source.name, regions, "mp3"));
                setTimeout(() => URL.revokeObjectURL(url), 5000);
              }}
            >
              <Download className="mr-1 h-4 w-4" /> MP3
            </Button>
            {user && (
              <Button
                size="sm"
                variant="outline"
                disabled={saving || regions.length === 0}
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
