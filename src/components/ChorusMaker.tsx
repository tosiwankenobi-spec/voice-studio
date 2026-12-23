import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioLines, Download, Layers, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import {
  CHORUS_DEFAULTS,
  CHORUS_PRESETS,
  chorusFileName,
  chorusLabel,
  chorusSummary,
  matchingChorusPreset,
  renderChorus,
  sanitizeChorus,
  type ChorusSettings,
} from "@/lib/chorus-maker";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Chorus maker panel (Studio Sound) — modulated-delay chorus
 * (src/lib/chorus-maker) with rate, depth, 1–4 phase-spread
 * voices, mix and light feedback. Distinct from the Vocal
 * doubler: the copies keep drifting instead of sitting at one
 * fixed offset. Free, in the browser, original never
 * overwritten; signed-out can render/download.
 */

export function ChorusMaker({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<ChorusSettings>(CHORUS_DEFAULTS);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const duration = source?.seconds ?? 0;
  const clean = sanitizeChorus(settings);
  const label = chorusLabel(clean);
  const activePreset = matchingChorusPreset(clean);
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderChorus(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — chorus (${chorusSummary(clean)})`,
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
        {
          title: label,
          path,
          seconds: Math.max(0.5, duration),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const sliders = [
    {
      name: "Rate",
      value: clean.rateHz,
      display: `${clean.rateHz.toFixed(2)} Hz`,
      min: 0.05,
      max: 5,
      step: 0.01,
      hint: "How fast the copies drift. Slow is size, fast is wobble.",
      set: (v: number) => setSettings((s) => ({ ...s, rateHz: v })),
    },
    {
      name: "Depth",
      value: clean.depthMs,
      display: `${clean.depthMs.toFixed(1)} ms`,
      min: 0,
      max: 15,
      step: 0.1,
      hint: "How far the delay sweeps — deeper means more detune.",
      set: (v: number) => setSettings((s) => ({ ...s, depthMs: v })),
    },
    {
      name: "Voices",
      value: clean.voices,
      display: `${clean.voices}`,
      min: 1,
      max: 4,
      step: 1,
      hint: "Phase-spread copies. Four reads as a small ensemble.",
      set: (v: number) => setSettings((s) => ({ ...s, voices: v })),
    },
    {
      name: "Mix",
      value: Math.round(clean.mix * 100),
      display: `${Math.round(clean.mix * 100)}%`,
      min: 0,
      max: 80,
      step: 1,
      hint: "How loud the shimmer sits against the dry sound.",
      set: (v: number) => setSettings((s) => ({ ...s, mix: v / 100 })),
    },
    {
      name: "Feedback",
      value: Math.round(clean.feedback * 100),
      display: `${Math.round(clean.feedback * 100)}%`,
      min: 0,
      max: 50,
      step: 1,
      hint: "A little thickens the sweep; a lot turns resonant.",
      set: (v: number) => setSettings((s) => ({ ...s, feedback: v / 100 })),
    },
  ];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Chorus maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Chorus maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Modulated-delay chorus: up to four copies of your sound drift slowly in and out
        of tune against the original, for shimmer and width. Presets from a gentle
        thickener to an 80s sweep and a four-voice ensemble; Detune widen is very slow
        and shallow for size without wobble. This is the moving cousin of the Vocal
        doubler — that one is a single fixed-offset copy (ADT), this one never sits
        still. Honest limits: classic modulated delay, not modelled hardware, and deep
        or fast settings smear speech. Free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and give it some shimmer here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Chorus preset">
              {CHORUS_PRESETS.map((p) => (
                <Button
                  key={p.id}
                  size="sm"
                  variant={activePreset?.id === p.id ? "default" : "outline"}
                  onClick={() => setSettings(p.settings)}
                >
                  {p.name}
                </Button>
              ))}
            </div>
          </div>
          {activePreset && (
            <p className="text-sm text-muted-foreground">{activePreset.blurb}</p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {sliders.map((slider) => (
              <label key={slider.name} className="block text-sm">
                <span className="flex justify-between font-medium">
                  {slider.name} <span className="tabular-nums">{slider.display}</span>
                </span>
                <input
                  type="range"
                  min={slider.min}
                  max={slider.max}
                  step={slider.step}
                  value={slider.value}
                  onChange={(e) => slider.set(Number(e.target.value))}
                  className="w-full accent-primary"
                  aria-label={slider.name}
                />
                <span className="text-muted-foreground">{slider.hint}</span>
              </label>
            ))}
          </div>

          <p className="text-sm">{chorusSummary(clean)}</p>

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
                  download(url, chorusFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Chorus {ext.toUpperCase()}
              </Button>
            ))}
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
