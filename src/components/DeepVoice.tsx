import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, AudioLines, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  DEEP_VOICE_DEFAULTS,
  DEEP_VOICE_PRESETS,
  deepVoiceFileName,
  deepVoiceLabel,
  deepVoiceSummary,
  matchingDeepVoicePreset,
  renderDeepVoice,
  sanitizeDeepVoice,
  type DeepVoiceSettings,
} from "@/lib/deep-voice";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Deep voice maker panel (Studio Sound) — pitch down + bass
 * shelf + glue + octave layer (src/lib/deep-voice). Formants
 * shift with pitch; Anonymous is a disguise, not identity
 * protection. Free, in the browser, original never
 * overwritten; signed-out can render/download.
 */

export function DeepVoice({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<DeepVoiceSettings>(DEEP_VOICE_DEFAULTS);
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
  const clean = sanitizeDeepVoice(settings);
  const label = deepVoiceLabel(clean);
  const activePreset = matchingDeepVoicePreset(clean);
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
    const channels = renderDeepVoice(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — deep voice (${deepVoiceSummary(clean)})`,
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

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Deep voice maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Deep voice maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Movie-trailer depth: pitch down up to an octave, bass weight, glue and an optional
        octave-down layer. Honest limits: formants shift with the pitch (no true formant
        preservation), extreme settings turn unintelligible, and the Anonymous preset is a
        disguise effect, not identity protection — voice recognition may still match you. Free,
        in your browser, original never overwritten. Nothing leaves this device until you tap
        Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and deepen it here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Deep voice preset">
              {DEEP_VOICE_PRESETS.map((p) => (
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

          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                ["Pitch down", "semitones", -12, 0, 0.5, `${clean.semitones} st`, "Semitones below the original. -12 is a full octave."],
                ["Bass", "bass", 0, 12, 0.5, `+${clean.bass} dB`, "Low shelf weight under the voice."],
                ["Glue", "glue", 0, 100, 1, `${clean.glue}%`, "Saturation/compression push."],
                ["Octave layer", "octave", 0, 100, 1, `${clean.octave}%`, "Subtle copy one octave down, mixed under."],
                ["Bandpass", "bandpass", 0, 100, 1, `${clean.bandpass}%`, "Anonymous narrowing — disguise, not a guarantee."],
              ] as const
            ).map(([name, key, min, max, step, shown, hint]) => (
              <label key={key} className="block text-sm">
                <span className="flex justify-between font-medium">
                  {name} <span className="tabular-nums">{shown}</span>
                </span>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={clean[key]}
                  onChange={(e) => setSettings((s) => ({ ...s, [key]: Number(e.target.value) }))}
                  className="w-full accent-primary"
                  aria-label={name}
                />
                <span className="text-muted-foreground">{hint}</span>
              </label>
            ))}
          </div>

          <p className="text-sm">
            {deepVoiceSummary(clean)}
          </p>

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
                  download(url, deepVoiceFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Deep {ext.toUpperCase()}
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
