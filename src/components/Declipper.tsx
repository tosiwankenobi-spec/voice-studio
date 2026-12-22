import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioWaveform, Download, Layers, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  DECLIP_PRESETS,
  DEFAULT_DECLIP,
  MAX_HEADROOM_DB,
  MAX_STRENGTH,
  MAX_THRESHOLD_DB,
  MIN_HEADROOM_DB,
  MIN_STRENGTH,
  MIN_THRESHOLD_DB,
  analyzeClipping,
  declipFileName,
  declipLabel,
  declipPresetId,
  declipSummary,
  isDeclipIdentity,
  renderDeclip,
  sanitizeDeclip,
  type DeclipSettings,
} from "@/lib/declipper";
import { waveformPeaks } from "@/lib/enhance";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * De-clipper panel (Studio Sound page) — detects flat-topped clipped
 * runs, shades them on the waveform, and rebuilds those spans with
 * cubic interpolation between the unclipped shoulders. Pure DSP in
 * src/lib/declipper, free and entirely in the browser. Honest: an
 * estimate, not recovery — severe clipping stays distorted.
 * Nothing leaves the device until Save; original never overwritten;
 * signed-out can render + download.
 */
export function Declipper({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<DeclipSettings>(DEFAULT_DECLIP);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    residualUrl: string;
    peakAfterDb: number;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const clean = sanitizeDeclip(settings);
  const duration = source?.seconds ?? 0;
  const presetId = declipPresetId(clean);
  const label = declipLabel(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const analysis = useMemo(
    () => (source ? analyzeClipping(source.channels, source.sampleRate, clean.thresholdDb) : null),
    [source, clean.thresholdDb],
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

  // Waveform with clipped spans shaded red.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !source || !analysis) return;
    const peaks = waveformPeaks(source.channels, 220);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "rgba(239, 68, 68, 0.35)";
    for (const span of analysis.spans) {
      const x = duration ? (span.start / duration) * width : 0;
      const w = duration ? ((span.end - span.start) / duration) * width : 0;
      ctx.fillRect(x, 0, Math.max(1, w), height);
    }
    ctx.fillStyle = getComputedStyle(canvas).color;
    const barW = width / peaks.length;
    peaks.forEach((peak, i) => {
      const h = Math.max(2, peak * height);
      ctx.fillRect(i * barW, (height - h) / 2, Math.max(1, barW - 1), h);
    });
  }, [source, analysis, duration]);

  const patch = (p: Partial<DeclipSettings>) =>
    setSettings((prev) => sanitizeDeclip({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderDeclip(source.channels, source.sampleRate, clean);
    const blob = encodeWavSamples(result.channels, source.sampleRate);
    const residualBlob = encodeWavSamples(result.residual, source.sampleRate);
    const next = {
      key: renderKey,
      channels: result.channels,
      blob,
      url: URL.createObjectURL(blob),
      residualUrl: URL.createObjectURL(residualBlob),
      peakAfterDb: result.peakAfterDb,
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
        text: `${source.name} — ${declipSummary(clean, analysis ?? undefined)} ${formatClock(duration)}`,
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

  const slider = (name: string, valueLabel: string, input: React.ReactNode, hint: string) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {name} <span className="tabular-nums">{valueLabel}</span>
      </span>
      {input}
      <span className="text-muted-foreground">{hint}</span>
    </label>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="De-clipper">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioWaveform className="h-5 w-5 text-primary" /> De-clipper / clip repair
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Repair recordings that clipped — flat-topped peaks that buzz and crunch. The panel finds the
        clipped spans, shades them red, and rebuilds rounded peaks from the unclipped shoulders
        either side. Free, in your browser, original never overwritten. Nothing leaves this device
        until you tap Save. Honest limits: this is an estimate, not recovery — the waveform above
        the clip point is gone, light clipping repairs well, and severe clipping stays distorted.
        Re-recording quieter is the real fix.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and repair its clipping here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {DECLIP_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={presetId === p.id ? "default" : "outline"}
                onClick={() => patch({ ...p.settings })}
              >
                {p.name}
              </Button>
            ))}
            {presetId === "custom" && (
              <span className="ml-1 text-sm text-muted-foreground">Custom settings</span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {presetId === "custom"
              ? "Your own settings — the readout below shows the clipping they target."
              : DECLIP_PRESETS.find((p) => p.id === presetId)!.blurb}
          </p>

          <canvas
            ref={canvasRef}
            width={880}
            height={80}
            role="img"
            aria-label="Waveform with clipped spans shaded red"
            className="h-20 w-full text-primary"
          />

          {analysis && (
            <div className="rounded-xl border p-3 text-sm">
              {analysis.runCount === 0 ? (
                <p>
                  No flat-topped clipping found at {clean.thresholdDb.toFixed(1)} dBFS — peak{" "}
                  {Number.isFinite(analysis.peakDb) ? `${analysis.peakDb.toFixed(1)} dBFS` : "—"}.
                  If it still sounds crunchy, lower the detection threshold or the distortion
                  happened before this file.
                </p>
              ) : (
                <>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                    <dt className="text-muted-foreground">Clipped runs</dt>
                    <dd>{analysis.runCount}</dd>
                    <dt className="text-muted-foreground">Clipped samples</dt>
                    <dd>
                      {analysis.clippedPercent.toFixed(2)}% · longest flat top{" "}
                      {analysis.longestRunMs.toFixed(1)} ms
                    </dd>
                    <dt className="text-muted-foreground">Peak</dt>
                    <dd>{analysis.peakDb.toFixed(1)} dBFS</dd>
                    <dt className="text-muted-foreground">Severity (estimate)</dt>
                    <dd className="capitalize">{analysis.severity}</dd>
                  </dl>
                  {analysis.severity === "severe" && (
                    <p className="mt-1 text-muted-foreground">
                      Severe clipping: long flat tops mean a lot of the original peak is missing.
                      Repair softens the crunch but cannot bring back what was never recorded.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {label} · duration stays{" "}
            <strong>{formatClock(duration)}</strong>
            {previewReady && rendered && Number.isFinite(rendered.peakAfterDb)
              ? ` · peak after ${rendered.peakAfterDb.toFixed(1)} dBFS`
              : ""}
          </p>

          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={clean.enabled}
              onCheckedChange={(v) => patch({ enabled: v === true })}
              aria-label="De-clipper on"
            />
            <span>
              <span className="font-medium">Repair on</span>
              <span className="block text-muted-foreground">
                Rebuild clipped spans; off renders an exact copy.
              </span>
            </span>
          </label>

          <div className="grid gap-4 sm:grid-cols-3">
            {slider(
              "Strength",
              `${clean.strength}%`,
              <input
                type="range"
                min={MIN_STRENGTH}
                max={MAX_STRENGTH}
                step={5}
                value={clean.strength}
                disabled={!clean.enabled}
                onChange={(e) => patch({ strength: Number(e.target.value) })}
                className="w-full accent-primary disabled:opacity-40"
                aria-label="Repair strength percent"
              />,
              "How fully the rebuilt curve replaces the flat tops.",
            )}
            {slider(
              "Detection threshold",
              `${clean.thresholdDb.toFixed(1)} dBFS`,
              <input
                type="range"
                min={MIN_THRESHOLD_DB}
                max={MAX_THRESHOLD_DB}
                step={0.1}
                value={clean.thresholdDb}
                disabled={!clean.enabled}
                onChange={(e) => patch({ thresholdDb: Number(e.target.value) })}
                className="w-full accent-primary disabled:opacity-40"
                aria-label="Detection threshold decibels"
              />,
              "Samples at/above this in flat runs count as clipped. Lower catches softer squashing.",
            )}
            {slider(
              "Headroom",
              clean.headroom ? `-${clean.headroomDb} dB` : "off",
              <input
                type="range"
                min={MIN_HEADROOM_DB}
                max={MAX_HEADROOM_DB}
                step={0.5}
                value={clean.headroomDb}
                disabled={!clean.enabled || !clean.headroom}
                onChange={(e) => patch({ headroomDb: Number(e.target.value) })}
                className="w-full accent-primary disabled:opacity-40"
                aria-label="Headroom decibels"
              />,
              "Turn the render down so rebuilt peaks have room instead of re-clipping.",
            )}
          </div>

          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={clean.headroom}
              onCheckedChange={(v) => patch({ headroom: v === true })}
              aria-label="Headroom gain reduction on"
            />
            <span>
              <span className="font-medium">Headroom gain reduction</span>
              <span className="block text-muted-foreground">
                Recommended: rebuilt peaks rise above the old ceiling, so the whole render comes
                down by the headroom amount.
              </span>
            </span>
          </label>

          {isDeclipIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Repair is off (or strength is zero with no headroom) — the render is an exact copy.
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

          {previewReady && rendered && (
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">What changed (residual)</p>
              <p className="text-sm text-muted-foreground">
                The difference between B and A — mostly short peak bursts where flat tops were
                rebuilt, plus the headroom level change. Quiet is normal.
              </p>
              <audio controls src={rendered.residualUrl} className="mt-1 w-full" />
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
                if (out) download(out.url, declipFileName(source.name, "wav"));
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
                download(url, declipFileName(source.name, "mp3"));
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
