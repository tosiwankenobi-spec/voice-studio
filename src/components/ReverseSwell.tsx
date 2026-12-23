import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Save, Waves } from "lucide-react";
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
import {
  REVERSE_SWELL_DEFAULTS,
  REVERSE_SWELL_LIMITS,
  REVERSE_SWELL_PRESETS,
  matchingReverseSwellPreset,
  renderReverseSwell,
  reverseSwellFileName,
  reverseSwellLabel,
  reverseSwellSummary,
  sanitizeReverseSwell,
  type ReverseSwellSettings,
} from "@/lib/reverse-swell";
import { errorMessage } from "@/lib/timeline";

/**
 * Reverse swell panel (Studio Sound page) — classic reverse
 * reverb: reverse, convolve with a generated impulse, reverse
 * back, so the tail swells into each sound (src/lib/reverse-swell).
 * Output runs longer than the input by the swell length. Honest
 * limits: generated impulse, not a real room; sparse phrases
 * swell, dense audio washes. Free, in the browser, original
 * never overwritten; signed-out can render and download.
 */

export function ReverseSwell({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<ReverseSwellSettings>(REVERSE_SWELL_DEFAULTS);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeReverseSwell(settings);
  const preset = matchingReverseSwellPreset(clean);
  const label = reverseSwellLabel(clean);
  const duration = source?.seconds ?? 0;
  const outDuration = clean.mix === 0 ? duration : duration + clean.lengthSec;
  const monoIn = (source?.channels.length ?? 0) < 2;
  const renderKey = source
    ? `${source.url}|${clean.lengthSec}|${clean.mix}|${clean.trimLead}`
    : "";
  const previewReady = rendered?.key === renderKey;

  useEffect(() => {
    setSettings(REVERSE_SWELL_DEFAULTS);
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

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderReverseSwell(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — reverse swell (${reverseSwellSummary(clean, duration, monoIn)}), ${formatClock(outDuration)}`,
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
        { title: label, path, seconds: Math.max(0.5, outDuration), text: source.name },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Reverse swell maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Waves className="h-5 w-5 text-primary" /> Reverse swell maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        The classic reverse-reverb swell: your recording is reversed, soaked in reverb, then
        reversed back — so instead of trailing each sound, the tail rises up into it, a ghost of
        the line arriving before the line itself. The output runs longer than the input by the
        swell length, because the swell needs its seconds first. Honest limits: the reverb is a
        generated impulse, not a recording of a real room, so the swell is a smooth wash rather
        than a recognisable space — and it works best on sparse phrases with gaps to swell into;
        dense, continuous audio turns to wash. Free, in your browser, original never overwritten.
        Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and build the swell here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {monoIn && (
            <p className="text-sm text-muted-foreground">
              This recording is mono — the render comes out stereo, dry voice centre with the swell
              spread around it.
            </p>
          )}

          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Reverse swell presets"
          >
            {REVERSE_SWELL_PRESETS.map((p) => (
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
            {preset ? preset.blurb : "Custom — your own swell length and mix."}
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Swell length <span className="tabular-nums">{clean.lengthSec.toFixed(1)}s</span>
              </span>
              <input
                type="range"
                min={REVERSE_SWELL_LIMITS.lengthSec.min}
                max={REVERSE_SWELL_LIMITS.lengthSec.max}
                step={0.1}
                value={clean.lengthSec}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, lengthSec: Number(e.target.value) }))
                }
                className="w-full accent-primary"
                aria-label="Reverse swell length"
              />
              <span className="text-muted-foreground">
                How long the ghost rises before each sound. Output grows by this much.
              </span>
            </label>
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Swell mix <span className="tabular-nums">{clean.mix}%</span>
              </span>
              <input
                type="range"
                min={REVERSE_SWELL_LIMITS.mix.min}
                max={REVERSE_SWELL_LIMITS.mix.max}
                step={1}
                value={clean.mix}
                onChange={(e) => setSettings((s) => ({ ...s, mix: Number(e.target.value) }))}
                className="w-full accent-primary"
                aria-label="Reverse swell mix"
              />
              <span className="text-muted-foreground">
                Level of the swell under the dry take. 0% renders dry.
              </span>
            </label>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={clean.trimLead}
              onChange={(e) => setSettings((s) => ({ ...s, trimLead: e.target.checked }))}
              className="accent-primary"
            />
            Trim silence before the swell starts
            <span className="text-muted-foreground">
              (for clips whose first phrase starts late)
            </span>
          </label>

          <p className="text-sm">{reverseSwellSummary(clean, duration, monoIn)}</p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label} · {formatClock(outDuration)}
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
                  download(url, reverseSwellFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Swell {ext.toUpperCase()}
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
