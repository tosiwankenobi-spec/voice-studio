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
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import {
  analyzeTransients,
  DEFAULT_TRANSIENT_SHAPER,
  isTransientIdentity,
  renderTransientShaper,
  sanitizeTransientShaper,
  TRANSIENT_PRESETS,
  transientFileName,
  transientLabel,
  transientPresetId,
  transientSummary,
  type TransientResult,
  type TransientShaperSettings,
} from "@/lib/transient-shaper";
import { errorMessage } from "@/lib/timeline";

/**
 * Transient shaper panel (Studio Sound page) — attack/sustain
 * envelope shaping: soften plosives and harsh consonants, or
 * sharpen dull speech and drum hits, without a threshold to set.
 * Pure DSP in src/lib/transient-shaper, free and entirely in the
 * browser. Nothing leaves the device until Save; original never
 * overwritten; signed-out can render + download.
 */
export function TransientShaper({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<TransientShaperSettings>(DEFAULT_TRANSIENT_SHAPER);
  const [rendered, setRendered] = useState<{
    key: string;
    result: TransientResult;
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeTransientShaper(settings);
  const duration = source?.seconds ?? 0;
  const label = transientLabel(clean);
  const presetId = transientPresetId(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;
  const result = previewReady ? rendered.result : null;

  const analysis = useMemo(
    () => (source ? analyzeTransients(source.channels, source.sampleRate, clean) : null),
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

  const patch = (p: Partial<TransientShaperSettings>) =>
    setSettings((prev) => sanitizeTransientShaper({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const nextResult = renderTransientShaper(source.channels, source.sampleRate, clean);
    const blob = encodeWavSamples(nextResult.channels, source.sampleRate);
    const next = { key: renderKey, result: nextResult, blob, url: URL.createObjectURL(blob) };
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
        text: `${source.name} — ${transientSummary(clean, analysis ?? undefined)} ${formatClock(duration)}`,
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
  const signed = (v: number) => `${v > 0 ? "+" : ""}${v}`;
  const lufsDiff =
    result && Number.isFinite(result.lufsBefore) && Number.isFinite(result.lufsAfter)
      ? result.lufsAfter - result.lufsBefore
      : 0;

  // Envelope graph: fast vs slow envelope (dB) with the gain curve.
  const graph = useMemo(() => {
    if (!analysis || analysis.points.length < 2) return null;
    const points = analysis.points;
    const w = 640;
    const h = 150;
    const dbY = (db: number) => h - ((Math.max(-60, Math.min(0, db)) + 60) / 60) * h;
    const gainY = (db: number) => h / 2 - (Math.max(-18, Math.min(18, db)) / 18) * (h / 2 - 4);
    const line = (pick: (p: (typeof points)[number]) => number, y: (v: number) => number) =>
      points
        .map(
          (p, i) =>
            `${i === 0 ? "M" : "L"}${((i / (points.length - 1)) * w).toFixed(1)},${y(pick(p)).toFixed(1)}`,
        )
        .join(" ");
    return {
      w,
      h,
      fast: line((p) => p.fastDb, dbY),
      slow: line((p) => p.slowDb, dbY),
      gain: line((p) => p.gainDb, gainY),
      zeroY: gainY(0),
    };
  }, [analysis]);

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Transient shaper">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioWaveform className="h-5 w-5 text-primary" /> Transient shaper
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Shape the starts of sounds separately from their body. Attack softens plosive pops and harsh
        consonants (negative) or sharpens dull speech and drum hits (positive); Sustain fattens or
        dries the decay that follows. There is no threshold to set — the panel compares a fast and a
        slow envelope and gains only the moments where they disagree, which the graph below shows.
        Honest limits: this is level-based envelope maths, not source separation — it cannot tell a
        plosive from a door slam, and a big sustain boost lifts room tone and reverb tails too.
        Free, in your browser, original never overwritten. Nothing leaves this device until you tap
        Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and shape its transients here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset">
            {TRANSIENT_PRESETS.map((p) => (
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
            {TRANSIENT_PRESETS.find((p) => p.id === presetId)?.blurb ??
              "Your own attack/sustain balance — watch the gain curve and judge B at matched loudness."}
          </p>

          <div className="grid gap-4 sm:grid-cols-3">
            {slider(
              "Attack (starts)",
              `${signed(clean.attack)}${clean.attack < 0 ? " softer" : clean.attack > 0 ? " sharper" : ""}`,
              range(clean.attack, -100, 100, 5, (v) => patch({ attack: v }), "Attack amount"),
            )}
            {slider(
              "Sustain (body)",
              `${signed(clean.sustain)}${clean.sustain < 0 ? " drier" : clean.sustain > 0 ? " fuller" : ""}`,
              range(clean.sustain, -100, 100, 5, (v) => patch({ sustain: v }), "Sustain amount"),
            )}
            {slider(
              "Sensitivity",
              `${clean.sensitivity}`,
              range(clean.sensitivity, 0, 100, 5, (v) => patch({ sensitivity: v }), "Sensitivity"),
            )}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={clean.autoLevel}
              onCheckedChange={(v) => patch({ autoLevel: v === true })}
              aria-label="Auto level-match to input loudness"
            />
            Auto level-match (gain B back to the original loudness, so A/B compares shape, not
            volume)
          </label>

          {analysis && graph && (
            <div className="rounded-xl border p-3">
              <svg
                viewBox={`0 0 ${graph.w} ${graph.h}`}
                className="w-full"
                role="img"
                aria-label={`Envelope graph. ${analysis.transientCount} transients detected, mean strength ${analysis.meanStrengthDb.toFixed(1)} dB. Largest attack move ${analysis.maxAttackGainDb.toFixed(1)} dB, largest sustain move ${analysis.maxSustainGainDb.toFixed(1)} dB.`}
              >
                <line
                  x1={0}
                  x2={graph.w}
                  y1={graph.zeroY}
                  y2={graph.zeroY}
                  stroke="rgba(150,165,180,0.35)"
                  strokeDasharray="4 4"
                />
                <path d={graph.slow} fill="none" stroke="rgba(150,165,180,0.8)" strokeWidth={1.5} />
                <path d={graph.fast} fill="none" stroke="#facc15" strokeWidth={1.5} />
                <path d={graph.gain} fill="none" stroke="#38bdf8" strokeWidth={1.5} />
              </svg>
              <p className="mt-1 text-xs text-muted-foreground">
                Yellow: fast envelope · grey: slow envelope · blue: gain being applied (dashed = no
                change). Where yellow jumps above grey, a transient starts.
              </p>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm tabular-nums sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground">Transients</dt>
                  <dd>{analysis.transientCount} detected</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Mean strength</dt>
                  <dd>
                    {analysis.transientCount
                      ? `${analysis.meanStrengthDb.toFixed(1)} dB (max ${analysis.maxStrengthDb.toFixed(1)})`
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Largest attack move</dt>
                  <dd>{signed(Number(analysis.maxAttackGainDb.toFixed(1)))} dB</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Largest sustain move</dt>
                  <dd>{signed(Number(analysis.maxSustainGainDb.toFixed(1)))} dB</dd>
                </div>
              </dl>
              {analysis.transientCount === 0 && (
                <p className="mt-2 text-sm text-muted-foreground">
                  No clear transients detected — this recording is steady, so there is little for
                  the shaper to grab. Raise Sensitivity or pick a clip with distinct starts.
                </p>
              )}
            </div>
          )}

          {isTransientIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Attack and sustain both 0 — the render is an exact copy.
            </p>
          )}
          {result && (
            <p className="text-sm text-muted-foreground tabular-nums">
              Loudness {Number.isFinite(result.lufsBefore) ? result.lufsBefore.toFixed(1) : "—"} →{" "}
              {Number.isFinite(result.lufsAfter) ? result.lufsAfter.toFixed(1) : "—"} LUFS
              {clean.autoLevel && Math.abs(result.matchGainDb) >= 0.1
                ? ` (level-match ${signed(Number(result.matchGainDb.toFixed(1)))} dB)`
                : ""}
              , ceiling -1 dB.
            </p>
          )}
          {result && !clean.autoLevel && Math.abs(lufsDiff) > 1 && (
            <p className="rounded-xl border p-3 text-sm text-muted-foreground">
              B is {Math.abs(lufsDiff).toFixed(1)} LU {lufsDiff > 0 ? "louder" : "quieter"} than A —
              louder usually sounds better, so turn auto level-match on before judging the shaping.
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
                if (out) download(out.url, transientFileName(source.name, clean, "wav"));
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
                const blob = encodeMp3Samples(out.result.channels, source.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, transientFileName(source.name, clean, "mp3"));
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
