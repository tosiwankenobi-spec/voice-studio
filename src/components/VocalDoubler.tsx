import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Copy, Download, Layers, Play, Save } from "lucide-react";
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
import { errorMessage } from "@/lib/timeline";
import {
  DOUBLER_DEFAULTS,
  DOUBLER_LIMITS,
  DOUBLER_PRESETS,
  doublerFileName,
  doublerLabel,
  doublerSummary,
  matchingDoublerPreset,
  renderDoubler,
  sanitizeDoubler,
  type DoublerSettings,
} from "@/lib/vocal-doubler";

/**
 * Vocal doubler (ADT) panel (Studio Sound page) — classic
 * artificial double-tracking: a short-delayed, slowly modulated
 * copy of the voice mixed under the dry signal, left/right delays
 * offset for stereo spread (src/lib/vocal-doubler). Mono in
 * renders stereo out; stereo in keeps its dry image. Honest
 * limits: a fake double, not a second take; short delays comb-
 * filter, so check mono. Free, in the browser, original never
 * overwritten; signed-out can render and download.
 */

export function VocalDoubler({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<DoublerSettings>(DOUBLER_DEFAULTS);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeDoubler(settings);
  const preset = matchingDoublerPreset(clean);
  const label = doublerLabel(clean);
  const duration = source?.seconds ?? 0;
  const monoIn = (source?.channels.length ?? 0) < 2;
  const renderKey = source
    ? `${source.url}|${clean.delayMs}|${clean.depth}|${clean.mix}|${clean.width}`
    : "";
  const previewReady = rendered?.key === renderKey;

  useEffect(() => {
    setSettings(DOUBLER_DEFAULTS);
    setSavedPath(null);
  }, [source?.url]);
  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  function set<K extends keyof DoublerSettings>(key: K, value: number) {
    setSettings((s) => ({ ...s, [key]: value }));
  }

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderDoubler(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — vocal doubler (${doublerSummary(clean, monoIn)}), ${formatClock(duration)}`,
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
      JSON.stringify([
        { title: label, path, seconds: Math.max(0.5, duration), text: source.name },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const slider = (
    key: keyof DoublerSettings,
    title: string,
    unit: string,
    hint: string,
  ) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {title}{" "}
        <span className="tabular-nums">
          {clean[key]}
          {unit}
        </span>
      </span>
      <input
        type="range"
        min={DOUBLER_LIMITS[key].min}
        max={DOUBLER_LIMITS[key].max}
        step={1}
        value={clean[key]}
        onChange={(e) => set(key, Number(e.target.value))}
        className="w-full accent-primary"
        aria-label={`Vocal doubler ${title.toLowerCase()}`}
      />
      <span className="text-muted-foreground">{hint}</span>
    </label>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Vocal doubler">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Copy className="h-5 w-5 text-primary" /> Vocal doubler (ADT)
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Artificial double-tracking, the classic studio trick: a copy of your voice delayed by a
        few milliseconds, slowly wobbling, mixed under the dry take and spread across the stereo
        field so one performance sounds like two. Honest limits: it&apos;s a fake double — a real
        second take still beats it — and short delays comb-filter, which can sound hollow or
        phasey, especially summed to mono on a phone speaker, so check mono before you commit.
        Free, in your browser, original never overwritten. Nothing leaves this device until you
        tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and double the voice here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {monoIn && (
            <p className="text-sm text-muted-foreground">
              This recording is mono — the render comes out stereo, dry voice centre with the
              double spread around it.
            </p>
          )}

          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Vocal doubler presets"
          >
            {DOUBLER_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={preset?.id === p.id ? "default" : "outline"}
                onClick={() => setSettings({ ...p.settings })}
              >
                {p.name}
              </Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {preset ? preset.blurb : "Custom — your own delay, wobble, mix and spread."}
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            {slider("delayMs", "Delay", " ms", "8–14 ms thickens, ~18 ms is classic ADT, 30+ starts to slap.")}
            {slider("depth", "Depth (wobble)", "%", "How far the delay drifts — movement is what sells the fake.")}
            {slider("mix", "Mix", "%", "Level of the double under the dry voice. 0% renders dry.")}
            {slider("width", "Width", "%", "Left/right delay offset — 0% keeps the double mono-safe.")}
          </div>

          <p className="text-sm">{doublerSummary(clean, monoIn)}</p>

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
            {(["wav", "mp3"] as const).map((ext) => (
              <Button
                key={ext}
                size="sm"
                variant="outline"
                onClick={() => {
                  const out = renderNow();
                  if (!out) return;
                  const blob =
                    ext === "wav" ? out.blob : encodeMp3Samples(out.channels, source.sampleRate);
                  const url = URL.createObjectURL(blob);
                  download(url, doublerFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Doubled {ext.toUpperCase()}
              </Button>
            ))}
            {user && (
              <Button size="sm" variant="outline" disabled={saving} onClick={() => void sendToTimeline()}>
                <Layers className="mr-1 h-4 w-4" /> Send to Timeline
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
