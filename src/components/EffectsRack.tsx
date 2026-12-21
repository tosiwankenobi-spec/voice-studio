import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioLines, Download, Layers, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  EFFECT_PRESETS,
  MAX_DELAY_MS,
  MAX_FEEDBACK,
  MAX_RADIO_WET,
  MAX_WET,
  MIN_DELAY_MS,
  effectFileName,
  effectLabel,
  effectOutputSeconds,
  effectPreset,
  effectTailSeconds,
  formatWet,
  presetEffectSettings,
  renderEffects,
  sanitizeEffectSettings,
  type EffectSettings,
} from "@/lib/effects";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Effects rack panel (Studio Sound page) — reverb, echo and old
 * radio over the shared source, free and entirely in the browser
 * (src/lib/effects). The spaces are generated, not recordings of
 * real halls; the render runs past the clip end by the effect
 * tail and is limited to a -1 dB ceiling. Nothing leaves the
 * device until Save, the original is never overwritten, signed-out
 * users can render and download.
 */

export function EffectsRack({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<EffectSettings>(() => presetEffectSettings("hall"));
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const preset = effectPreset(settings.presetId);
  const clean = sanitizeEffectSettings(settings);
  const duration = source?.seconds ?? 0;
  const tail = source ? effectTailSeconds(clean, source.sampleRate) : 0;
  const outputSeconds = source ? effectOutputSeconds(duration, clean, source.sampleRate) : 0;
  const renderKey = source
    ? `${source.url}|${clean.presetId}|${clean.wet}|${clean.decay}|${clean.delayMs}|${clean.feedback}`
    : "";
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
    const channels = renderEffects(source.channels, source.sampleRate, clean);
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
        reader.onerror = () => reject(new Error("Couldn't read the effected audio."));
        reader.readAsDataURL(out.blob);
      });
      const label = effectLabel(clean);
      const detail =
        preset.kind === "echo"
          ? `${clean.delayMs}ms delay, ${formatWet(clean.feedback)} feedback, ${formatWet(clean.wet)} mix`
          : preset.kind === "reverb"
            ? `${formatWet(clean.decay)} size, ${formatWet(clean.wet)} mix`
            : `${formatWet(clean.wet)} blend`;
      const saved = await saveClip({
        dataUrl,
        voice: label,
        text: `${source.name} — ${label.toLowerCase()} (${detail}), ${formatClock(duration)} plus ${tail.toFixed(1)}s tail`,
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
          title: effectLabel(clean),
          path,
          seconds: Math.max(0.5, outputSeconds),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const patch = (p: Partial<EffectSettings>) =>
    setSettings((prev) => sanitizeEffectSettings({ ...prev, ...p }));

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Effects rack">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Effects rack
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Put the recording above in a space — room, hall, cathedral, cave echo, slapback or old
        radio. Free, in your browser, original never overwritten. Nothing leaves this device until
        you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and pick an effect.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Effect presets">
            {EFFECT_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={clean.presetId === p.id ? "default" : "outline"}
                onClick={() => setSettings(presetEffectSettings(p.id))}
              >
                {p.name}
              </Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{preset.blurb}</p>

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {effectLabel(clean)} · runs{" "}
            <strong>{formatClock(outputSeconds)}</strong>
            {tail > 0 ? <> (includes {tail.toFixed(1)}s tail)</> : <> (no tail)</>}
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Mix <span>{formatWet(clean.wet)}</span>
              </span>
              <input
                type="range"
                min={0}
                max={preset.kind === "radio" ? MAX_RADIO_WET : MAX_WET}
                step={0.01}
                value={clean.wet}
                onChange={(e) => patch({ wet: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Effect mix"
              />
              <span className="text-muted-foreground">
                {preset.kind === "radio"
                  ? "0% is the original, 100% is full radio."
                  : "How much space sits under the dry voice. 0% is the original."}
              </span>
            </label>

            {preset.kind === "reverb" && (
              <label className="block text-sm">
                <span className="flex justify-between font-medium">
                  Size / decay <span>{formatWet(clean.decay)}</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={clean.decay}
                  onChange={(e) => patch({ decay: Number(e.target.value) })}
                  className="w-full accent-primary"
                  aria-label="Reverb size and decay"
                />
                <span className="text-muted-foreground">
                  Bigger space, longer tail — the render extends to hold it.
                </span>
              </label>
            )}

            {preset.kind === "echo" && (
              <>
                <label className="block text-sm">
                  <span className="flex justify-between font-medium">
                    Delay time <span>{clean.delayMs}ms</span>
                  </span>
                  <input
                    type="range"
                    min={MIN_DELAY_MS}
                    max={MAX_DELAY_MS}
                    step={10}
                    value={clean.delayMs}
                    onChange={(e) => patch({ delayMs: Number(e.target.value) })}
                    className="w-full accent-primary"
                    aria-label="Echo delay time in milliseconds"
                  />
                  <span className="text-muted-foreground">Gap between repeats.</span>
                </label>
                <label className="block text-sm">
                  <span className="flex justify-between font-medium">
                    Feedback <span>{formatWet(clean.feedback)}</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={MAX_FEEDBACK}
                    step={0.01}
                    value={clean.feedback}
                    onChange={(e) => patch({ feedback: Number(e.target.value) })}
                    className="w-full accent-primary"
                    aria-label="Echo feedback"
                  />
                  <span className="text-muted-foreground">
                    How many repeats before they fade out.
                  </span>
                </label>
              </>
            )}
          </div>

          <p className="text-sm text-muted-foreground">
            These spaces are generated in your browser, not recordings of real halls — judge them by
            ear. The render is limited to a -1 dB ceiling so the wet signal can&apos;t clip, and the
            tail is capped at 8 seconds.
          </p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {effectLabel(clean)} · {formatClock(outputSeconds)}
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
                if (out) download(out.url, effectFileName(source.name, clean, "wav"));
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
                download(url, effectFileName(source.name, clean, "mp3"));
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
