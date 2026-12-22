import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioLines, Download, Layers, Play, Save } from "lucide-react";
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
  MAX_AMOUNT_DB,
  MAX_SAMPLE_SECONDS,
  MAX_SENSITIVITY,
  MIN_AMOUNT_DB,
  MIN_SAMPLE_SECONDS,
  MIN_SENSITIVITY,
  NOISE_PRESETS,
  DEFAULT_NOISE_REDUCTION,
  analyzeNoiseReduction,
  isNoiseIdentity,
  noiseFileName,
  noiseLabel,
  noisePresetId,
  noiseSummary,
  renderNoiseReduction,
  sanitizeNoiseReduction,
  type NoiseReductionSettings,
} from "@/lib/noise-reduction";
import { errorMessage } from "@/lib/timeline";

/**
 * Noise reduction panel (Studio Sound page) — spectral gating with a
 * measured noise profile (quietest frames, or a sample from the
 * start); pure DSP in src/lib/noise-reduction, free and entirely in
 * the browser. Includes a "hear what's removed" residual preview so
 * over-reduction is audible before saving. Nothing leaves the device
 * until Save; original never overwritten; signed-out can render +
 * download.
 */
export function NoiseReduction({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<NoiseReductionSettings>(DEFAULT_NOISE_REDUCTION);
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

  const clean = sanitizeNoiseReduction(settings);
  const duration = source?.seconds ?? 0;
  const presetId = noisePresetId(clean);
  const label = noiseLabel(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const analysis = useMemo(
    () => (source ? analyzeNoiseReduction(source.channels, source.sampleRate, clean) : null),
    // clean is a fresh object each render; key on its JSON instead
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, JSON.stringify(clean)],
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

  const patch = (p: Partial<NoiseReductionSettings>) =>
    setSettings((prev) => sanitizeNoiseReduction({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderNoiseReduction(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — ${noiseSummary(clean)} ${formatClock(duration)}`,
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

  const fmtDb = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} dB` : "—");

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Noise reduction">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Noise reduction
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Turn down steady background noise — fan, hiss, air conditioning, room tone — underneath
        speech, not just in the gaps. Free, in your browser, original never overwritten. Nothing
        leaves this device until you tap Save. This is classic spectral gating, not AI: it works
        best when the noise stays the same, and strong settings can make speech sound watery, so
        preview first and check "what's removed" below. Mains hum is a narrow tone — a notch or EQ
        cut is often cleaner than broad reduction.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and reduce its noise here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {NOISE_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={presetId === p.id ? "default" : "outline"}
                onClick={() => patch({ ...p.settings })}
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
              ? "Your own settings — the readout below estimates the noise floor they leave on this clip."
              : NOISE_PRESETS.find((p) => p.id === presetId)!.blurb}
          </p>

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {label} · duration stays{" "}
            <strong>{formatClock(duration)}</strong>
          </p>

          {analysis && (
            <div className="rounded-xl border p-3 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                <dt className="text-muted-foreground">Noise floor (before)</dt>
                <dd>{fmtDb(analysis.floorBeforeDb)}</dd>
                <dt className="text-muted-foreground">Noise floor (estimated after)</dt>
                <dd>{fmtDb(analysis.floorAfterDb)}</dd>
                <dt className="text-muted-foreground">Measured noise profile</dt>
                <dd>
                  {fmtDb(analysis.profile.profileDb)} · {analysis.profile.framesUsed} frames
                </dd>
                <dt className="text-muted-foreground">Frames treated (estimated)</dt>
                <dd>{Math.round(analysis.treatedFraction * 100)}% of the clip</dd>
              </dl>
              <p className="mt-1 text-muted-foreground">
                The after figure is an estimate from the measured profile — render B and listen for
                the truth.
                {clean.profileSource === "quietest" &&
                  " The profile comes from the quietest frames; if speech runs wall-to-wall with no pauses, use a start sample instead so the profile holds noise, not voice."}
              </p>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            {slider(
              "Reduction amount",
              `up to ${clean.amountDb} dB`,
              <input
                type="range"
                min={MIN_AMOUNT_DB}
                max={MAX_AMOUNT_DB}
                step={1}
                value={clean.amountDb}
                onChange={(e) => patch({ amountDb: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Noise reduction amount decibels"
              />,
              "Maximum turn-down of noise-only sound. 8 gentle, 14 standard, 20 strong.",
            )}
            {slider(
              "Sensitivity",
              `${clean.sensitivity}`,
              <input
                type="range"
                min={MIN_SENSITIVITY}
                max={MAX_SENSITIVITY}
                step={5}
                value={clean.sensitivity}
                onChange={(e) => patch({ sensitivity: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Noise reduction sensitivity"
              />,
              "How eagerly sound near the noise profile is treated. Higher catches more noise — and more quiet speech.",
            )}
            <div className="text-sm">
              <span className="font-medium">Noise profile from</span>
              <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Profile source">
                <Button
                  size="sm"
                  variant={clean.profileSource === "quietest" ? "default" : "outline"}
                  onClick={() => patch({ profileSource: "quietest" })}
                >
                  Quietest frames
                </Button>
                <Button
                  size="sm"
                  variant={clean.profileSource === "start" ? "default" : "outline"}
                  onClick={() => patch({ profileSource: "start" })}
                >
                  Start sample
                </Button>
              </div>
              <span className="text-muted-foreground">
                {clean.profileSource === "quietest"
                  ? "Automatic: measured from the quietest parts of this clip."
                  : "Measured from the opening seconds — use when they hold noise only, no speech."}
              </span>
            </div>
          </div>

          {clean.profileSource === "start" &&
            slider(
              "Sample length",
              `${clean.sampleSeconds} s`,
              <input
                type="range"
                min={MIN_SAMPLE_SECONDS}
                max={MAX_SAMPLE_SECONDS}
                step={0.5}
                value={clean.sampleSeconds}
                onChange={(e) => patch({ sampleSeconds: Number(e.target.value) })}
                className="w-full accent-primary sm:max-w-xs"
                aria-label="Noise sample length seconds"
              />,
              "Seconds at the very start treated as noise only. Keep speech out of this stretch.",
            )}

          {isNoiseIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Reduction is at 0 dB — the render is an exact copy.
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
                <>
                  <audio ref={previewRef} controls src={rendered.url} className="mt-1 w-full" />
                  <p className="mt-2 text-sm font-medium">What's removed</p>
                  <audio controls src={rendered.residualUrl} className="mt-1 w-full" />
                  <p className="mt-1 text-sm text-muted-foreground">
                    This should sound like noise only. If you can hear clear voice in it, lower the
                    amount or sensitivity. Rendered frames treated:{" "}
                    {Math.round(rendered.treatedFraction * 100)}%.
                  </p>
                </>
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
                if (out) download(out.url, noiseFileName(source.name, clean, "wav"));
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
                download(url, noiseFileName(source.name, clean, "mp3"));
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
