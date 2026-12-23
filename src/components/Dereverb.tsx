import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Save, Waves } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  analyzeDereverb,
  DEFAULT_DEREVERB,
  DEREVERB_PRESETS,
  dereverbFileName,
  dereverbLabel,
  dereverbPresetId,
  dereverbSummary,
  isDereverbIdentity,
  renderDereverb,
  sanitizeDereverb,
  type DereverbSettings,
} from "@/lib/dereverb";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Dereverb panel (Studio Sound page) — spectral late-reverb
 * suppression for echoey rooms. Pure DSP in src/lib/dereverb, free
 * and entirely in the browser. Nothing leaves the device until
 * Save; original never overwritten; signed-out can render +
 * download.
 */
export function Dereverb({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<DereverbSettings>(DEFAULT_DEREVERB);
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

  const clean = sanitizeDereverb(settings);
  const duration = source?.seconds ?? 0;
  const presetId = dereverbPresetId(clean);
  const label = dereverbLabel(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const analysis = useMemo(
    () => (source ? analyzeDereverb(source.channels, source.sampleRate) : null),
    [source],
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

  const patch = (p: Partial<DereverbSettings>) =>
    setSettings((prev) => sanitizeDereverb({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderDereverb(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — ${dereverbSummary(clean, analysis ?? undefined)} ${formatClock(duration)}`,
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

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Dereverb">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Waves className="h-5 w-5 text-primary" /> Dereverb
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Reduce room echo after the fact. This panel tracks the direct voice in each frequency band
        and turns down the decaying tail the room adds after it, so words stop smearing into the
        gaps. Honest limits: classic spectral suppression, not AI — early reflections fused with the
        voice stay, strong settings sound watery or thin, and recording closer to the mic in a
        softer room beats any repair. Free, in your browser, original never overwritten. Nothing
        leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and reduce its room echo here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {DEREVERB_PRESETS.map((p) => (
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
            {DEREVERB_PRESETS.find((p) => p.id === presetId)?.blurb ??
              "Your own amount/sensitivity/tail balance — judge B against the residual preview."}
          </p>

          <div className="grid gap-4 sm:grid-cols-3">
            {slider(
              "Amount",
              `${clean.amountDb} dB`,
              range(clean.amountDb, 0, 24, 1, (v) => patch({ amountDb: v }), "Dereverb amount"),
              "How far the echo tail can be turned down.",
            )}
            {slider(
              "Sensitivity",
              `${clean.sensitivity}`,
              range(
                clean.sensitivity,
                0,
                100,
                5,
                (v) => patch({ sensitivity: v }),
                "Dereverb sensitivity",
              ),
              "Higher treats more of the decay as tail.",
            )}
            {slider(
              "Tail length",
              `${clean.tailSeconds.toFixed(1)}s`,
              range(
                clean.tailSeconds,
                0.2,
                3,
                0.1,
                (v) => patch({ tailSeconds: v }),
                "Room tail length",
              ),
              "Match your room: small room ~1s, hall ~2s.",
            )}
          </div>

          {analysis && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm tabular-nums sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">Estimated room decay (RT60)</dt>
                <dd>
                  {analysis.rt60Seconds != null
                    ? `~${analysis.rt60Seconds.toFixed(1)}s (estimate, ${analysis.decayStretches} decay${analysis.decayStretches === 1 ? "" : "s"} measured)`
                    : "— (no clear decay stretch found)"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Quiet tails vs loud voice</dt>
                <dd>{analysis.tailLevelDb.toFixed(1)} dB</dd>
              </div>
              {previewReady && rendered && (
                <div>
                  <dt className="text-muted-foreground">Frames treated</dt>
                  <dd>{Math.round(rendered.treatedFraction * 100)}%</dd>
                </div>
              )}
            </dl>
          )}
          <p className="text-xs text-muted-foreground">
            RT60 is an estimate from level decays after peaks in your recording, not a laboratory
            room measurement — speech rarely decays cleanly. Longer estimates suggest the Hall
            preset and a longer tail setting.
          </p>

          {isDereverbIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Amount is at 0 dB — the render is an exact copy.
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
                    This should sound like echoey wash. If you can hear clear voice in it, lower the
                    amount or sensitivity.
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
                if (out) download(out.url, dereverbFileName(source.name, clean, "wav"));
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
                download(url, dereverbFileName(source.name, clean, "mp3"));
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
