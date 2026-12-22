import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Save, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  DECLICK_PRESETS,
  DEFAULT_DECLICK,
  MAX_MAX_CLICK_MS,
  MAX_SENSITIVITY,
  MIN_MAX_CLICK_MS,
  MIN_SENSITIVITY,
  analyzeClicks,
  declickFileName,
  declickLabel,
  declickPresetId,
  declickSummary,
  renderDeclick,
  sanitizeDeclick,
  type DeclickSettings,
} from "@/lib/declicker";
import { waveformPeaks } from "@/lib/enhance";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Click & pop remover panel (Studio Sound page) — detects short
 * transient clicks/pops statistically, marks them on the waveform,
 * and interpolates across each span. Pure DSP in src/lib/declicker,
 * free and entirely in the browser. Honest: drums/percussion and
 * plosives can false-positive; severe damage stays. Nothing leaves
 * the device until Save; original never overwritten; signed-out can
 * render + download.
 */
export function Declicker({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<DeclickSettings>(DEFAULT_DECLICK);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    residualUrl: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const clean = sanitizeDeclick(settings);
  const duration = source?.seconds ?? 0;
  const presetId = declickPresetId(clean);
  const label = declickLabel(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const analysis = useMemo(
    () => (source ? analyzeClicks(source.channels, source.sampleRate, clean) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, clean.sensitivity, clean.maxClickMs],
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

  // Waveform with click markers.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !source || !analysis) return;
    const peaks = waveformPeaks(source.channels, 220);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = getComputedStyle(canvas).color;
    const barW = width / peaks.length;
    peaks.forEach((peak, i) => {
      const h = Math.max(2, peak * height);
      ctx.fillRect(i * barW, (height - h) / 2, Math.max(1, barW - 1), h);
    });
    ctx.fillStyle = "rgba(239, 68, 68, 0.9)";
    for (const span of analysis.spans) {
      const x = duration ? (span.start / duration) * width : 0;
      ctx.fillRect(x, 0, 2, height);
    }
  }, [source, analysis, duration]);

  const patch = (p: Partial<DeclickSettings>) =>
    setSettings((prev) => sanitizeDeclick({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderDeclick(source.channels, source.sampleRate, clean);
    const blob = encodeWavSamples(result.channels, source.sampleRate);
    const residualBlob = encodeWavSamples(result.residual, source.sampleRate);
    const next = {
      key: renderKey,
      channels: result.channels,
      blob,
      url: URL.createObjectURL(blob),
      residualUrl: URL.createObjectURL(residualBlob),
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
        text: `${source.name} — ${declickSummary(clean, analysis ?? undefined)} ${formatClock(duration)}`,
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
    <section className="rounded-2xl border bg-card p-5" aria-label="Click and pop remover">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Sparkles className="h-5 w-5 text-primary" /> Click &amp; pop remover
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Remove short clicks and pops — mouth clicks, vinyl crackle, edit ticks, mic bumps. The panel
        detects brief transients, marks them red on the waveform, and interpolates across each one
        from the clean audio either side. Free, in your browser, original never overwritten. Nothing
        leaves this device until you tap Save. Honest limits: detection is statistical, so drums,
        percussion and sharp consonants can be mistaken for clicks — preview before saving — and
        long or severe damage (dropouts, torn crackle) can&apos;t be interpolated away.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and remove its clicks and pops here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {DECLICK_PRESETS.map((p) => (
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
              ? "Your own settings — the readout below shows what they flag."
              : DECLICK_PRESETS.find((p) => p.id === presetId)!.blurb}
          </p>

          <canvas
            ref={canvasRef}
            width={880}
            height={80}
            role="img"
            aria-label="Waveform with detected clicks marked red"
            className="h-20 w-full text-primary"
          />

          {analysis && (
            <div className="rounded-xl border p-3 text-sm">
              {analysis.clickCount === 0 ? (
                <p>
                  No clicks or pops detected at sensitivity {clean.sensitivity} (max{" "}
                  {clean.maxClickMs} ms). If you can still hear them, raise sensitivity or the max
                  click length.
                </p>
              ) : (
                <>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                    <dt className="text-muted-foreground">Clicks detected</dt>
                    <dd>{analysis.clickCount}</dd>
                    <dt className="text-muted-foreground">Audio repaired</dt>
                    <dd>
                      {analysis.totalMs.toFixed(1)} ms total · longest{" "}
                      {analysis.longestMs.toFixed(1)} ms
                    </dd>
                  </dl>
                  <p className="mt-1 text-muted-foreground">
                    At:{" "}
                    {analysis.timestamps
                      .slice(0, 12)
                      .map((t) => formatClock(t))
                      .join(", ")}
                    {analysis.timestamps.length > 12
                      ? ` …and ${analysis.clickCount - 12} more`
                      : ""}
                  </p>
                </>
              )}
            </div>
          )}

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {label} · duration stays{" "}
            <strong>{formatClock(duration)}</strong>
          </p>

          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={clean.enabled}
              onCheckedChange={(v) => patch({ enabled: v === true })}
              aria-label="Click remover on"
            />
            <span>
              <span className="font-medium">Repair on</span>
              <span className="block text-muted-foreground">
                Interpolate across detected clicks; off renders an exact copy.
              </span>
            </span>
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            {slider(
              "Sensitivity",
              `${clean.sensitivity}`,
              <input
                type="range"
                min={MIN_SENSITIVITY}
                max={MAX_SENSITIVITY}
                step={1}
                value={clean.sensitivity}
                disabled={!clean.enabled}
                onChange={(e) => patch({ sensitivity: Number(e.target.value) })}
                className="w-full accent-primary disabled:opacity-40"
                aria-label="Detection sensitivity"
              />,
              "Higher flags quieter transients — and more false positives on drums and consonants.",
            )}
            {slider(
              "Max click length",
              `${clean.maxClickMs} ms`,
              <input
                type="range"
                min={MIN_MAX_CLICK_MS}
                max={MAX_MAX_CLICK_MS}
                step={0.5}
                value={clean.maxClickMs}
                disabled={!clean.enabled}
                onChange={(e) => patch({ maxClickMs: Number(e.target.value) })}
                className="w-full accent-primary disabled:opacity-40"
                aria-label="Maximum click length milliseconds"
              />,
              "Events longer than this are kept — they're probably real sound, not clicks.",
            )}
          </div>

          {!clean.enabled && (
            <p className="text-sm text-muted-foreground">
              Repair is off — the render is an exact copy.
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
                The difference between B and A — ideally just the clicks themselves. If you hear
                drums, consonants or voice in here, sensitivity is too high.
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
                if (out) download(out.url, declickFileName(source.name, "wav"));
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
                download(url, declickFileName(source.name, "mp3"));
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
