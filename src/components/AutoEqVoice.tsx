import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Save, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import {
  AUTO_EQ_LABEL,
  analyseAutoEq,
  autoEqFileName,
  renderAutoEq,
} from "@/lib/auto-eq";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  EQ_BANDS,
  EQ_MAX_DB,
  EQ_MIN_DB,
  eqCurvePoints,
  eqFreqX,
  eqSummary,
  formatBandFreq,
  formatGainDb,
  sanitizeEqGains,
} from "@/lib/eq";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Auto EQ for voice panel (Studio Sound page) — measures the
 * recording's long-term spectrum in the 5-band EQ's bands and
 * proposes clamped corrections toward a balanced-voice target
 * (src/lib/auto-eq; rendering reuses src/lib/eq). Sliders start at
 * the proposal and stay adjustable. Classic DSP, not AI, tuned
 * for speech. Free, in the browser, original never overwritten;
 * signed-out can render and download.
 */

const CURVE_W = 640;
const CURVE_H = 140;

export function AutoEqVoice({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [gains, setGains] = useState<number[] | null>(null);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const analysis = useMemo(
    () => (source ? analyseAutoEq(source.channels, source.sampleRate) : null),
    [source],
  );
  const clean = sanitizeEqGains(gains ?? analysis?.proposed ?? [0, 0, 0, 0, 0]);
  const duration = source?.seconds ?? 0;
  const sampleRate = source?.sampleRate ?? 44100;
  const renderKey = source ? `${source.url}|${clean.join(",")}` : "";
  const previewReady = rendered?.key === renderKey;
  const adjusted =
    analysis?.ok && clean.some((g, i) => g !== analysis.proposed[i]);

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
    setGains(null);
    setSavedPath(null);
  }, [source?.url]);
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
    const channels = renderAutoEq(source.channels, source.sampleRate, clean);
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
        voice: AUTO_EQ_LABEL,
        text: `${source.name} — auto EQ for voice (${eqSummary(clean)}), ${formatClock(duration)}`,
      });
      setSavedPath(saved.path);
      toast.success(`Saved to My Library as ${AUTO_EQ_LABEL}.`);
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
        { title: AUTO_EQ_LABEL, path, seconds: Math.max(0.5, duration), text: source.name },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const setBand = (index: number, value: number) =>
    setGains(sanitizeEqGains(clean.map((g, i) => (i === index ? value : g))));

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Auto EQ for voice">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Wand2 className="h-5 w-5 text-primary" /> Auto EQ for voice
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Measures your recording's overall tone and proposes a correction toward a balanced voice —
        taming boomy lows, mud, harshness or a dull top end — then leaves the sliders in your
        hands. Honest limits: it's a long-term average, not AI, and it's tuned for speech, so on
        music the target is the wrong reference. EQ can only partly fix a bad room or mic
        position; judge by ear with the A/B below. Free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and auto EQ will measure its tone here.
        </p>
      ) : analysis && !analysis.ok ? (
        <p className="mt-4 text-sm text-muted-foreground">{analysis.reason}</p>
      ) : analysis ? (
        <div className="mt-4 space-y-4">
          <p className="text-sm">
            <strong>Diagnosis:</strong> {analysis.diagnosis.join(" · ")}
            <span className="text-muted-foreground">
              {" "}
              (measured over {analysis.analysedSeconds.toFixed(0)}s of active audio)
            </span>
          </p>

          <div className="rounded-xl border p-3">
            <svg
              viewBox={`0 0 ${CURVE_W} ${CURVE_H}`}
              className="w-full"
              role="img"
              aria-label={`Auto EQ response curve: ${eqSummary(clean)}`}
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
                <span className="text-muted-foreground">
                  Proposed {formatGainDb(analysis.proposed[i]!)} · {band.hint}
                </span>
              </label>
            ))}
          </div>
          {adjusted && (
            <Button size="sm" variant="outline" onClick={() => setGains(null)}>
              Back to the proposed correction
            </Button>
          )}
          <p className="text-sm text-muted-foreground">
            The proposal corrects most of the measured deviation, capped at ±6 dB per band so it
            can't go wild; your sliders can go further. Boosts are limited to a -1 dB ceiling so
            they squash rather than clip.
          </p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {AUTO_EQ_LABEL} · {formatClock(duration)}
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
                if (out) download(out.url, autoEqFileName(source.name, "wav"));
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
                download(url, autoEqFileName(source.name, "mp3"));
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
      ) : null}
    </section>
  );
}
