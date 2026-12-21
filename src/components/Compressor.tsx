import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioLines, Download, Layers, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  COMPRESSOR_PRESETS,
  DEFAULT_COMPRESSOR,
  MAX_KNEE_DB,
  MAX_MAKEUP_DB,
  MAX_RATIO,
  MAX_THRESHOLD_DB,
  MIN_KNEE_DB,
  MIN_MAKEUP_DB,
  MIN_RATIO,
  MIN_THRESHOLD_DB,
  analyzeCompressor,
  appliedMakeupDb,
  compressorFileName,
  compressorLabel,
  compressorPresetId,
  compressorSummary,
  isCompressorIdentity,
  renderCompressor,
  sanitizeCompressor,
  type CompressorSettings,
} from "@/lib/compressor";
import { analyzeAudio } from "@/lib/enhance";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Compressor panel (Studio Sound page) — feed-forward, stereo-linked
 * peak detector, soft knee, attack/release, makeup (manual/auto)
 * into the -1 dB limiter; pure DSP in src/lib/compressor, free and
 * entirely in the browser. Gain-reduction readout + graph and
 * before/after LUFS so A/B isn't fooled by makeup loudness.
 * Nothing leaves the device until Save; original never overwritten;
 * signed-out users can render and download.
 */

// Log-scale sliders for attack/release so the useful low end is reachable.
const logSlider = (ms: number, min: number, max: number) =>
  Math.round((1000 * Math.log(ms / min)) / Math.log(max / min));
const logValue = (v: number, min: number, max: number) => min * Math.pow(max / min, v / 1000);

const fmtDb = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} dB` : "—");
const fmtLufs = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} LUFS` : "—");

export function Compressor({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<CompressorSettings>(DEFAULT_COMPRESSOR);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    lufs: number;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeCompressor(settings);
  const duration = source?.seconds ?? 0;
  const presetId = compressorPresetId(clean);
  const label = compressorLabel(clean);
  const makeup = appliedMakeupDb(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const analysis = useMemo(
    () => (source ? analyzeCompressor(source.channels, source.sampleRate, clean) : null),
    // clean is a fresh object each render; key on its JSON instead
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, JSON.stringify(clean)],
  );
  const beforeLufs = useMemo(
    () => (source ? analyzeAudio(source.channels, source.sampleRate).loudnessLufs : null),
    [source],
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

  const patch = (p: Partial<CompressorSettings>) =>
    setSettings((prev) => sanitizeCompressor({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderCompressor(source.channels, source.sampleRate, clean);
    const blob = encodeWavSamples(channels, source.sampleRate);
    const next = {
      key: renderKey,
      channels,
      blob,
      url: URL.createObjectURL(blob),
      lufs: analyzeAudio(channels, source.sampleRate).loudnessLufs,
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
        text: `${source.name} — ${compressorSummary(clean)} ${formatClock(duration)}`,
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

  const grMax = Math.max(6, analysis?.maxGrDb ?? 0);
  const grPoints = (analysis?.grBuckets ?? [])
    .map((v, i, arr) => `${(i / Math.max(1, arr.length - 1)) * 100},${36 - (v / grMax) * 34}`)
    .join(" ");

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
    <section className="rounded-2xl border bg-card p-5" aria-label="Compressor">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Compressor
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Even out loud and quiet parts: anything over the threshold is turned down by the ratio, then
        makeup gain lifts the whole thing back up. Free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save. Judge the A/B at matched
        loudness — makeup makes B louder, and louder almost always sounds "better" even when it
        isn't.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and compress its dynamics here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {COMPRESSOR_PRESETS.map((p) => (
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
              <span className="ml-1 text-sm text-muted-foreground">Custom settings</span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {presetId === "custom"
              ? "Your own settings — the readout below shows exactly how much reduction they cause on this clip."
              : COMPRESSOR_PRESETS.find((p) => p.id === presetId)!.blurb}
          </p>

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {label} · duration stays{" "}
            <strong>{formatClock(duration)}</strong>
          </p>

          {analysis && (
            <div className="rounded-xl border p-3 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                <dt className="text-muted-foreground">Gain reduction (max)</dt>
                <dd>{fmtDb(analysis.maxGrDb)}</dd>
                <dt className="text-muted-foreground">Gain reduction (average while reducing)</dt>
                <dd>
                  {fmtDb(analysis.activeAvgGrDb)} · {Math.round(analysis.activeFraction * 100)}% of
                  the clip
                </dd>
                <dt className="text-muted-foreground">Makeup gain</dt>
                <dd>
                  +{makeup.toFixed(1)} dB{clean.autoMakeup ? " (auto)" : ""}
                </dd>
                <dt className="text-muted-foreground">Loudness before → after</dt>
                <dd>
                  {beforeLufs === null ? "—" : fmtLufs(beforeLufs)} →{" "}
                  {previewReady && rendered ? fmtLufs(rendered.lufs) : "render B to measure"}
                </dd>
              </dl>
              <svg
                viewBox="0 0 100 38"
                preserveAspectRatio="none"
                className="mt-2 h-16 w-full rounded bg-muted/40"
                role="img"
                aria-label={`Gain reduction over time, maximum ${analysis.maxGrDb.toFixed(1)} decibels`}
              >
                <polyline
                  points={`0,36 ${grPoints} 100,36`}
                  fill="currentColor"
                  fillOpacity="0.25"
                  stroke="currentColor"
                  strokeWidth="0.7"
                  className="text-primary"
                />
              </svg>
              <p className="mt-1 text-muted-foreground">
                Gain reduction over time (taller = more reduction, scale 0–{grMax.toFixed(0)} dB).
                {analysis.maxGrDb < 0.5 &&
                  " Almost nothing crosses the threshold — lower it or raise the ratio to hear an effect."}
                {analysis.maxGrDb > 12 &&
                  " That's heavy reduction — listen for pumping and squashed transients."}
              </p>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {slider(
              "Threshold",
              `${clean.thresholdDb} dB`,
              <input
                type="range"
                min={MIN_THRESHOLD_DB}
                max={MAX_THRESHOLD_DB}
                step={0.5}
                value={clean.thresholdDb}
                onChange={(e) => patch({ thresholdDb: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Threshold decibels"
              />,
              "Level where compression starts. Lower = more of the clip gets compressed.",
            )}
            {slider(
              "Ratio",
              `${clean.ratio}:1`,
              <input
                type="range"
                min={MIN_RATIO}
                max={MAX_RATIO}
                step={0.1}
                value={clean.ratio}
                onChange={(e) => patch({ ratio: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Ratio"
              />,
              "How hard over-threshold audio is pulled down. 2:1 gentle, 4:1 firm, 20:1 limiting.",
            )}
            {slider(
              "Attack",
              `${clean.attackMs} ms`,
              <input
                type="range"
                min={0}
                max={1000}
                step={1}
                value={logSlider(clean.attackMs, 0.1, 200)}
                onChange={(e) => patch({ attackMs: logValue(Number(e.target.value), 0.1, 200) })}
                className="w-full accent-primary"
                aria-label="Attack milliseconds"
              />,
              "How fast reduction grabs. Very fast can dull consonants; slower keeps punch.",
            )}
            {slider(
              "Release",
              `${clean.releaseMs} ms`,
              <input
                type="range"
                min={0}
                max={1000}
                step={1}
                value={logSlider(clean.releaseMs, 10, 1000)}
                onChange={(e) => patch({ releaseMs: logValue(Number(e.target.value), 10, 1000) })}
                className="w-full accent-primary"
                aria-label="Release milliseconds"
              />,
              "How fast it lets go. Too fast pumps; too slow stays squashed into quiet parts.",
            )}
            {slider(
              "Knee",
              `${clean.kneeDb} dB`,
              <input
                type="range"
                min={MIN_KNEE_DB}
                max={MAX_KNEE_DB}
                step={0.5}
                value={clean.kneeDb}
                onChange={(e) => patch({ kneeDb: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Knee decibels"
              />,
              "Softness around the threshold. Wide knee = gradual, natural; 0 = abrupt.",
            )}
            <div className="space-y-2">
              {slider(
                "Makeup gain",
                clean.autoMakeup ? `auto +${makeup.toFixed(1)} dB` : `+${clean.makeupDb} dB`,
                <input
                  type="range"
                  min={MIN_MAKEUP_DB}
                  max={MAX_MAKEUP_DB}
                  step={0.5}
                  value={clean.makeupDb}
                  disabled={clean.autoMakeup}
                  onChange={(e) => patch({ makeupDb: Number(e.target.value) })}
                  className="w-full accent-primary disabled:opacity-40"
                  aria-label="Makeup gain decibels"
                />,
                "Lifts everything back up after reduction. The -1 dB limiter catches peaks.",
              )}
              <label className="flex items-start gap-2 text-sm">
                <Checkbox
                  checked={clean.autoMakeup}
                  onCheckedChange={(v) => patch({ autoMakeup: v === true })}
                  aria-label="Auto makeup gain"
                />
                <span>
                  <span className="font-medium">Auto makeup</span>
                  <span className="block text-muted-foreground">
                    Half the reduction a full-scale peak would get, capped at +12 dB.
                  </span>
                </span>
              </label>
            </div>
          </div>

          {isCompressorIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Ratio 1:1 with no makeup — the render is an exact copy. Raise the ratio to compress.
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                A · Original · {formatClock(duration)}
                {beforeLufs !== null && ` · ${fmtLufs(beforeLufs)}`}
              </p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label} · {formatClock(duration)}
                {previewReady && rendered && ` · ${fmtLufs(rendered.lufs)}`}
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
          {previewReady &&
            rendered &&
            beforeLufs !== null &&
            Number.isFinite(beforeLufs) &&
            Number.isFinite(rendered.lufs) &&
            Math.abs(rendered.lufs - beforeLufs) > 1 && (
              <p className="text-sm text-muted-foreground">
                B is {(rendered.lufs - beforeLufs).toFixed(1)} LU{" "}
                {rendered.lufs > beforeLufs ? "louder" : "quieter"} than A — turn B down by about
                that much while comparing, or the loudness alone will win the A/B.
              </p>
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
                if (out) download(out.url, compressorFileName(source.name, clean, "wav"));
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
                download(url, compressorFileName(source.name, clean, "mp3"));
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
