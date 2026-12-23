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
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import {
  analyzeStereoImager,
  DEFAULT_STEREO_IMAGER,
  isStereoImagerIdentity,
  monoCompatNote,
  renderStereoImager,
  sanitizeStereoImager,
  STEREO_IMAGER_PRESETS,
  stereoImagerFileName,
  stereoImagerLabel,
  stereoImagerPresetId,
  stereoImagerSummary,
  type StereoImagerSettings,
} from "@/lib/stereo-imager";
import { correlationNote } from "@/lib/stereo-tools";
import { errorMessage } from "@/lib/timeline";

/**
 * Stereo imager panel (Studio Sound page) — multiband width
 * (low/mid/high), mono-bass below 120 Hz, centre/side gain, a
 * mono-compatibility meter with correlation before/after and a
 * vectorscope. Pure DSP in src/lib/stereo-imager, free and
 * entirely in the browser. Nothing leaves the device until Save;
 * original never overwritten; signed-out can render + download.
 */
export function StereoImager({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<StereoImagerSettings>(DEFAULT_STEREO_IMAGER);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);
  const scopeRef = useRef<HTMLCanvasElement>(null);

  const clean = sanitizeStereoImager(settings);
  const duration = source?.seconds ?? 0;
  const label = stereoImagerLabel(clean);
  const presetId = stereoImagerPresetId(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const analysis = useMemo(
    () => (source ? analyzeStereoImager(source.channels, source.sampleRate, clean) : null),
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

  // Vectorscope: mid vertical, side horizontal (45° Lissajous).
  useEffect(() => {
    const canvas = scopeRef.current;
    if (!canvas || !analysis) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const size = canvas.width;
    const half = size / 2;
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(150,165,180,0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(half, 4);
    ctx.lineTo(half, size - 4);
    ctx.moveTo(4, half);
    ctx.lineTo(size - 4, half);
    ctx.stroke();
    // Mono diagonal guides (pure L / pure R at 45°).
    ctx.strokeStyle = "rgba(150,165,180,0.18)";
    ctx.beginPath();
    ctx.moveTo(4, size - 4);
    ctx.lineTo(size - 4, 4);
    ctx.moveTo(4, 4);
    ctx.lineTo(size - 4, size - 4);
    ctx.stroke();
    ctx.fillStyle = "rgba(250,204,21,0.55)";
    for (const [l, r] of analysis.scopePoints) {
      const side = (l - r) / 2;
      const mid = (l + r) / 2;
      const x = half + side * half * 1.4;
      const y = half - mid * half * 1.4;
      if (x >= 0 && x < size && y >= 0 && y < size) ctx.fillRect(x, y, 1.6, 1.6);
    }
  }, [analysis]);

  const patch = (p: Partial<StereoImagerSettings>) =>
    setSettings((prev) => sanitizeStereoImager({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderStereoImager(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — ${stereoImagerSummary(clean, analysis ?? undefined)} ${formatClock(duration)}`,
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
  const widthSlider = (name: string, value: number, key: "lowWidth" | "midWidth" | "highWidth") =>
    slider(
      name,
      `${value}%${value === 0 ? " (mono)" : value === 100 ? " (unchanged)" : ""}`,
      range(value, 0, 200, 5, (v) => patch({ [key]: v }), `${name} percent`),
    );
  const fmtCorr = (v: number | null | undefined) =>
    v === null || v === undefined ? "—" : v.toFixed(2);
  const fmtPct = (v: number | null | undefined) =>
    v === null || v === undefined ? "—" : `${Math.round(v)}%`;

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Stereo imager">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Stereo imager
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Width per frequency band instead of one knob for everything: keep the lows tight and mono
        below 120 Hz so bass survives phone speakers, then open up the mids and highs where stereo
        interest lives. The mono-compatibility meter shows how much level survives a mono fold-down,
        and the vectorscope pictures the image (vertical = centre, sideways spread = width). Honest
        limits: a mono recording has no side signal to widen — the Haas option fakes it with a short
        delay and sounds phasey, which the meter will show. Free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and shape its stereo image here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {STEREO_IMAGER_PRESETS.map((p) => (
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
            {STEREO_IMAGER_PRESETS.find((p) => p.id === presetId)?.blurb ??
              "Your own image settings — watch the mono-compatibility meter as you widen."}
          </p>

          {analysis?.monoSource && (
            <p className="rounded-xl border p-3 text-sm text-muted-foreground">
              This source is mono (or dual mono) — there is no stereo side signal, so the width
              sliders have nothing to widen. Turn on the Haas widener below to fake width with a
              short right-channel delay, knowing it sounds phasey and loses level in mono.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            {widthSlider("Low width (120–250 Hz)", clean.lowWidth, "lowWidth")}
            {widthSlider("Mid width (250 Hz–4 kHz)", clean.midWidth, "midWidth")}
            {widthSlider("High width (above 4 kHz)", clean.highWidth, "highWidth")}
            {slider(
              "Centre gain",
              `${clean.centreGainDb > 0 ? "+" : ""}${clean.centreGainDb} dB`,
              range(
                clean.centreGainDb,
                -12,
                12,
                0.5,
                (v) => patch({ centreGainDb: v }),
                "Centre gain dB",
              ),
            )}
            {slider(
              "Side gain",
              `${clean.sideGainDb > 0 ? "+" : ""}${clean.sideGainDb} dB`,
              range(
                clean.sideGainDb,
                -12,
                12,
                0.5,
                (v) => patch({ sideGainDb: v }),
                "Side gain dB",
              ),
            )}
            {slider(
              "Haas delay",
              `${clean.haasMs} ms`,
              range(
                clean.haasMs,
                3,
                30,
                1,
                (v) => patch({ haasMs: v }),
                "Haas delay ms",
                !clean.haas,
              ),
            )}
          </div>

          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={clean.monoBass}
                onCheckedChange={(v) => patch({ monoBass: v === true })}
                aria-label="Mono bass below 120 Hz"
              />
              Mono bass below 120 Hz
            </label>
            <label className="flex items-center gap-2">
              <Checkbox
                checked={clean.haas}
                onCheckedChange={(v) => patch({ haas: v === true })}
                aria-label="Haas widener"
              />
              Haas widener (fake width from mono — phasey)
            </label>
          </div>

          {analysis && (
            <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
              <div className="rounded-xl border p-3">
                <canvas
                  ref={scopeRef}
                  width={180}
                  height={180}
                  className="block"
                  role="img"
                  aria-label={`Vectorscope of the imaged render. Correlation ${fmtCorr(analysis.correlationAfter)}, mono fold-down keeps ${fmtPct(analysis.monoRetainedAfter)} of level.`}
                />
                <p className="mt-1 text-center text-xs text-muted-foreground">
                  Vectorscope · centre up, width sideways
                </p>
              </div>
              <div className="rounded-xl border p-3 text-sm">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                  <dt className="text-muted-foreground">Correlation</dt>
                  <dd>
                    {fmtCorr(analysis.correlationBefore)} → {fmtCorr(analysis.correlationAfter)}
                  </dd>
                  <dt className="text-muted-foreground">Mono fold-down keeps</dt>
                  <dd>
                    {fmtPct(analysis.monoRetainedBefore)} → {fmtPct(analysis.monoRetainedAfter)} of
                    level
                  </dd>
                  <dt className="text-muted-foreground">Side energy share</dt>
                  <dd>{Math.round(analysis.sideShareAfter * 100)}% of the render</dd>
                </dl>
                <p className="mt-2 text-muted-foreground">
                  {monoCompatNote(analysis.monoRetainedAfter)}{" "}
                  {correlationNote(analysis.correlationAfter)}
                </p>
              </div>
            </div>
          )}

          {isStereoImagerIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              All widths 100%, no mono bass, no gains — the render is an exact copy.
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
                if (out) download(out.url, stereoImagerFileName(source.name, clean, "wav"));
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
                download(url, stereoImagerFileName(source.name, clean, "mp3"));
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
