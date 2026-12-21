import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, RotateCcw, Save, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  EQ_BANDS,
  EQ_MAX_DB,
  EQ_MIN_DB,
  EQ_PRESETS,
  eqCurvePoints,
  eqFileName,
  eqFreqX,
  eqLabel,
  eqSummary,
  formatBandFreq,
  formatGainDb,
  isFlatEq,
  matchingEqPreset,
  renderEq,
  sanitizeEqGains,
} from "@/lib/eq";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * 5-band EQ panel (Studio Sound page) — RBJ biquads over the shared
 * source, free and entirely in the browser (src/lib/eq). The graph
 * is the computed magnitude response of the same cascade. Boosts
 * can clip, so the render is limited to a -1 dB ceiling; Flat is
 * an exact copy of the original. Nothing leaves the device until
 * Save, the original is never overwritten, signed-out users can
 * render and download.
 */

const CURVE_W = 640;
const CURVE_H = 140;

export function Equalizer({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [gains, setGains] = useState<number[]>(() => [...EQ_PRESETS[1]!.gains]);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeEqGains(gains);
  const preset = matchingEqPreset(clean);
  const duration = source?.seconds ?? 0;
  const sampleRate = source?.sampleRate ?? 44100;
  const renderKey = source ? `${source.url}|${clean.join(",")}` : "";
  const previewReady = rendered?.key === renderKey;

  const curve = useMemo(
    () => eqCurvePoints(clean, sampleRate, CURVE_W, CURVE_H),
    // clean is a fresh array each render; key on its values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clean.join(","), sampleRate],
  );
  const curvePath = curve
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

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
    const channels = renderEq(source.channels, source.sampleRate, clean);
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
        reader.onerror = () => reject(new Error("Couldn't read the EQ'd audio."));
        reader.readAsDataURL(out.blob);
      });
      const label = eqLabel(clean);
      const saved = await saveClip({
        dataUrl,
        voice: label,
        text: `${source.name} — ${label.toLowerCase()} (${eqSummary(clean)}), ${formatClock(duration)}`,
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
          title: eqLabel(clean),
          path,
          seconds: Math.max(0.5, duration),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const setBand = (index: number, value: number) =>
    setGains((prev) => sanitizeEqGains(prev.map((g, i) => (i === index ? value : g))));

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="5-band EQ">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <SlidersHorizontal className="h-5 w-5 text-primary" /> 5-band EQ
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Shape the tone of the recording above — cut mud, add clarity, warm it up. Free, in your
        browser, original never overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and shape its tone.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="EQ presets">
            {EQ_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={preset?.id === p.id ? "default" : "outline"}
                onClick={() => setGains([...p.gains])}
              >
                {p.name}
              </Button>
            ))}
            <Button
              size="sm"
              variant="ghost"
              disabled={isFlatEq(clean)}
              onClick={() => setGains([0, 0, 0, 0, 0])}
            >
              <RotateCcw className="mr-1 h-4 w-4" /> Reset
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {preset ? preset.blurb : "Custom curve — your own mix of the five bands."}
          </p>

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {eqLabel(clean)} · duration stays{" "}
            <strong>{formatClock(duration)}</strong>
          </p>

          <div className="rounded-xl border p-3">
            <svg
              viewBox={`0 0 ${CURVE_W} ${CURVE_H}`}
              className="w-full"
              role="img"
              aria-label={`EQ response curve: ${eqSummary(clean)}`}
            >
              {[-12, -6, 6, 12].map((db) => (
                <line
                  key={db}
                  x1={0}
                  x2={CURVE_W}
                  y1={CURVE_H / 2 - (db / 15) * (CURVE_H / 2)}
                  y2={CURVE_H / 2 - (db / 15) * (CURVE_H / 2)}
                  className="stroke-border"
                  strokeDasharray="3 4"
                />
              ))}
              <line
                x1={0}
                x2={CURVE_W}
                y1={CURVE_H / 2}
                y2={CURVE_H / 2}
                className="stroke-muted-foreground/50"
              />
              {EQ_BANDS.map((band) => (
                <line
                  key={band.id}
                  x1={eqFreqX(band.freq) * CURVE_W}
                  x2={eqFreqX(band.freq) * CURVE_W}
                  y1={6}
                  y2={CURVE_H - 6}
                  className="stroke-border"
                  strokeDasharray="2 5"
                />
              ))}
              <path d={curvePath} fill="none" strokeWidth={2.5} className="stroke-primary" />
            </svg>
            <div className="mt-1 flex justify-between text-xs text-muted-foreground">
              <span>20 Hz</span>
              <span>100</span>
              <span>300</span>
              <span>1 kHz</span>
              <span>3.5 kHz</span>
              <span>10 kHz</span>
              <span>20 kHz</span>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {EQ_BANDS.map((band, i) => (
              <label key={band.id} className="block text-sm">
                <span className="flex justify-between font-medium">
                  {band.label} · {formatBandFreq(band.freq)}{" "}
                  <span className="tabular-nums">{formatGainDb(clean[i]!)}</span>
                </span>
                <input
                  type="range"
                  min={EQ_MIN_DB}
                  max={EQ_MAX_DB}
                  step={0.5}
                  value={clean[i]}
                  onChange={(e) => setBand(i, Number(e.target.value))}
                  className="w-full accent-primary"
                  aria-label={`${band.label} band gain in decibels`}
                />
                <span className="text-muted-foreground">{band.hint}</span>
              </label>
            ))}
          </div>

          <p className="text-sm text-muted-foreground">
            Boosts raise the level and can clip, so the render is limited to a -1 dB ceiling — heavy
            boosts will sound squashed rather than distorted. Cutting is often cleaner than
            boosting. Flat is an exact copy of the original.
          </p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {eqLabel(clean)} · {formatClock(duration)}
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
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = renderNow();
                if (out) download(out.url, eqFileName(source.name, clean, "wav"));
              }}
            >
              <Download className="mr-1 h-4 w-4" /> WAV
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = renderNow();
                if (!out) return;
                const blob = encodeMp3Samples(out.channels, source.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, eqFileName(source.name, clean, "mp3"));
                setTimeout(() => URL.revokeObjectURL(url), 5000);
              }}
            >
              <Download className="mr-1 h-4 w-4" /> MP3
            </Button>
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
