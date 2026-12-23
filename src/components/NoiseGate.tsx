import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioLines, Download, Layers, Play, Save, Wand2 } from "lucide-react";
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
  analyzeNoiseGate,
  DEFAULT_NOISE_GATE,
  isNoiseGateIdentity,
  NOISE_GATE_PRESETS,
  noiseGateFileName,
  noiseGateLabel,
  noiseGatePresetId,
  noiseGateSummary,
  renderNoiseGate,
  sanitizeNoiseGate,
  type NoiseGateResult,
  type NoiseGateSettings,
} from "@/lib/noise-gate";
import { errorMessage } from "@/lib/timeline";

/**
 * Noise gate / downward expander panel (Studio Sound page) — full
 * gate control (threshold, range, attack/hold/release, hysteresis,
 * lookahead) with a gain-reduction graph, auto-threshold suggestion
 * and a residual preview. Pure DSP in src/lib/noise-gate, free and
 * entirely in the browser. Nothing leaves the device until Save;
 * original never overwritten; signed-out can render + download.
 */
export function NoiseGate({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<NoiseGateSettings>(DEFAULT_NOISE_GATE);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    residualUrl: string;
    result: NoiseGateResult;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeNoiseGate(settings);
  const duration = source?.seconds ?? 0;
  const label = noiseGateLabel(clean);
  const presetId = noiseGatePresetId(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const analysis = useMemo(
    () => (source ? analyzeNoiseGate(source.channels, source.sampleRate, clean) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, renderKey],
  );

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

  const patch = (p: Partial<NoiseGateSettings>) =>
    setSettings((prev) => sanitizeNoiseGate({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderNoiseGate(source.channels, source.sampleRate, clean);
    const blob = encodeWavSamples(result.channels, source.sampleRate);
    const residualBlob = encodeWavSamples(result.residual, source.sampleRate);
    const next = {
      key: renderKey,
      channels: result.channels,
      blob,
      url: URL.createObjectURL(blob),
      residualUrl: URL.createObjectURL(residualBlob),
      result,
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
        text: `${source.name} — ${noiseGateSummary(clean, out.result)} ${formatClock(duration)}`,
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

  const slider = (name: string, valueLabel: string, input: React.ReactNode) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {name} <span className="tabular-nums">{valueLabel}</span>
      </span>
      {input}
    </label>
  );
  const range = (
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
    aria: string,
    disabled = false,
  ) => (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-primary disabled:opacity-40"
      aria-label={aria}
    />
  );

  const result = previewReady ? rendered?.result : undefined;
  const fmtDb = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} dB` : "—");

  // Gain-reduction graph: x = time, y = gain dB from 0 down to -range.
  const graphW = 640;
  const graphH = 120;
  const yMax = Math.max(6, clean.rangeDb);
  const xFor = (t: number) => (duration > 0 ? (t / duration) * graphW : 0);
  const yFor = (g: number) => 6 + (Math.min(0, Math.max(-yMax, g)) / -yMax) * (graphH - 12);
  const polyline = (analysis?.curve ?? [])
    .map((p) => `${xFor(p.time).toFixed(1)},${yFor(p.gainDb).toFixed(1)}`)
    .join(" ");

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Noise gate">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Noise gate / expander
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Quiet the gaps between phrases: above threshold your recording passes untouched, below it
        the gain drops by up to the range. Gate mode switches; expander mode sinks gradually (ratio
        2:1 = output falls 2 dB for every 1 dB under threshold). Hold and hysteresis stop chatter,
        lookahead opens before a word starts. Honest limits: noise underneath speech passes with the
        speech — use Noise reduction for that — and a threshold set too high chops quiet word tails
        and breaths, so check the residual preview. Free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and gate its gaps here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {NOISE_GATE_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={presetId === p.id ? "default" : "outline"}
                onClick={() => setSettings({ ...p.settings })}
              >
                {p.label}
              </Button>
            ))}
            {presetId === "custom" && (
              <span className="text-sm text-muted-foreground">custom settings</span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {NOISE_GATE_PRESETS.find((p) => p.id === presetId)?.blurb ??
              "Your own gate settings — watch the reduction graph; most of the clip gated usually means the threshold is too high."}
          </p>

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Mode">
            <Button
              size="sm"
              variant={clean.mode === "gate" ? "default" : "outline"}
              onClick={() => patch({ mode: "gate" })}
            >
              Hard gate
            </Button>
            <Button
              size="sm"
              variant={clean.mode === "expander" ? "default" : "outline"}
              onClick={() => patch({ mode: "expander" })}
            >
              Downward expander
            </Button>
            {analysis?.suggestedThresholdDb !== null &&
              analysis?.suggestedThresholdDb !== undefined && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => patch({ thresholdDb: analysis.suggestedThresholdDb! })}
                >
                  <Wand2 className="mr-1 h-4 w-4" /> Auto threshold{" "}
                  {analysis.suggestedThresholdDb.toFixed(1)} dB
                </Button>
              )}
            <span className="text-sm text-muted-foreground">
              measured noise floor {fmtDb(analysis?.noiseFloorDb ?? NaN)} (estimate)
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {slider(
              "Threshold",
              `${clean.thresholdDb.toFixed(1)} dB`,
              range(
                clean.thresholdDb,
                -80,
                -6,
                0.5,
                (v) => patch({ thresholdDb: v }),
                "Threshold dB",
              ),
            )}
            {slider(
              "Range (max reduction)",
              `${clean.rangeDb.toFixed(1)} dB`,
              range(clean.rangeDb, 0, 60, 0.5, (v) => patch({ rangeDb: v }), "Range dB"),
            )}
            {slider(
              "Expander ratio",
              `${clean.ratio.toFixed(1)}:1`,
              range(
                clean.ratio,
                1,
                10,
                0.1,
                (v) => patch({ ratio: v }),
                "Expander ratio",
                clean.mode === "gate",
              ),
            )}
            {slider(
              "Hysteresis",
              `${clean.hysteresisDb.toFixed(1)} dB`,
              range(
                clean.hysteresisDb,
                0,
                12,
                0.5,
                (v) => patch({ hysteresisDb: v }),
                "Hysteresis dB",
              ),
            )}
            {slider(
              "Attack",
              `${clean.attackMs.toFixed(1)} ms`,
              range(clean.attackMs, 0.1, 100, 0.1, (v) => patch({ attackMs: v }), "Attack ms"),
            )}
            {slider(
              "Hold",
              `${clean.holdMs.toFixed(0)} ms`,
              range(clean.holdMs, 0, 1000, 5, (v) => patch({ holdMs: v }), "Hold ms"),
            )}
            {slider(
              "Release",
              `${clean.releaseMs.toFixed(0)} ms`,
              range(clean.releaseMs, 10, 2000, 5, (v) => patch({ releaseMs: v }), "Release ms"),
            )}
            {slider(
              "Lookahead",
              clean.lookaheadMs === 0 ? "off" : `${clean.lookaheadMs.toFixed(1)} ms`,
              range(
                clean.lookaheadMs,
                0,
                20,
                0.5,
                (v) => patch({ lookaheadMs: v }),
                "Lookahead ms",
              ),
            )}
          </div>

          {analysis && (
            <div className="rounded-xl border p-3">
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  Gain reduction · max {analysis.maxReductionDb.toFixed(1)} dB · avg{" "}
                  {analysis.avgReductionDb.toFixed(1)} dB while gated
                </span>
                <span className="tabular-nums">
                  {Math.round(analysis.gatedFraction * 100)}% of clip gated ·{" "}
                  {formatClock(duration)}
                </span>
              </div>
              <svg
                viewBox={`0 0 ${graphW} ${graphH}`}
                className="mt-2 w-full"
                role="img"
                aria-label={`Gain reduction over time, maximum ${analysis.maxReductionDb.toFixed(1)} dB, ${Math.round(analysis.gatedFraction * 100)} percent of the clip gated`}
              >
                <line
                  x1={0}
                  x2={graphW}
                  y1={yFor(0)}
                  y2={yFor(0)}
                  className="stroke-muted-foreground/40"
                  strokeDasharray="4 4"
                />
                <text x={4} y={yFor(0) + 10} className="fill-muted-foreground text-[10px]">
                  0 dB open
                </text>
                <text x={4} y={yFor(-yMax) - 2} className="fill-muted-foreground text-[10px]">
                  −{yMax.toFixed(0)} dB
                </text>
                {polyline && (
                  <polyline
                    points={polyline}
                    fill="none"
                    className="stroke-primary"
                    strokeWidth={2}
                    strokeLinejoin="round"
                  />
                )}
              </svg>
              {analysis.gatedFraction > 0.7 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  More than 70% of the clip is gated — the threshold is probably eating quiet
                  speech. Try the auto threshold or a lower one, and listen to the residual.
                </p>
              )}
            </div>
          )}

          {isNoiseGateIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Range is zero{clean.mode === "expander" ? " or ratio is 1:1" : ""} — the render is an
              exact copy.
            </p>
          )}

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

          {previewReady && rendered && !rendered.result.identity && (
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">Residual · what the gate removed</p>
              <p className="text-sm text-muted-foreground">
                Mostly room noise is right. Clear voice or chopped word tails here mean the
                threshold is too high or the hold too short.
              </p>
              <audio
                controls
                src={rendered.residualUrl}
                preload="metadata"
                className="mt-1 w-full"
              />
            </div>
          )}

          {result && !result.identity && (
            <div className="rounded-xl border p-3 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                <dt className="text-muted-foreground">Gated</dt>
                <dd>
                  {Math.round(result.gatedFraction * 100)}% of clip · max{" "}
                  {result.maxReductionDb.toFixed(1)} dB · avg {result.avgReductionDb.toFixed(1)} dB
                  while gated
                </dd>
                <dt className="text-muted-foreground">Noise floor (estimate)</dt>
                <dd>
                  {fmtDb(result.noiseFloorBeforeDb)} → {fmtDb(result.noiseFloorAfterDb)}
                </dd>
              </dl>
            </div>
          )}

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
                if (out) download(out.url, noiseGateFileName(source.name, clean, "wav"));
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
                download(url, noiseGateFileName(source.name, clean, "mp3"));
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
