import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Save, Wind } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  DEESSER_PRESETS,
  DEFAULT_DEESSER,
  MAX_AMOUNT_DB,
  MAX_BREATH_DB,
  MAX_FREQUENCY_HZ,
  MAX_THRESHOLD_DB,
  MIN_AMOUNT_DB,
  MIN_BREATH_DB,
  MIN_FREQUENCY_HZ,
  MIN_THRESHOLD_DB,
  analyzeDeesser,
  deesserFileName,
  deesserLabel,
  deesserPresetId,
  deesserSummary,
  isDeesserIdentity,
  renderDeesser,
  sanitizeDeesser,
  type DeesserSettings,
} from "@/lib/deesser";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * De-esser & breath control panel (Studio Sound page) — split-band
 * de-essing (reduction only above the split frequency) plus
 * heuristic breath detection/reduction; pure DSP in
 * src/lib/deesser, free and entirely in the browser. Detected
 * breath timestamps are listed so the user can preview the
 * heuristic before saving. Nothing leaves the device until Save;
 * original never overwritten; signed-out can render + download.
 */
export function Deesser({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<DeesserSettings>(DEFAULT_DEESSER);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeDeesser(settings);
  const duration = source?.seconds ?? 0;
  const presetId = deesserPresetId(clean);
  const label = deesserLabel(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const analysis = useMemo(
    () => (source ? analyzeDeesser(source.channels, source.sampleRate, clean) : null),
    // clean is a fresh object each render; key on its JSON instead
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, JSON.stringify(clean)],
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

  const patch = (p: Partial<DeesserSettings>) =>
    setSettings((prev) => sanitizeDeesser({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderDeesser(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — ${deesserSummary(clean)} ${formatClock(duration)}`,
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
    <section className="rounded-2xl border bg-card p-5" aria-label="De-esser and breath control">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Wind className="h-5 w-5 text-primary" /> De-esser &amp; breath control
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Tame harsh "s" and "sh" sounds without dulling the voice — reduction applies only above the
        split frequency — and turn down the breaths between sentences. Free, in your browser,
        original never overwritten. Nothing leaves this device until you tap Save. This is classic
        DSP plus a breath heuristic, not AI: preview first, because too much de-essing dulls
        consonants and quiet words can be mistaken for breaths.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and de-ess it here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {DEESSER_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={presetId === p.id ? "default" : "outline"}
                onClick={() => patch({ ...p.settings, deessEnabled: true })}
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
              ? "Your own settings — the readout below shows exactly how much sibilance reduction they cause on this clip."
              : DEESSER_PRESETS.find((p) => p.id === presetId)!.blurb}
          </p>

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {label} · duration stays{" "}
            <strong>{formatClock(duration)}</strong>
          </p>

          {analysis && (
            <div className="rounded-xl border p-3 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                <dt className="text-muted-foreground">Sibilance reduction (max)</dt>
                <dd>{analysis.maxGrDb.toFixed(1)} dB</dd>
                <dt className="text-muted-foreground">
                  Sibilance reduction (average while active)
                </dt>
                <dd>
                  {analysis.activeAvgGrDb.toFixed(1)} dB ·{" "}
                  {Math.round(analysis.activeFraction * 100)}% of the clip
                </dd>
                <dt className="text-muted-foreground">Likely breaths detected</dt>
                <dd>{analysis.breaths.length}</dd>
              </dl>
              {analysis.maxGrDb < 0.5 && clean.deessEnabled && (
                <p className="mt-1 text-muted-foreground">
                  Almost no sibilance crosses the threshold — lower it or raise the amount to hear
                  an effect.
                </p>
              )}
              {analysis.breaths.length > 0 ? (
                <p className="mt-1 text-muted-foreground">
                  Breath timestamps:{" "}
                  {analysis.breaths
                    .slice(0, 24)
                    .map((b) => formatClock(b.start))
                    .join(", ")}
                  {analysis.breaths.length > 24 && ` …and ${analysis.breaths.length - 24} more`}.
                  Check a few against the original — quiet words can be mistaken for breaths.
                </p>
              ) : (
                <p className="mt-1 text-muted-foreground">
                  No likely breaths found between speech — breath reduction will change nothing on
                  this clip.
                </p>
              )}
            </div>
          )}

          <div className="space-y-4">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={clean.deessEnabled}
                onCheckedChange={(v) => patch({ deessEnabled: v === true })}
                aria-label="De-esser on"
              />
              <span>
                <span className="font-medium">De-esser</span>
                <span className="block text-muted-foreground">
                  Split-band: only audio above the split frequency is turned down, and only while it
                  is loud.
                </span>
              </span>
            </label>
            <div className="grid gap-4 sm:grid-cols-3">
              {slider(
                "Amount",
                `up to ${clean.amountDb} dB`,
                <input
                  type="range"
                  min={MIN_AMOUNT_DB}
                  max={MAX_AMOUNT_DB}
                  step={0.5}
                  value={clean.amountDb}
                  disabled={!clean.deessEnabled}
                  onChange={(e) => patch({ amountDb: Number(e.target.value) })}
                  className="w-full accent-primary disabled:opacity-40"
                  aria-label="De-ess amount decibels"
                />,
                "Maximum sibilance reduction. 3 gentle, 6 standard, 10 strong.",
              )}
              {slider(
                "Threshold",
                `${clean.thresholdDb} dB`,
                <input
                  type="range"
                  min={MIN_THRESHOLD_DB}
                  max={MAX_THRESHOLD_DB}
                  step={1}
                  value={clean.thresholdDb}
                  disabled={!clean.deessEnabled}
                  onChange={(e) => patch({ thresholdDb: Number(e.target.value) })}
                  className="w-full accent-primary disabled:opacity-40"
                  aria-label="De-ess threshold decibels"
                />,
                "How loud the high band must be before reduction starts. Lower = catches more.",
              )}
              {slider(
                "Split frequency",
                `${clean.frequencyHz} Hz`,
                <input
                  type="range"
                  min={MIN_FREQUENCY_HZ}
                  max={MAX_FREQUENCY_HZ}
                  step={100}
                  value={clean.frequencyHz}
                  disabled={!clean.deessEnabled}
                  onChange={(e) => patch({ frequencyHz: Number(e.target.value) })}
                  className="w-full accent-primary disabled:opacity-40"
                  aria-label="Split frequency hertz"
                />,
                "Where sibilance lives for this voice. Deeper voices lower, brighter voices higher.",
              )}
            </div>

            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={clean.breathEnabled}
                onCheckedChange={(v) => patch({ breathEnabled: v === true })}
                aria-label="Breath control on"
              />
              <span>
                <span className="font-medium">Breath control</span>
                <span className="block text-muted-foreground">
                  Turns detected breaths down — reduced, never removed, so speech still sounds
                  human.
                </span>
              </span>
            </label>
            <div className="grid gap-4 sm:grid-cols-3">
              {slider(
                "Breath reduction",
                `-${clean.breathReductionDb} dB`,
                <input
                  type="range"
                  min={MIN_BREATH_DB}
                  max={MAX_BREATH_DB}
                  step={1}
                  value={clean.breathReductionDb}
                  disabled={!clean.breathEnabled}
                  onChange={(e) => patch({ breathReductionDb: Number(e.target.value) })}
                  className="w-full accent-primary disabled:opacity-40"
                  aria-label="Breath reduction decibels"
                />,
                "6 dB halves breath loudness; 12 dB or more makes them barely there.",
              )}
            </div>
          </div>

          {isDeesserIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Both stages are off (or at zero) — the render is an exact copy.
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
                if (out) download(out.url, deesserFileName(source.name, clean, "wav"));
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
                download(url, deesserFileName(source.name, clean, "mp3"));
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
