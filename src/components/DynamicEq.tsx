import { Fragment, useEffect, useMemo, useRef, useState } from "react";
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
  analyzeDynamicEq,
  DEFAULT_DYNAMIC_EQ,
  DYNAMIC_EQ_META,
  DYNAMIC_EQ_PRESETS,
  dynamicEqFileName,
  dynamicEqLabel,
  dynamicEqPresetId,
  dynamicEqSummary,
  isDynamicEqIdentity,
  renderDynamicEq,
  sanitizeDynamicEq,
  type DynamicEqBand,
  type DynamicEqResult,
  type DynamicEqSettings,
} from "@/lib/dynamic-eq";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Dynamic EQ panel (Studio Sound page) — boom/mud/harshness bands
 * whose gain moves only when that region gets loud. Pure DSP in
 * src/lib/dynamic-eq, free and entirely in the browser. Nothing
 * leaves the device until Save; original never overwritten;
 * signed-out can render + download.
 */
export function DynamicEq({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<DynamicEqSettings>(DEFAULT_DYNAMIC_EQ);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    result: DynamicEqResult;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeDynamicEq(settings);
  const duration = source?.seconds ?? 0;
  const label = dynamicEqLabel(clean);
  const presetId = dynamicEqPresetId(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const moveStats = useMemo(
    () => (source ? analyzeDynamicEq(source.channels, source.sampleRate, clean) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, renderKey],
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

  const patch = (p: Partial<DynamicEqSettings>) =>
    setSettings((prev) => sanitizeDynamicEq({ ...prev, ...p }));
  const patchBand = (index: number, p: Partial<DynamicEqBand>) =>
    setSettings((prev) => {
      const bands = prev.bands.map((b, i) =>
        i === index ? { ...b, ...p } : b,
      ) as DynamicEqSettings["bands"];
      return sanitizeDynamicEq({ ...prev, bands });
    });

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderDynamicEq(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — ${dynamicEqSummary(clean, out.result)} ${formatClock(duration)}`,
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
    disabled = false,
  ) => (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-primary disabled:opacity-40"
      aria-label={aria}
    />
  );

  const result = previewReady ? rendered?.result : undefined;
  const lufsDiff =
    result && Number.isFinite(result.lufsBefore) && Number.isFinite(result.lufsAfter)
      ? result.lufsAfter - result.lufsBefore
      : 0;

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Dynamic EQ">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Dynamic EQ
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        EQ that moves only when a problem frequency gets loud: boom around 100 Hz, mud around 300 Hz
        and harshness around 3.5 kHz each duck (or boost) only while that region crosses its
        threshold — quiet passages stay exactly as recorded. That is the difference from the static
        5-band EQ, which cuts all the time; from the de-esser, which targets sibilance; and from the
        multiband compressor, which squeezes whole low/mid/high ranges. Free, in your browser,
        original never overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and tame its problem frequencies here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {DYNAMIC_EQ_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={presetId === p.id ? "default" : "outline"}
                onClick={() => setSettings(structuredClone(p.settings))}
              >
                {p.label}
              </Button>
            ))}
            {presetId === "custom" && (
              <span className="text-sm text-muted-foreground">custom settings</span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {DYNAMIC_EQ_PRESETS.find((p) => p.id === presetId)?.blurb ??
              "Your own band settings — watch the movement meters; a band that never moves is set too high, one that never rests is set too low."}
          </p>

          <div className="grid gap-3 lg:grid-cols-3">
            {DYNAMIC_EQ_META.map((meta, i) => {
              const b = clean.bands[i]!;
              const st = moveStats?.[i];
              return (
                <div
                  key={meta.id}
                  className={`rounded-xl border p-3 ${b.enabled ? "" : "opacity-60"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium">
                      {meta.name}{" "}
                      <span className="text-sm font-normal text-muted-foreground">
                        {meta.range}
                      </span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {meta.hint}
                      </span>
                    </p>
                    <label className="flex items-center gap-1 text-sm">
                      <Checkbox
                        checked={b.enabled}
                        onCheckedChange={(v) => patchBand(i, { enabled: v === true })}
                        aria-label={`${meta.name} enabled`}
                      />
                      On
                    </label>
                  </div>

                  <div className="mt-2" aria-label={`${meta.name} movement meter`}>
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Band movement</span>
                      <span className="tabular-nums">
                        {!b.enabled
                          ? "off"
                          : st
                            ? `max ${st.maxMoveDb.toFixed(1)} dB · avg ${st.activeAvgMoveDb.toFixed(1)} dB · ${Math.round(st.activeFraction * 100)}% of clip`
                            : "—"}
                      </span>
                    </div>
                    <div className="mt-1 h-2 rounded bg-muted">
                      <div
                        className="h-full rounded bg-primary/80"
                        style={{ width: `${Math.min(100, ((st?.maxMoveDb ?? 0) / 12) * 100)}%` }}
                      />
                    </div>
                  </div>

                  <div className="mt-3 space-y-3">
                    {slider(
                      "Threshold",
                      `${b.thresholdDb.toFixed(1)} dB`,
                      range(
                        b.thresholdDb,
                        -48,
                        0,
                        0.5,
                        (v) => patchBand(i, { thresholdDb: v }),
                        `${meta.name} threshold dB`,
                        !b.enabled,
                      ),
                    )}
                    {slider(
                      "Max move",
                      `${b.amountDb > 0 ? "+" : ""}${b.amountDb.toFixed(1)} dB ${b.amountDb < 0 ? "(cut)" : b.amountDb > 0 ? "(boost)" : ""}`,
                      range(
                        b.amountDb,
                        -12,
                        12,
                        0.5,
                        (v) => patchBand(i, { amountDb: v }),
                        `${meta.name} max move dB`,
                        !b.enabled,
                      ),
                    )}
                  </div>
                </div>
              );
            })}
          </div>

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

          {isDynamicEqIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Every band is off or set to no move — the render is an exact copy.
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
                <dt className="text-muted-foreground">Loudness</dt>
                <dd>
                  {Number.isFinite(result.lufsBefore) ? result.lufsBefore.toFixed(1) : "—"} →{" "}
                  {Number.isFinite(result.lufsAfter) ? result.lufsAfter.toFixed(1) : "—"} LUFS
                  {clean.autoLevel &&
                    ` (match gain ${result.matchGainDb > 0 ? "+" : ""}${result.matchGainDb.toFixed(1)} dB)`}
                </dd>
                {DYNAMIC_EQ_META.map((meta, i) => (
                  <Fragment key={meta.id}>
                    <dt className="text-muted-foreground">{meta.name} movement</dt>
                    <dd>
                      max {result.bands[i]!.maxMoveDb.toFixed(1)} dB · avg{" "}
                      {result.bands[i]!.activeAvgMoveDb.toFixed(1)} dB ·{" "}
                      {Math.round(result.bands[i]!.activeFraction * 100)}% of clip
                    </dd>
                  </Fragment>
                ))}
              </dl>
              {!clean.autoLevel && Math.abs(lufsDiff) > 1 && (
                <p className="mt-1 text-muted-foreground">
                  B is {Math.abs(lufsDiff).toFixed(1)} LU {lufsDiff > 0 ? "louder" : "quieter"} than
                  A — louder usually sounds &quot;better&quot;, so judge carefully or turn on auto
                  level-match.
                </p>
              )}
              {result.bands.some((b) => b.maxMoveDb > 9) && (
                <p className="mt-1 text-muted-foreground">
                  A band is moving more than 9 dB — that is a lot; listen for the region pumping in
                  and out and consider a smaller max move.
                </p>
              )}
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
                if (out) download(out.url, dynamicEqFileName(source.name, clean, "wav"));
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
                download(url, dynamicEqFileName(source.name, clean, "mp3"));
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
