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
  DEFAULT_HUM,
  HUM_PRESETS,
  MAX_DEPTH_DB,
  MAX_HARMONICS,
  MAX_Q,
  MIN_DEPTH_DB,
  MIN_HARMONICS,
  MIN_Q,
  analyzeHum,
  humFileName,
  humFrequencies,
  humLabel,
  humPresetId,
  humSummary,
  isHumIdentity,
  renderHum,
  sanitizeHum,
  type HumSettings,
  type MainsHz,
} from "@/lib/hum-remover";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Hum remover panel (Studio Sound page) — RBJ notch filters at the
 * mains fundamental and harmonics; pure DSP in src/lib/hum-remover,
 * free and entirely in the browser. Detection measures harmonic
 * energy against neighbouring frequencies and suggests 50 vs 60 Hz
 * (labelled an estimate). Nothing leaves the device until Save;
 * original never overwritten; signed-out can render + download.
 */
export function HumRemover({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<HumSettings>(DEFAULT_HUM);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeHum(settings);
  const duration = source?.seconds ?? 0;
  const presetId = humPresetId(clean);
  const label = humLabel(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  // Detection depends only on the clip + selected mains, so slider
  // moves never recompute it.
  const analysis = useMemo(
    () => (source ? analyzeHum(source.channels, source.sampleRate, clean.mainsHz) : null),
    [source, clean.mainsHz],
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

  const patch = (p: Partial<HumSettings>) => setSettings((prev) => sanitizeHum({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderHum(source.channels, source.sampleRate, clean);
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
        voice: label,
        text: `${source.name} — ${humSummary(clean)} ${formatClock(duration)}`,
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

  const notches = source ? humFrequencies(clean, source.sampleRate) : [];
  const suggestion = analysis?.suggestedMains ?? null;

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Hum remover">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioWaveform className="h-5 w-5 text-primary" /> Hum remover
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Cut mains hum and buzz with narrow notch filters at the fundamental and its harmonics. Free,
        in your browser, original never overwritten. Nothing leaves this device until you tap Save.
        Honest limits: notches also cut voice content sitting on those exact frequencies, buzz with
        many harmonics needs more notches, and very narrow notches can ring — preview before saving.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and remove its hum here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {HUM_PRESETS.map((p) => (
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
              ? "Your own settings — the readout below shows the measured hum they target."
              : HUM_PRESETS.find((p) => p.id === presetId)!.blurb}
          </p>

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {label} · duration stays{" "}
            <strong>{formatClock(duration)}</strong>
          </p>

          {analysis && (
            <div className="rounded-xl border p-3 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                <dt className="text-muted-foreground">Estimated hum level ({clean.mainsHz} Hz)</dt>
                <dd>
                  {analysis.humLevelDb <= -100
                    ? "none measured"
                    : `${analysis.humLevelDb.toFixed(1)} dBFS`}
                </dd>
                <dt className="text-muted-foreground">Harmonic energy vs neighbours</dt>
                <dd>
                  50 Hz score {analysis.scores[50].toFixed(0)} · 60 Hz score{" "}
                  {analysis.scores[60].toFixed(0)}
                </dd>
              </dl>
              {!analysis.reliable ? (
                <p className="mt-1 text-muted-foreground">
                  This clip is too short to separate 50 from 60 Hz reliably — Canada and the US use
                  60 Hz, most of Europe 50 Hz.
                </p>
              ) : suggestion ? (
                <p className="mt-1 text-muted-foreground">
                  Estimate: this looks like <strong>{suggestion} Hz</strong> mains hum.
                  {suggestion !== clean.mainsHz && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="font-medium text-primary underline"
                        onClick={() => patch({ mainsHz: suggestion as MainsHz })}
                      >
                        Switch to {suggestion} Hz
                      </button>
                    </>
                  )}
                </p>
              ) : (
                <p className="mt-1 text-muted-foreground">
                  No clear mains hum stands out in this clip — if you can hear a buzz, try both
                  frequencies and A/B.
                </p>
              )}
              {analysis.harmonics.length > 0 && (
                <p className="mt-1 text-muted-foreground tabular-nums">
                  {analysis.harmonics
                    .map(
                      (h) =>
                        `${h.freq} Hz ${h.levelDb <= -100 ? "—" : `${h.levelDb.toFixed(0)} dB`} (+${h.excessDb.toFixed(0)} over neighbours)`,
                    )
                    .join(" · ")}
                </p>
              )}
            </div>
          )}

          <div className="space-y-4">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={clean.enabled}
                onCheckedChange={(v) => patch({ enabled: v === true })}
                aria-label="Hum remover on"
              />
              <span>
                <span className="font-medium">Notch filters on</span>
                <span className="block text-muted-foreground">
                  Notches at {notches.length > 0 ? notches.join(", ") : "—"} Hz.
                </span>
              </span>
            </label>

            <div
              className="flex flex-wrap items-center gap-1"
              role="group"
              aria-label="Mains frequency"
            >
              {([50, 60] as MainsHz[]).map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={clean.mainsHz === m ? "default" : "outline"}
                  onClick={() => patch({ mainsHz: m })}
                >
                  {m} Hz{m === 60 ? " (Canada/US)" : " (Europe)"}
                </Button>
              ))}
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              {slider(
                "Harmonics",
                clean.harmonics === 0
                  ? "fundamental only"
                  : `+${clean.harmonics} (to ${clean.mainsHz * (clean.harmonics + 1)} Hz)`,
                <input
                  type="range"
                  min={MIN_HARMONICS}
                  max={MAX_HARMONICS}
                  step={1}
                  value={clean.harmonics}
                  disabled={!clean.enabled}
                  onChange={(e) => patch({ harmonics: Number(e.target.value) })}
                  className="w-full accent-primary disabled:opacity-40"
                  aria-label="Extra harmonics"
                />,
                "Buzz lives in the harmonics (120, 180, 240 Hz…). More notches, more voice cut.",
              )}
              {slider(
                "Notch width (Q)",
                `Q ${clean.q}`,
                <input
                  type="range"
                  min={MIN_Q}
                  max={MAX_Q}
                  step={1}
                  value={clean.q}
                  disabled={!clean.enabled}
                  onChange={(e) => patch({ q: Number(e.target.value) })}
                  className="w-full accent-primary disabled:opacity-40"
                  aria-label="Notch width Q"
                />,
                "Higher Q = narrower notch, less voice damage; too narrow can ring or miss drifting hum.",
              )}
              {slider(
                "Depth",
                `${clean.depthDb} dB`,
                <input
                  type="range"
                  min={MIN_DEPTH_DB}
                  max={MAX_DEPTH_DB}
                  step={1}
                  value={clean.depthDb}
                  disabled={!clean.enabled}
                  onChange={(e) => patch({ depthDb: Number(e.target.value) })}
                  className="w-full accent-primary disabled:opacity-40"
                  aria-label="Notch depth decibels"
                />,
                "Cut at each harmonic centre. 12 gentle, 24 standard, 40 strong.",
              )}
            </div>
          </div>

          {isHumIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              The notches are off (or depth is zero) — the render is an exact copy.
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
                if (out) download(out.url, humFileName(source.name, clean, "wav"));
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
                download(url, humFileName(source.name, clean, "mp3"));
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
