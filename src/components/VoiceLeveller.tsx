import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Save, Scale } from "lucide-react";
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
import { errorMessage } from "@/lib/timeline";
import {
  DEFAULT_LEVELLER,
  LEVELLER_PRESETS,
  levellerCurve,
  levellerCurvePoints,
  levellerFileName,
  levellerLabel,
  levellerPresetId,
  levellerSummary,
  measureLeveller,
  renderLeveller,
  sanitizeLeveller,
  type LevellerResult,
  type LevellerSettings,
} from "@/lib/voice-leveller";

/**
 * Voice leveller panel (Studio Sound page) — slow automatic gain
 * riding for speech: short-term loudness is ridden toward a target
 * with lookahead smoothing and a silence freeze so pauses and room
 * tone don't swell. Pure DSP in src/lib/voice-leveller, free and
 * entirely in the browser. Nothing leaves the device until Save;
 * original never overwritten; signed-out can render + download.
 */
export function VoiceLeveller({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<LevellerSettings>(DEFAULT_LEVELLER);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    result: LevellerResult;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeLeveller(settings);
  const duration = source?.seconds ?? 0;
  const label = levellerLabel(clean);
  const presetId = levellerPresetId(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  // Measurement is the expensive pass — once per source; the curve
  // recomputes cheaply as sliders move.
  const measurement = useMemo(
    () => (source ? measureLeveller(source.channels, source.sampleRate) : null),
    [source],
  );
  const curve = useMemo(
    () => (measurement ? levellerCurve(measurement, clean) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [measurement, renderKey],
  );
  const points = useMemo(
    () => (measurement && curve ? levellerCurvePoints(measurement, curve) : []),
    [measurement, curve],
  );

  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  const patch = (p: Partial<LevellerSettings>) =>
    setSettings((prev) => sanitizeLeveller({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderLeveller(source.channels, source.sampleRate, clean);
    const blob = encodeWavSamples(result.channels, source.sampleRate);
    const next = {
      key: renderKey,
      channels: result.channels,
      blob,
      url: URL.createObjectURL(blob),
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
        text: `${source.name} — ${levellerSummary(clean, out.result)} ${formatClock(duration)}`,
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
  ) => (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-primary"
      aria-label={aria}
    />
  );

  const result = previewReady ? rendered?.result : undefined;
  const fmtLufs = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} LUFS` : "—");
  const fmtLra = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)} LU`);

  // Gain-curve graph geometry: x = time, y = gain dB within ±range.
  const graphW = 640;
  const graphH = 140;
  const yMax = Math.max(3, clean.rangeDb);
  const xFor = (t: number) => (duration > 0 ? (t / duration) * graphW : 0);
  const yFor = (g: number) => graphH / 2 - (g / yMax) * (graphH / 2 - 6);
  const polyline = points
    .map((p) => `${xFor(p.time).toFixed(1)},${yFor(p.gainDb).toFixed(1)}`)
    .join(" ");

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Voice leveller">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Scale className="h-5 w-5 text-primary" /> Voice leveller
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        A slow automatic fader for speech: quiet passages are ridden up and loud ones down toward
        your loudness target, with lookahead so the fader moves before the level changes. Pauses and
        room tone are frozen — the gain holds instead of swelling the noise floor. Honest limits:
        this rides overall level over seconds, it is not compression (peaks and within-word dynamics
        are untouched), and background noise in quiet passages rises with the voice. Free, in your
        browser, original never overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and level its speech here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {LEVELLER_PRESETS.map((p) => (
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
            {LEVELLER_PRESETS.find((p) => p.id === presetId)?.blurb ??
              "Your own target, range and speed — watch the gain curve and keep it believable."}
          </p>

          <div className="grid gap-4 sm:grid-cols-3">
            {slider(
              "Target loudness",
              `${clean.targetLufs.toFixed(1)} LUFS`,
              range(clean.targetLufs, -30, -8, 0.5, (v) => patch({ targetLufs: v }), "Target LUFS"),
            )}
            {slider(
              "Gain range",
              `±${clean.rangeDb.toFixed(1)} dB`,
              range(clean.rangeDb, 0, 12, 0.5, (v) => patch({ rangeDb: v }), "Gain range dB"),
            )}
            {slider(
              "Fader speed",
              `${clean.speed}`,
              range(clean.speed, 0, 100, 1, (v) => patch({ speed: v }), "Fader speed"),
            )}
          </div>

          {curve && (
            <div className="rounded-xl border p-3">
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  Gain curve · rides +{curve.maxUpDb.toFixed(1)} / −{curve.maxDownDb.toFixed(1)} dB
                </span>
                <span className="tabular-nums">
                  {Math.round(curve.frozenFraction * 100)}% frozen as pause/noise ·{" "}
                  {formatClock(duration)}
                </span>
              </div>
              <svg
                viewBox={`0 0 ${graphW} ${graphH}`}
                className="mt-2 w-full"
                role="img"
                aria-label={`Gain curve over time, up to plus ${curve.maxUpDb.toFixed(1)} dB and minus ${curve.maxDownDb.toFixed(1)} dB`}
              >
                <line
                  x1={0}
                  x2={graphW}
                  y1={yFor(0)}
                  y2={yFor(0)}
                  className="stroke-muted-foreground/40"
                  strokeDasharray="4 4"
                />
                <text x={4} y={yFor(yMax) + 10} className="fill-muted-foreground text-[10px]">
                  +{yMax.toFixed(0)} dB
                </text>
                <text x={4} y={yFor(-yMax) - 2} className="fill-muted-foreground text-[10px]">
                  −{yMax.toFixed(0)} dB
                </text>
                {points.length > 1 && (
                  <polyline
                    points={polyline}
                    fill="none"
                    className="stroke-primary"
                    strokeWidth={2}
                    strokeLinejoin="round"
                  />
                )}
              </svg>
            </div>
          )}

          {clean.rangeDb === 0 && (
            <p className="text-sm text-muted-foreground">
              Gain range is zero — the render is an exact copy.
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

          {result && !result.identity && (
            <div className="rounded-xl border p-3 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                <dt className="text-muted-foreground">Integrated loudness</dt>
                <dd>
                  {fmtLufs(result.lufsBefore)} → {fmtLufs(result.lufsAfter)}
                </dd>
                <dt className="text-muted-foreground">Loudness range (LRA est.)</dt>
                <dd>
                  {fmtLra(result.lraBefore)} → {fmtLra(result.lraAfter)}
                </dd>
                <dt className="text-muted-foreground">Gain rode</dt>
                <dd>
                  +{result.curve.maxUpDb.toFixed(1)} / −{result.curve.maxDownDb.toFixed(1)} dB ·{" "}
                  {Math.round(result.curve.frozenFraction * 100)}% frozen
                </dd>
              </dl>
              <p className="mt-1 text-muted-foreground">
                A smaller loudness range means steadier speech. If quiet passages now hiss, the
                range or speed is too much for the room — ease off, or clean the noise first.
              </p>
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
                if (out) download(out.url, levellerFileName(source.name, clean, "wav"));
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
                download(url, levellerFileName(source.name, clean, "mp3"));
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
