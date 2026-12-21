import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioWaveform, Download, Layers, Play, Save } from "lucide-react";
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
  MAX_SEMITONES,
  MIN_SEMITONES,
  SEMITONE_PRESETS,
  clampSemitones,
  formatPitchFactor,
  formatSemitones,
  pitchFileName,
  pitchLabel,
  renderPitchShift,
} from "@/lib/pitch-shift";
import { errorMessage } from "@/lib/timeline";

/**
 * Pitch shifter panel (Studio Sound page) — raise or lower a
 * recording's pitch by semitones while the duration stays exactly
 * the same, free and entirely in the browser. Resample + overlap-add
 * stretch back (src/lib/pitch-shift reusing speed-change DSP).
 * Honest limits: formants shift too, so voice character changes,
 * and artefacts grow at the extremes. It is not a voice changer —
 * identity changes live in /voice-changer. Nothing leaves the
 * device until Save, the original is never overwritten, signed-out
 * users can render and download.
 */

export function PitchShift({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [semitones, setSemitones] = useState(3);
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
  const clamped = clampSemitones(semitones);
  const renderKey = source ? `${source.url}|${clamped}` : "";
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
    const channels = renderPitchShift(source.channels, clamped);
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
        reader.onerror = () => reject(new Error("Couldn't read the pitch-shifted audio."));
        reader.readAsDataURL(out.blob);
      });
      const label = pitchLabel(clamped);
      const saved = await saveClip({
        dataUrl,
        voice: label,
        text: `${source.name} — pitch ${formatSemitones(clamped)} (${formatPitchFactor(
          clamped,
        )} frequency), duration unchanged at ${formatClock(duration)}`,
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
          title: pitchLabel(clamped),
          path,
          seconds: Math.max(0.5, duration),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Pitch shifter">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioWaveform className="h-5 w-5 text-primary" /> Pitch shifter
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Raise or lower the pitch of the recording above by semitones — the duration stays exactly
        the same. Free, in your browser, original never overwritten. Nothing leaves this device
        until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and pick a pitch shift.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · pitch{" "}
            <strong>{formatSemitones(clamped)}</strong> ({formatPitchFactor(clamped)} frequency) ·
            duration stays <strong>{formatClock(duration)}</strong>
          </p>

          <div>
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Semitones <span>{formatSemitones(clamped)}</span>
              </span>
              <input
                type="range"
                min={MIN_SEMITONES}
                max={MAX_SEMITONES}
                step={0.5}
                value={clamped}
                onChange={(e) => setSemitones(Number(e.target.value))}
                className="w-full accent-primary"
                aria-label="Pitch shift in semitones"
              />
            </label>
            <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Semitone presets">
              {SEMITONE_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  size="sm"
                  variant={clamped === preset ? "default" : "outline"}
                  onClick={() => setSemitones(preset)}
                >
                  {formatSemitones(preset)}
                </Button>
              ))}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSemitones(clampSemitones(clamped - 0.5))}
                aria-label="Fine adjust down half a semitone"
              >
                −0.5
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSemitones(clampSemitones(clamped + 0.5))}
                aria-label="Fine adjust up half a semitone"
              >
                +0.5
              </Button>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              12 semitones is a full octave. Formants shift with the pitch, so the voice character
              changes too — deeper sounds bigger, higher sounds smaller — and artefacts grow at the
              extremes. This isn&apos;t a voice changer; to re-voice a performance as someone else,
              use the{" "}
              <Link to="/voice-changer" className="font-medium text-primary underline">
                Voice changer
              </Link>
              .
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {pitchLabel(clamped)} · {formatClock(duration)}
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
                if (out) download(out.url, pitchFileName(source.name, clamped, "wav"));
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
                download(url, pitchFileName(source.name, clamped, "mp3"));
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
