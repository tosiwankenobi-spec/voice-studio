import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Flame, Layers, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import {
  DEFAULT_SATURATION,
  SATURATION_MODES,
  renderSaturation,
  sanitizeSaturation,
  saturationFileName,
  saturationLabel,
  saturationSummary,
  type SaturationResult,
  type SaturationSettings,
} from "@/lib/saturation";
import { errorMessage } from "@/lib/timeline";

/**
 * Saturation & warmth (exciter) panel (Studio Sound page) — adds
 * harmonic distortion on purpose: tape tanh, asymmetric tube, high-
 * band exciter, console cubic. Pure DSP in src/lib/saturation, free
 * and entirely in the browser. Auto level-match keeps A/B honest
 * (tone, not loudness). Nothing leaves the device until Save;
 * original never overwritten; signed-out can render + download.
 */
export function Saturation({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<SaturationSettings>(DEFAULT_SATURATION);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    result: SaturationResult;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeSaturation(settings);
  const duration = source?.seconds ?? 0;
  const label = saturationLabel(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;
  const mode = SATURATION_MODES.find((m) => m.id === clean.mode)!;

  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  const patch = (p: Partial<SaturationSettings>) =>
    setSettings((prev) => sanitizeSaturation({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderSaturation(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — ${saturationSummary(clean, out.result)} ${formatClock(duration)}`,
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
  const lufsDiff =
    result && Number.isFinite(result.lufsBefore) && Number.isFinite(result.lufsAfter)
      ? result.lufsAfter - result.lufsBefore
      : 0;
  const bandRows = result
    ? ([
        ["Low <250 Hz", result.bandsBefore.low, result.bandsAfter.low],
        ["Mid 250 Hz–2 kHz", result.bandsBefore.mid, result.bandsAfter.mid],
        ["Presence 2–8 kHz", result.bandsBefore.presence, result.bandsAfter.presence],
        ["Air >8 kHz", result.bandsBefore.air, result.bandsAfter.air],
      ] as const)
    : [];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Saturation and warmth">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Flame className="h-5 w-5 text-primary" /> Saturation &amp; warmth
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Add harmonic warmth on purpose — tape glue, tube glow, an exciter for air, or console drive.
        This is distortion by design, so subtle settings usually win: start with drive 20–40 and
        blend with Mix. Auto level-match keeps the A/B honest, comparing tone instead of loudness.
        Free, in your browser, original never overwritten. Nothing leaves this device until you tap
        Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and warm it up here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Mode">
            {SATURATION_MODES.map((m) => (
              <Button
                key={m.id}
                size="sm"
                variant={clean.mode === m.id ? "default" : "outline"}
                onClick={() => patch({ mode: m.id })}
              >
                {m.name}
              </Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{mode.blurb}</p>

          <div className="grid gap-4 sm:grid-cols-2">
            {slider(
              "Drive",
              `${Math.round(clean.drive)}`,
              range(clean.drive, 0, 100, 1, (v) => patch({ drive: v }), "Drive"),
              "How hard the waveshaper is pushed. 0 is an exact copy.",
            )}
            {slider(
              "Mix",
              `${Math.round(clean.mix)}%`,
              range(clean.mix, 0, 100, 1, (v) => patch({ mix: v }), "Wet mix percent"),
              "Blend of saturated (wet) against the original (dry).",
            )}
            {slider(
              "Tone",
              clean.tone === 0
                ? "flat"
                : `${clean.tone > 0 ? "+" : ""}${Math.round(clean.tone)} ${clean.tone > 0 ? "bright" : "dark"}`,
              range(clean.tone, -50, 50, 1, (v) => patch({ tone: v }), "Tone tilt"),
              "Tilts the wet path darker or brighter.",
            )}
            {slider(
              "Output",
              `${clean.outputDb > 0 ? "+" : ""}${clean.outputDb.toFixed(1)} dB`,
              range(clean.outputDb, -12, 12, 0.5, (v) => patch({ outputDb: v }), "Output trim dB"),
              "Trim after level-matching; a -1 dB ceiling still applies.",
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={clean.autoLevel}
                onCheckedChange={(v) => patch({ autoLevel: v === true })}
                aria-label="Auto level-match"
              />
              <span>
                <span className="font-medium">Auto level-match</span>
                <span className="block text-muted-foreground">
                  Match the original&apos;s LUFS so A/B compares tone, not loudness.
                </span>
              </span>
            </label>
            <div className="text-sm">
              <span className="font-medium">Oversampling</span>
              <div className="mt-1 flex gap-1" role="group" aria-label="Oversampling">
                {([1, 2, 4] as const).map((f) => (
                  <Button
                    key={f}
                    size="sm"
                    variant={clean.oversample === f ? "default" : "outline"}
                    onClick={() => patch({ oversample: f })}
                  >
                    {f === 1 ? "Off" : `${f}x`}
                  </Button>
                ))}
              </div>
              <span className="text-muted-foreground">
                Reduces aliasing fizz from the waveshaper; 4x renders slower.
              </span>
            </div>
          </div>

          {(clean.drive === 0 || clean.mix === 0) && clean.outputDb === 0 && (
            <p className="text-sm text-muted-foreground">
              Drive or Mix is at zero — the render is an exact copy.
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
                <dt className="text-muted-foreground">Added distortion (estimate)</dt>
                <dd>≈{result.thdPct.toFixed(1)}%</dd>
                <dt className="text-muted-foreground">Loudness</dt>
                <dd>
                  {Number.isFinite(result.lufsBefore) ? result.lufsBefore.toFixed(1) : "—"} →{" "}
                  {Number.isFinite(result.lufsAfter) ? result.lufsAfter.toFixed(1) : "—"} LUFS
                  {clean.autoLevel &&
                    ` (match gain ${result.matchGainDb > 0 ? "+" : ""}${result.matchGainDb.toFixed(1)} dB)`}
                </dd>
              </dl>
              {!clean.autoLevel && Math.abs(lufsDiff) > 1 && (
                <p className="mt-1 text-muted-foreground">
                  B is {Math.abs(lufsDiff).toFixed(1)} LU {lufsDiff > 0 ? "louder" : "quieter"} than
                  A — louder usually sounds &quot;better&quot;, so judge carefully or turn on auto
                  level-match.
                </p>
              )}
              <div className="mt-2 space-y-1" aria-label="Band energy before and after">
                {bandRows.map(([name, before, after]) => (
                  <div key={name} className="grid grid-cols-[7.5rem_1fr_6.5rem] items-center gap-2">
                    <span className="text-muted-foreground">{name}</span>
                    <span className="relative h-2 rounded bg-muted">
                      <span
                        className="absolute inset-y-0 left-0 rounded bg-muted-foreground/40"
                        style={{ width: `${Math.min(100, before)}%` }}
                      />
                      <span
                        className="absolute inset-y-0 left-0 rounded bg-primary/80"
                        style={{ width: `${Math.min(100, after)}%` }}
                      />
                    </span>
                    <span className="tabular-nums">
                      {before.toFixed(0)}% → {after.toFixed(0)}%
                    </span>
                  </div>
                ))}
                <p className="text-muted-foreground">
                  Band energy share, before (grey) vs after (colour) — harmonics show up as energy
                  moving into presence/air.
                </p>
              </div>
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
                if (out) download(out.url, saturationFileName(source.name, clean, "wav"));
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
                download(url, saturationFileName(source.name, clean, "mp3"));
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
