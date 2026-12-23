import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioLines, Download, Layers, Play, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import { formatBandFreq, formatGainDb } from "@/lib/eq";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import {
  isFlatMidSide,
  matchingMsPreset,
  midSideFileName,
  midSideLabel,
  midSideLevels,
  midSideSummary,
  MS_BANDS,
  MS_MAX_DB,
  MS_MIN_DB,
  MS_PRESETS,
  renderMidSideEq,
  sanitizeMidSide,
  type MidSideSettings,
  type MidSideSolo,
} from "@/lib/mid-side-eq";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Mid/side EQ panel (Studio Sound page) — splits stereo into mid
 * (centre: vocals, bass) and side (width: reverb, backing) and
 * EQs each with 3 bands (src/lib/mid-side-eq). Stereo only; mono
 * gets an honest not-applicable state. Mid/side solo is a
 * diagnostic preview — saving and downloading always render the
 * full mix. Free, in the browser, original never overwritten;
 * signed-out can render and download.
 */

export function MidSideEq({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<MidSideSettings>({ mid: [0, 0, 0], side: [0, 0, 0] });
  const [solo, setSolo] = useState<MidSideSolo>("none");
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeMidSide(settings);
  const preset = matchingMsPreset(clean);
  const label = midSideLabel(clean);
  const duration = source?.seconds ?? 0;
  const stereo = (source?.channels.length ?? 0) >= 2;
  const levels = useMemo(() => (source ? midSideLevels(source.channels) : null), [source]);
  const renderKey = source
    ? `${source.url}|${clean.mid.join(",")}|${clean.side.join(",")}|${solo}`
    : "";
  const previewReady = rendered?.key === renderKey;

  useEffect(() => {
    setSettings({ mid: [0, 0, 0], side: [0, 0, 0] });
    setSolo("none");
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

  function setBand(which: "mid" | "side", index: number, value: number) {
    setSettings((s) => {
      const row = [...s[which]];
      row[index] = value;
      return { ...s, [which]: row };
    });
  }

  /** Preview renders honour solo; save/download always render the full mix. */
  function renderNow(forExport = false) {
    if (!source) return null;
    if (!forExport && previewReady && rendered) return rendered;
    const channels = renderMidSideEq(
      source.channels,
      source.sampleRate,
      clean,
      forExport ? "none" : solo,
    );
    const blob = encodeWavSamples(channels, source.sampleRate);
    const next = {
      key: forExport ? `${renderKey}|export` : renderKey,
      channels,
      blob,
      url: URL.createObjectURL(blob),
    };
    if (!forExport) setRendered(next);
    return next;
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!source) return null;
    if (savedPath) return savedPath;
    const out = renderNow(true);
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
        text: `${source.name} — mid/side EQ (${midSideSummary(clean)}), ${formatClock(duration)}`,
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

  const bandRow = (which: "mid" | "side", title: string, hint: string) => (
    <div className="rounded-xl border p-3">
      <p className="text-sm font-medium">{title}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="mt-2 space-y-3">
        {MS_BANDS.map((band, i) => (
          <label key={band.id} className="block text-sm">
            <span className="flex justify-between font-medium">
              {band.label} · {formatBandFreq(band.freq)}{" "}
              <span className="tabular-nums">{formatGainDb(clean[which][i]!)}</span>
            </span>
            <input
              type="range"
              min={MS_MIN_DB}
              max={MS_MAX_DB}
              step={0.5}
              value={clean[which][i]}
              onChange={(e) => setBand(which, i, Number(e.target.value))}
              className="w-full accent-primary"
              aria-label={`${title} ${band.label} band gain in decibels`}
            />
          </label>
        ))}
      </div>
    </div>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Mid side EQ">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Mid/side EQ
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        EQ the centre and the stereo edges separately. Mid is what left and right share — usually
        the vocal and the bass. Side is what differs — width, reverb and backing parts. Lift
        centre presence without brightening the reverb, or cut wide lows so the bass survives mono
        playback. Honest limits: centre content isn&apos;t perfectly isolated (panned elements
        leak into both), so this is tone shaping, not stem separation — and check mono
        compatibility on a phone speaker after big side boosts. Free, in your browser, original
        never overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a stereo recording above and shape its centre and width here.
        </p>
      ) : !stereo ? (
        <p className="mt-4 text-sm text-muted-foreground">
          This recording is mono, so there&apos;s no side signal to shape — mid/side EQ needs a
          stereo source. For tone shaping on mono, use the 5-band EQ or Auto EQ for voice panels.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {levels && (
            <p className="text-sm text-muted-foreground">
              Centre (mid) {levels.midDb.toFixed(1)} dBFS RMS · Width (side){" "}
              {Number.isFinite(levels.sideDb) ? `${levels.sideDb.toFixed(1)} dBFS RMS` : "silent"}{" "}
              {Number.isFinite(levels.sideRelDb)
                ? `— side sits ${Math.abs(levels.sideRelDb).toFixed(1)} dB ${
                    levels.sideRelDb < 0 ? "below" : "above"
                  } the centre.`
                : "— this recording is effectively mono content in a stereo file."}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Mid side EQ presets">
            {MS_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={preset?.id === p.id ? "default" : "outline"}
                onClick={() =>
                  setSettings({ mid: [...p.settings.mid], side: [...p.settings.side] })
                }
              >
                {p.name}
              </Button>
            ))}
            <Button
              size="sm"
              variant="ghost"
              disabled={isFlatMidSide(clean)}
              onClick={() => setSettings({ mid: [0, 0, 0], side: [0, 0, 0] })}
            >
              <RotateCcw className="mr-1 h-4 w-4" /> Reset
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {preset ? preset.blurb : "Custom — your own mid and side curves."}
          </p>

          <div className="grid gap-3 lg:grid-cols-2">
            {bandRow("mid", "Mid · centre", "Vocals, bass and anything panned centre.")}
            {bandRow("side", "Side · width", "Reverb, chorus and wide backing parts.")}
          </div>

          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Solo preview"
          >
            <span className="mr-1 text-sm text-muted-foreground">Diagnostic solo preview:</span>
            {(
              [
                ["none", "Full mix"],
                ["mid", "Mid only"],
                ["side", "Side only"],
              ] as [MidSideSolo, string][]
            ).map(([value, text]) => (
              <Button
                key={value}
                size="sm"
                variant={solo === value ? "default" : "outline"}
                onClick={() => setSolo(value)}
                aria-pressed={solo === value}
              >
                {text}
              </Button>
            ))}
          </div>
          {solo !== "none" && (
            <p className="text-sm text-muted-foreground">
              Solo is a listening check only — saving and downloading always render the full mix.
              {solo === "side"
                ? " Side-only sounds hollow and phasey on its own; that's normal, it's the difference signal."
                : " Mid-only is what mono playback keeps."}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label}
                {solo !== "none" ? ` (${solo} solo)` : ""} · {formatClock(duration)}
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
                const out = renderNow(true);
                if (out) download(out.url, midSideFileName(source.name, clean, "wav"));
              }}
            >
              <Download className="mr-1 h-4 w-4" /> WAV
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = renderNow(true);
                if (!out) return;
                const blob = encodeMp3Samples(out.channels, source.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, midSideFileName(source.name, clean, "mp3"));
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
