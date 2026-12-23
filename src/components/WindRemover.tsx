import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Save, Wind } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  analyzeWind,
  DEFAULT_WIND,
  isWindIdentity,
  renderWindRemoval,
  sanitizeWind,
  WIND_PRESETS,
  windFileName,
  windLabel,
  windPresetId,
  windSummary,
  type WindSettings,
} from "@/lib/wind-remover";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Wind & rumble remover panel (Studio Sound page) — dynamic
 * high-pass for outdoor recordings. Pure DSP in src/lib/wind-remover, free
 * and entirely in the browser. Nothing leaves the device until
 * Save; original never overwritten; signed-out can render +
 * download.
 */
export function WindRemover({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<WindSettings>(DEFAULT_WIND);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    residualUrl: string;
    lfAfterDb: number;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeWind(settings);
  const duration = source?.seconds ?? 0;
  const presetId = windPresetId(clean);
  const label = windLabel(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const analysis = useMemo(
    () => (source ? analyzeWind(source.channels, source.sampleRate, clean) : null),
    [source, clean.strength, clean.maxCutoffHz, clean.sensitivity, clean.staticCutHz],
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

  const patch = (p: Partial<WindSettings>) =>
    setSettings((prev) => sanitizeWind({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderWindRemoval(source.channels, source.sampleRate, clean);
    const blob = encodeWavSamples(result.channels, source.sampleRate);
    const residualBlob = encodeWavSamples(result.residual, source.sampleRate);
    const next = {
      key: renderKey,
      channels: result.channels,
      blob,
      url: URL.createObjectURL(blob),
      residualUrl: URL.createObjectURL(residualBlob),
      lfAfterDb: result.lfAfterDb,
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
        text: `${source.name} — ${windSummary(clean, analysis ?? undefined)} ${formatClock(duration)}`,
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
    <section className="rounded-2xl border bg-card p-5" aria-label="Wind and rumble remover">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Wind className="h-5 w-5 text-primary" /> Wind &amp; rumble remover
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Tame wind buffeting and low rumble in outdoor recordings. Wind lives below about 120 Hz,
        under the voice, so this panel watches the lows against the voice band and only rides its
        high-pass cutoff up during a gust — calm passages keep their warmth instead of being thinned
        by a fixed steep filter. Honest limits: classic DSP, not AI — wind that clipped the mic
        cannot be un-clipped, deep voices trade some warmth in gusts at strong settings, and a furry
        windscreen or sheltering the mic beats any repair. Free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and remove its wind and rumble here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {WIND_PRESETS.map((p) => (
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
            {WIND_PRESETS.find((p) => p.id === presetId)?.blurb ??
              "Your own strength/cutoff/sensitivity balance — judge B against the residual preview."}
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            {slider(
              "Strength",
              `${clean.strength}`,
              range(clean.strength, 0, 100, 5, (v) => patch({ strength: v }), "Wind strength"),
              "How far the cutoff rides up in a gust. 0 leaves only the static cut.",
            )}
            {slider(
              "Maximum cutoff",
              `${clean.maxCutoffHz} Hz`,
              range(
                clean.maxCutoffHz,
                120,
                400,
                10,
                (v) => patch({ maxCutoffHz: v }),
                "Maximum cutoff",
              ),
              "Highest the filter reaches. Deep voices: stay nearer 200 Hz.",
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
                "Wind sensitivity",
              ),
              "Higher counts milder low rumble as wind.",
            )}
            {slider(
              "Static rumble cut",
              clean.staticCutHz === 0 ? "off" : `${clean.staticCutHz} Hz`,
              range(
                clean.staticCutHz,
                0,
                100,
                10,
                (v) => patch({ staticCutHz: v }),
                "Static rumble cut",
              ),
              "Always-on gentle cut the dynamic filter rests at.",
            )}
          </div>

          {analysis && (
            <>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm tabular-nums sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">Wind gusts detected</dt>
                  <dd>
                    {analysis.events.length} · {Math.round(analysis.gustFraction * 100)}% of clip
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Low-frequency energy (&lt;120 Hz)</dt>
                  <dd>
                    {analysis.lfLevelDb.toFixed(1)} dBFS
                    {previewReady && rendered
                      ? ` → ${rendered.lfAfterDb.toFixed(1)} dBFS after`
                      : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Highest cutoff reached</dt>
                  <dd>{analysis.maxCutoffReachedHz} Hz</dd>
                </div>
              </dl>
              {analysis.events.length > 0 ? (
                <ul className="text-sm tabular-nums text-muted-foreground">
                  {analysis.events.slice(0, 12).map((event, i) => (
                    <li key={i}>
                      Gust {i + 1}: {formatClock(event.startSeconds)}–
                      {formatClock(event.endSeconds)} · cutoff to {event.peakCutoffHz} Hz
                    </li>
                  ))}
                  {analysis.events.length > 12 && <li>…and {analysis.events.length - 12} more</li>}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No gusts detected at these settings — if you can hear wind, raise sensitivity.
                </p>
              )}
            </>
          )}
          <p className="text-xs text-muted-foreground">
            Gusts are detected from low-frequency energy swamping the voice band — an estimate, not
            a weather report. A deep voice close to the mic can occasionally read as mild wind;
            lower sensitivity if calm speech triggers it.
          </p>

          {isWindIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Strength and static cut are both off — the render is an exact copy.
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
                    This should be mostly low rumble and buffeting. If you can hear clear voice in
                    it, lower the strength, maximum cutoff or sensitivity.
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
                if (out) download(out.url, windFileName(source.name, clean, "wav"));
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
                download(url, windFileName(source.name, clean, "mp3"));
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
