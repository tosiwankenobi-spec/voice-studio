import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, MicOff, Play, Save } from "lucide-react";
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
import { correlationNote, measureStereo } from "@/lib/stereo-tools";
import { errorMessage } from "@/lib/timeline";
import {
  DEFAULT_VOCAL_REMOVER,
  MAX_BLEND_PERCENT,
  MIN_BLEND_PERCENT,
  VOCAL_REMOVER_MODES,
  isVocalRemoverIdentity,
  measureCentreEnergy,
  predictedCentreFraction,
  renderVocalRemover,
  sanitizeVocalRemover,
  vocalRemoverFileName,
  vocalRemoverLabel,
  vocalRemoverSummary,
  type VocalRemoverSettings,
} from "@/lib/vocal-remover";

/**
 * Vocal remover / centre extractor panel (Studio Sound page) —
 * mid/side arithmetic, free and entirely in the browser
 * (src/lib/vocal-remover). Remove centre makes a karaoke backing
 * from a stereo mix; extract centre keeps the centred vocal.
 * Honest limits up front: not AI separation, only works when the
 * vocal is centred, centred bass/kick go too, mono sources can't
 * be separated (remove mode disabled — it would render silence).
 * Nothing leaves the device until Save; original never
 * overwritten; signed-out users can render and download.
 */

const pct = (fraction: number) => `${Math.round(fraction * 100)}%`;

export function VocalRemover({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<VocalRemoverSettings>(DEFAULT_VOCAL_REMOVER);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeVocalRemover(settings);
  const duration = source?.seconds ?? 0;
  const energy = useMemo(() => (source ? measureCentreEnergy(source.channels) : null), [source]);
  const correlation = useMemo(
    () => (source ? measureStereo(source.channels).correlation : null),
    [source],
  );
  const isMono = energy?.isMono ?? false;
  const removeBlocked = isMono && clean.mode === "remove" && clean.blendPercent < 100;
  const nearMono = !!energy && !energy.isMono && !energy.isSilent && energy.centreFraction > 0.99;
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;
  const label = vocalRemoverLabel(clean);
  const modeInfo = VOCAL_REMOVER_MODES.find((m) => m.id === clean.mode)!;

  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  const patch = (p: Partial<VocalRemoverSettings>) =>
    setSettings((prev) => sanitizeVocalRemover({ ...prev, ...p }));

  function renderNow() {
    if (!source || removeBlocked) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderVocalRemover(source.channels, source.sampleRate, clean);
    if (!channels) {
      toast.error("This recording is mono — there's no stereo backing to keep.");
      return null;
    }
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
        text: `${source.name} — ${vocalRemoverSummary(clean)} ${formatClock(duration)}`,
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
    <section className="rounded-2xl border bg-card p-5" aria-label="Vocal remover">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <MicOff className="h-5 w-5 text-primary" /> Vocal remover / centre extractor
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Make a karaoke backing from a stereo song, or pull the centred vocal out on its own. This is
        mid/side arithmetic, not AI separation: it only works when the vocal sits in the centre of a
        stereo mix, centred bass and kick go with it, and stereo reverb vocals stay behind. Free, in
        your browser, original never overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a stereo recording above — a song works best — and remove or extract its centre.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Mode">
            {VOCAL_REMOVER_MODES.map((m) => (
              <Button
                key={m.id}
                size="sm"
                variant={clean.mode === m.id ? "default" : "outline"}
                onClick={() => patch({ mode: m.id })}
              >
                {m.label}
              </Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{modeInfo.blurb}</p>

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {label} · duration stays{" "}
            <strong>{formatClock(duration)}</strong>
          </p>

          {energy && !energy.isSilent && (
            <div className="rounded-xl border p-3 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                <dt className="text-muted-foreground">Centre energy (before)</dt>
                <dd>
                  {pct(energy.centreFraction)} centre · {pct(energy.sideFraction)} side
                </dd>
                <dt className="text-muted-foreground">Centre energy (after, predicted)</dt>
                <dd>{pct(predictedCentreFraction(energy, clean))} centre</dd>
                <dt className="text-muted-foreground">Phase correlation</dt>
                <dd>{correlation === null ? "—" : correlation.toFixed(2)}</dd>
              </dl>
              <p className="mt-1 text-muted-foreground">{correlationNote(correlation)}</p>
              {energy.sampled && (
                <p className="mt-1 text-muted-foreground">
                  Energy figures are sampled across this long clip.
                </p>
              )}
            </div>
          )}

          {isMono && (
            <p className="text-sm font-medium text-destructive">
              This recording is mono — both channels carry the same signal, so there's nothing to
              separate. Removing the centre would cancel it to silence, so that mode is disabled.
              Extract centre still works (it keeps the recording, optionally band-limited), but a
              stereo song is what this tool needs.
            </p>
          )}
          {nearMono && clean.mode === "remove" && (
            <p className="text-sm text-muted-foreground">
              Almost everything in this clip is centred ({pct(energy!.centreFraction)}), so the
              backing left behind will be very quiet. This works best on a real stereo mix.
            </p>
          )}
          {clean.mode === "remove" && clean.blendPercent < 100 && !isMono && (
            <p className="text-sm text-muted-foreground">
              Heads-up: a centre-removed backing is out of phase between left and right, so it
              largely cancels on a mono phone speaker. Headphones or stereo speakers keep it.
              Leaving some centre in the blend softens that.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                {clean.mode === "remove" ? "Centre remaining" : "Side mixed back in"}{" "}
                <span className="tabular-nums">{clean.blendPercent}%</span>
              </span>
              <input
                type="range"
                min={MIN_BLEND_PERCENT}
                max={MAX_BLEND_PERCENT}
                step={5}
                value={clean.blendPercent}
                onChange={(e) => patch({ blendPercent: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label={
                  clean.mode === "remove" ? "Centre remaining percent" : "Side mixed back percent"
                }
              />
              <span className="text-muted-foreground">
                {clean.mode === "remove"
                  ? "0% removes the centre fully; a little centre back can restore bass weight and mono playback."
                  : "0% is pure centre; mixing side back in restores some stereo feel (and backing)."}
              </span>
            </label>
            {clean.mode === "extract" && (
              <label className="flex items-start gap-2 text-sm">
                <Checkbox
                  checked={clean.bandLimit}
                  onCheckedChange={(v) => patch({ bandLimit: v === true })}
                  aria-label="Band-limit centre to 200 hertz to 8 kilohertz"
                />
                <span>
                  <span className="font-medium">Band-limit 200 Hz–8 kHz</span>
                  <span className="block text-muted-foreground">
                    Drops centred bass/kick below the voice and cymbals above it. Turn off for the
                    full-range centre.
                  </span>
                </span>
              </label>
            )}
          </div>

          {isVocalRemoverIdentity(clean) && (
            <p className="text-sm text-muted-foreground">
              Centre remaining is 100% — the render is an exact copy. Lower it to remove the vocal.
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
                  disabled={removeBlocked}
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
              <Button
                size="sm"
                disabled={saving || removeBlocked}
                onClick={() => void saveToLibrary()}
              >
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
              disabled={removeBlocked}
              onClick={() => {
                const out = renderNow();
                if (out) download(out.url, vocalRemoverFileName(source.name, clean, "wav"));
              }}
            >
              <Download className="mr-1 h-4 w-4" /> WAV
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={removeBlocked}
              onClick={() => {
                const out = renderNow();
                if (!out) return;
                const blob = encodeMp3Samples(out.channels, source.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, vocalRemoverFileName(source.name, clean, "mp3"));
                setTimeout(() => URL.revokeObjectURL(url), 5000);
              }}
            >
              <Download className="mr-1 h-4 w-4" /> MP3
            </Button>
            {user && (
              <Button
                size="sm"
                variant="outline"
                disabled={saving || removeBlocked}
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
