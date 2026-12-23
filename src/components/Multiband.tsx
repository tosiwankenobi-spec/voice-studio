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
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import {
  analyzeMultiband,
  BAND_META,
  DEFAULT_MULTIBAND,
  isMultibandIdentity,
  MULTIBAND_PRESETS,
  multibandFileName,
  multibandLabel,
  multibandPresetId,
  multibandSummary,
  renderMultiband,
  sanitizeMultiband,
  type MultibandBand,
  type MultibandResult,
  type MultibandSettings,
} from "@/lib/multiband";
import { errorMessage } from "@/lib/timeline";

/**
 * Multiband compressor panel (Studio Sound page) — low/mid/high
 * bands split at 250 Hz / 4 kHz, each with threshold/ratio/gain,
 * solo and bypass, per-band gain-reduction meters, overall makeup
 * and auto level-match. Pure DSP in src/lib/multiband, free and
 * entirely in the browser. Nothing leaves the device until Save;
 * original never overwritten; signed-out can render + download.
 */
export function Multiband({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<MultibandSettings>(DEFAULT_MULTIBAND);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    result: MultibandResult;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeMultiband(settings);
  const duration = source?.seconds ?? 0;
  const label = multibandLabel(clean);
  const presetId = multibandPresetId(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const grStats = useMemo(
    () => (source ? analyzeMultiband(source.channels, source.sampleRate, clean) : null),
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

  const patch = (p: Partial<MultibandSettings>) =>
    setSettings((prev) => sanitizeMultiband({ ...prev, ...p }));
  const patchBand = (index: number, p: Partial<MultibandBand>) =>
    setSettings((prev) => {
      const bands = prev.bands.map((b, i) =>
        i === index ? { ...b, ...p } : b,
      ) as MultibandSettings["bands"];
      return sanitizeMultiband({ ...prev, bands });
    });

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderMultiband(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — ${multibandSummary(clean, out.result)} ${formatClock(duration)}`,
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
  const anySolo = clean.bands.some((b) => b.solo);

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Multiband compressor">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Multiband compressor
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Compress lows, mids and highs separately — split at 250 Hz and 4 kHz — so boomy bass or
        harsh sibilance can be tamed without squashing the whole voice. Solo a band to hear what it
        contains. Honest warning: this is easy to overdo, and the crossover bands are phase-shifted
        against each other, so heavy band gains can colour the joins. Auto level-match keeps the A/B
        honest. Free, in your browser, original never overwritten. Nothing leaves this device until
        you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and shape its bands here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {MULTIBAND_PRESETS.map((p) => (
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
            {MULTIBAND_PRESETS.find((p) => p.id === presetId)?.blurb ??
              "Your own band settings — watch the gain-reduction meters and keep it subtle."}
          </p>

          <div className="grid gap-3 lg:grid-cols-3">
            {BAND_META.map((meta, i) => {
              const b = clean.bands[i]!;
              const gr = grStats?.[i];
              const dimmed = anySolo && !b.solo;
              return (
                <div
                  key={meta.id}
                  className={`rounded-xl border p-3 ${dimmed ? "opacity-50" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium">
                      {meta.name}{" "}
                      <span className="text-sm font-normal text-muted-foreground">
                        {meta.range}
                      </span>
                    </p>
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        variant={b.solo ? "default" : "outline"}
                        aria-pressed={b.solo}
                        onClick={() => patchBand(i, { solo: !b.solo })}
                      >
                        Solo
                      </Button>
                      <Button
                        size="sm"
                        variant={b.bypass ? "default" : "outline"}
                        aria-pressed={b.bypass}
                        onClick={() => patchBand(i, { bypass: !b.bypass })}
                      >
                        Bypass
                      </Button>
                    </div>
                  </div>

                  <div className="mt-2" aria-label={`${meta.name} gain reduction meter`}>
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Gain reduction</span>
                      <span className="tabular-nums">
                        {b.bypass
                          ? "bypassed"
                          : gr
                            ? `max ${gr.maxGrDb.toFixed(1)} dB · avg ${gr.activeAvgGrDb.toFixed(1)} dB · ${Math.round(gr.activeFraction * 100)}% of clip`
                            : "—"}
                      </span>
                    </div>
                    <div className="mt-1 h-2 rounded bg-muted">
                      <div
                        className="h-full rounded bg-primary/80"
                        style={{
                          width: `${Math.min(100, ((gr?.maxGrDb ?? 0) / 12) * 100)}%`,
                        }}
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
                        b.bypass,
                      ),
                    )}
                    {slider(
                      "Ratio",
                      `${b.ratio.toFixed(1)}:1`,
                      range(
                        b.ratio,
                        1,
                        20,
                        0.1,
                        (v) => patchBand(i, { ratio: v }),
                        `${meta.name} ratio`,
                        b.bypass,
                      ),
                    )}
                    {slider(
                      "Band gain",
                      `${b.gainDb > 0 ? "+" : ""}${b.gainDb.toFixed(1)} dB`,
                      range(
                        b.gainDb,
                        -12,
                        12,
                        0.5,
                        (v) => patchBand(i, { gainDb: v }),
                        `${meta.name} gain dB`,
                      ),
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {slider(
              "Makeup gain",
              `+${clean.makeupDb.toFixed(1)} dB`,
              range(clean.makeupDb, 0, 24, 0.5, (v) => patch({ makeupDb: v }), "Makeup gain dB"),
            )}
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={clean.autoLevel}
                onCheckedChange={(v) => patch({ autoLevel: v === true })}
                aria-label="Auto level-match"
              />
              <span>
                <span className="font-medium">Auto level-match</span>
                <span className="block text-muted-foreground">
                  Match the original&apos;s LUFS after makeup so A/B compares balance, not loudness.
                  Off while a band is soloed.
                </span>
              </span>
            </label>
          </div>

          {isMultibandIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Every band is neutral — the render is an exact copy.
            </p>
          )}
          {anySolo && (
            <p className="text-sm text-muted-foreground">
              Solo is on — the render contains only the soloed band(s), useful for hearing what
              lives there, not a finished mix.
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
                    !anySolo &&
                    ` (match gain ${result.matchGainDb > 0 ? "+" : ""}${result.matchGainDb.toFixed(1)} dB)`}
                </dd>
                {BAND_META.map((meta, i) => (
                  <Fragment key={meta.id}>
                    <dt className="text-muted-foreground">{meta.name} gain reduction</dt>
                    <dd>
                      max {result.bands[i]!.maxGrDb.toFixed(1)} dB · avg{" "}
                      {result.bands[i]!.activeAvgGrDb.toFixed(1)} dB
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
              {result.bands.some((b) => b.maxGrDb > 12) && (
                <p className="mt-1 text-muted-foreground">
                  A band is reducing by more than 12 dB at its peak — that is heavy; listen for
                  pumping or a hollowed-out band and consider easing threshold or ratio.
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
                if (out) download(out.url, multibandFileName(source.name, clean, "wav"));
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
                download(url, multibandFileName(source.name, clean, "mp3"));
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
