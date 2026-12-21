import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioLines, Download, Layers, Play, Save } from "lucide-react";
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
  DEFAULT_STEREO,
  MAX_BALANCE,
  MAX_WIDTH_PERCENT,
  MIN_BALANCE,
  MIN_WIDTH_PERCENT,
  STEREO_MODES,
  balanceLabel,
  correlationNote,
  isStereoIdentity,
  measureStereo,
  renderStereo,
  sanitizeStereo,
  stereoFileName,
  stereoLabel,
  stereoSummary,
  type StereoSettings,
  type StereoStats,
} from "@/lib/stereo-tools";
import { errorMessage } from "@/lib/timeline";

/**
 * Stereo tools panel (Studio Sound page) — width (mid/side),
 * balance and channel modes with phase-correlation and L/R
 * meters, free and entirely in the browser
 * (src/lib/stereo-tools). Nothing leaves the device until Save,
 * the original is never overwritten, signed-out users can render
 * and download.
 */

const fmtDb = (db: number) => (Number.isFinite(db) ? `${db.toFixed(1)} dB` : "−∞ dB");

function Meters({ title, stats }: { title: string; stats: StereoStats }) {
  const corr = stats.correlation;
  return (
    <div className="rounded-xl border p-3 text-sm">
      <p className="font-medium">{title}</p>
      <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
        <dt className="text-muted-foreground">Left peak / RMS</dt>
        <dd>
          {fmtDb(stats.leftPeakDb)} / {fmtDb(stats.leftRmsDb)}
        </dd>
        <dt className="text-muted-foreground">Right peak / RMS</dt>
        <dd>
          {fmtDb(stats.rightPeakDb)} / {fmtDb(stats.rightRmsDb)}
        </dd>
        <dt className="text-muted-foreground">Phase correlation</dt>
        <dd className={corr !== null && corr < 0 ? "font-semibold text-destructive" : undefined}>
          {corr === null ? "—" : corr.toFixed(2)}
        </dd>
      </dl>
      <p className="mt-1 text-muted-foreground">{correlationNote(corr)}</p>
    </div>
  );
}

export function StereoTools({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<StereoSettings>(DEFAULT_STEREO);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeStereo(settings);
  const duration = source?.seconds ?? 0;
  const isMono = (source?.channels.length ?? 0) < 2;
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;
  const label = stereoLabel(clean);

  const before = useMemo(() => (source ? measureStereo(source.channels) : null), [source]);
  const after = useMemo(
    () => (source ? measureStereo(source.channels, clean) : null),
    // clean is a fresh object each render; key on its JSON instead.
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

  const patch = (p: Partial<StereoSettings>) =>
    setSettings((prev) => sanitizeStereo({ ...prev, ...p }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderStereo(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — ${stereoSummary(clean)} ${formatClock(duration)}`,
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
    <section className="rounded-2xl border bg-card p-5" aria-label="Stereo tools">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Stereo tools
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Widen or narrow the stereo image, rebalance left/right, or fix channel problems — with a
        phase meter so mono playback doesn't cancel your voice. Free, in your browser, original
        never overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and shape its stereo image.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Channel mode">
            {STEREO_MODES.map((m) => (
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

          <p className="text-sm tabular-nums">
            Original <strong>{formatClock(duration)}</strong> · {label} · duration stays{" "}
            <strong>{formatClock(duration)}</strong>
          </p>
          {isMono && (
            <p className="text-sm text-muted-foreground">
              This recording is mono, so it renders as dual mono: balance can position it left or
              right, but width, swap and left/right-only have no second channel to work on.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Stereo width <span className="tabular-nums">{clean.widthPercent}%</span>
              </span>
              <input
                type="range"
                min={MIN_WIDTH_PERCENT}
                max={MAX_WIDTH_PERCENT}
                step={5}
                value={clean.widthPercent}
                onChange={(e) => patch({ widthPercent: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Stereo width percent"
              />
              <span className="text-muted-foreground">
                0% is mono, 100% unchanged, 200% extra wide. Wider isn't always better — watch the
                phase meter.
              </span>
            </label>
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Balance <span className="tabular-nums">{balanceLabel(clean.balance)}</span>
              </span>
              <input
                type="range"
                min={MIN_BALANCE}
                max={MAX_BALANCE}
                step={5}
                value={clean.balance}
                onChange={(e) => patch({ balance: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Balance left to right"
              />
              <span className="flex justify-between text-muted-foreground">
                <span>Full left</span>
                <span>Centre</span>
                <span>Full right</span>
              </span>
            </label>
          </div>

          {before && after && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Meters title="Before" stats={before} />
              <Meters title="After (render capped at −1 dB)" stats={after} />
            </div>
          )}
          {(before?.sampled || after?.sampled) && (
            <p className="text-sm text-muted-foreground">
              Meters are sampled across this long clip, so a single loud transient may not show in
              the peak figures.
            </p>
          )}
          {isStereoIdentity(clean) && !isMono && (
            <p className="text-sm text-muted-foreground">
              Settings are unchanged — the render is an exact copy. Move width or balance, or pick a
              channel mode.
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
                if (out) download(out.url, stereoFileName(source.name, clean, "wav"));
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
                download(url, stereoFileName(source.name, clean, "mp3"));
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
