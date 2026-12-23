import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Save, Snowflake } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  FREEZE_DRONE_DEFAULTS,
  FREEZE_DRONE_LIMITS,
  FREEZE_DRONE_PRESETS,
  freezeDroneFileName,
  freezeDroneLabel,
  freezeDroneSummary,
  loudestFrameSec,
  matchingFreezeDronePreset,
  renderFreezeDrone,
  sanitizeFreezeDrone,
  type FreezeDroneSettings,
  type FreezeLayer,
} from "@/lib/freeze-drone";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Freeze drone panel (Studio Sound page) — spectral freeze: one
 * moment's spectrum held and resynthesised into a sustained pad
 * (src/lib/freeze-drone). Honest limits: a frozen spectrum, no
 * new notes; noisy moments make noisy drones; tonal moments
 * freeze best. Free, in the browser, original never
 * overwritten; signed-out can render and download.
 */

export function FreezeDrone({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<FreezeDroneSettings>(FREEZE_DRONE_DEFAULTS);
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
  const clean = sanitizeFreezeDrone({
    ...settings,
    freezeAtSec: Math.min(settings.freezeAtSec, Math.max(0, duration)),
  });
  const preset = matchingFreezeDronePreset(clean);
  const label = freezeDroneLabel(clean);
  const outDuration = clean.includeDry
    ? Math.max(clean.lengthSec, duration)
    : clean.lengthSec;
  const monoIn = (source?.channels.length ?? 0) < 2;
  const renderKey = source
    ? `${source.url}|${clean.freezeAtSec}|${clean.lengthSec}|${clean.fadeInSec}|${clean.fadeOutSec}|${clean.movement}|${clean.includeDry}|${clean.layer}`
    : "";
  const previewReady = rendered?.key === renderKey;

  useEffect(() => {
    setSettings((s) => ({
      ...FREEZE_DRONE_DEFAULTS,
      freezeAtSec: source ? loudestFrameSec(source.channels, source.sampleRate) : 0,
      lengthSec: s.lengthSec,
    }));
    setSavedPath(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    const channels = renderFreezeDrone(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — freeze drone (${freezeDroneSummary(clean, monoIn)}), ${formatClock(outDuration)}`,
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

  const slider = (
    name: string,
    value: string,
    min: number,
    max: number,
    step: number,
    current: number,
    onChange: (v: number) => void,
    hint: string,
  ) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {name} <span className="tabular-nums">{value}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={current}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-primary"
        aria-label={name}
      />
      <span className="text-muted-foreground">{hint}</span>
    </label>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Freeze drone maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Snowflake className="h-5 w-5 text-primary" /> Freeze drone maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Pick one moment of your recording and freeze it: its spectrum is held and stretched into
        a sustained pad or drone, seconds long, with slow drift so it breathes instead of
        buzzing. Honest limits: it is a frozen spectrum, not new notes — the drone holds whatever
        harmony and noise lived in that instant, so a noisy or consonant-heavy moment makes a
        noisy drone. A held note, a chord, a vowel: those freeze beautifully. Free, in your
        browser, original never overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and freeze a moment here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {monoIn && (
            <p className="text-sm text-muted-foreground">
              This recording is mono — the drone renders stereo, decorrelated each side so it
              spreads around you.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Freeze drone presets">
            {FREEZE_DRONE_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={preset?.id === p.id ? "default" : "outline"}
                onClick={() =>
                  setSettings((s) => ({ ...p.settings, freezeAtSec: s.freezeAtSec }))
                }
              >
                {p.name}
              </Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {preset ? preset.blurb : "Custom — your own length, fades and movement."}
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              {slider(
                "Freeze point",
                `${clean.freezeAtSec.toFixed(1)}s`,
                0,
                Math.max(0.1, Math.round(duration * 10) / 10),
                0.1,
                clean.freezeAtSec,
                (v) => setSettings((s) => ({ ...s, freezeAtSec: v })),
                "The instant that becomes the drone. Tonal moments work best.",
              )}
              <Button
                size="sm"
                variant="outline"
                className="mt-1"
                onClick={() =>
                  setSettings((s) => ({
                    ...s,
                    freezeAtSec: loudestFrameSec(source.channels, source.sampleRate),
                  }))
                }
              >
                Auto-pick loudest moment
              </Button>
            </div>
            {slider(
              "Drone length",
              `${clean.lengthSec}s`,
              FREEZE_DRONE_LIMITS.lengthSec.min,
              FREEZE_DRONE_LIMITS.lengthSec.max,
              1,
              clean.lengthSec,
              (v) => setSettings((s) => ({ ...s, lengthSec: v })),
              "How long the pad sustains, 2–30 seconds.",
            )}
            {slider(
              "Fade in",
              `${clean.fadeInSec.toFixed(1)}s`,
              0,
              FREEZE_DRONE_LIMITS.fadeSec.max,
              0.5,
              clean.fadeInSec,
              (v) => setSettings((s) => ({ ...s, fadeInSec: v })),
              "How slowly the drone arrives.",
            )}
            {slider(
              "Fade out",
              `${clean.fadeOutSec.toFixed(1)}s`,
              0,
              FREEZE_DRONE_LIMITS.fadeSec.max,
              0.5,
              clean.fadeOutSec,
              (v) => setSettings((s) => ({ ...s, fadeOutSec: v })),
              "How slowly it lets go at the end.",
            )}
            {slider(
              "Movement",
              `${clean.movement}%`,
              0,
              FREEZE_DRONE_LIMITS.movement.max,
              5,
              clean.movement,
              (v) => setSettings((s) => ({ ...s, movement: v })),
              "Phase drift: 0% is near-static and buzzy, higher breathes and choruses.",
            )}
            <div className="text-sm">
              <span className="font-medium">Octave layer</span>
              <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Octave layer">
                {(
                  [
                    ["none", "None"],
                    ["octave-down", "Octave down"],
                    ["octave-up", "Octave up"],
                  ] as [FreezeLayer, string][]
                ).map(([id, name]) => (
                  <Button
                    key={id}
                    size="sm"
                    variant={clean.layer === id ? "default" : "outline"}
                    onClick={() => setSettings((s) => ({ ...s, layer: id }))}
                  >
                    {name}
                  </Button>
                ))}
              </div>
              <span className="text-muted-foreground">
                A pitch-shifted copy of the drone underneath — formants shift, honestly synthetic.
              </span>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={clean.includeDry}
              onChange={(e) => setSettings((s) => ({ ...s, includeDry: e.target.checked }))}
              className="accent-primary"
            />
            Mix the original over the drone
            <span className="text-muted-foreground">(drone as a bed under the take)</span>
          </label>

          <p className="text-sm">{freezeDroneSummary(clean, monoIn)}</p>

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
                  download(url, freezeDroneFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Drone {ext.toUpperCase()}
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
