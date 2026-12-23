import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Music, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  HARMONY_DEFAULTS,
  HARMONY_INTERVALS,
  HARMONY_LIMITS,
  HARMONY_PRESETS,
  MAX_HARMONIES,
  harmonyFileName,
  harmonyLabel,
  harmonySummary,
  matchingHarmonyPreset,
  renderHarmony,
  sanitizeHarmony,
  type HarmonySettings,
} from "@/lib/harmony-maker";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Harmony maker panel (Studio Sound page) — pitch-shifted copies
 * of a vocal at fixed musical intervals (up to three), mixed
 * under the dry take and spread across stereo
 * (src/lib/harmony-maker, reusing the pitch shifter). Mono in
 * renders stereo out; stereo keeps its dry image. Honest limits:
 * fixed intervals follow the melody, so wrong notes appear where
 * it moves against the key — not a key-aware harmonizer, not
 * autotune — and formants shift with pitch. Free, in the
 * browser, original never overwritten; signed-out can render and
 * download.
 */

export function HarmonyMaker({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<HarmonySettings>(HARMONY_DEFAULTS);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeHarmony(settings);
  const preset = matchingHarmonyPreset(clean);
  const label = harmonyLabel(clean);
  const duration = source?.seconds ?? 0;
  const monoIn = (source?.channels.length ?? 0) < 2;
  const renderKey = source
    ? `${source.url}|${clean.intervals.join(",")}|${clean.level}|${clean.spread}`
    : "";
  const previewReady = rendered?.key === renderKey;

  useEffect(() => {
    setSettings(HARMONY_DEFAULTS);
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

  function toggleInterval(id: string) {
    setSettings((s) => {
      const current = sanitizeHarmony(s).intervals;
      if (current.includes(id)) return { ...s, intervals: current.filter((i) => i !== id) };
      if (current.length >= MAX_HARMONIES) return s;
      return { ...s, intervals: [...current, id] };
    });
  }

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderHarmony(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — harmony maker (${harmonySummary(clean, monoIn)}), ${formatClock(duration)}`,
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
    key: "level" | "spread",
    title: string,
    hint: string,
  ) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {title}{" "}
        <span className="tabular-nums">{clean[key]}%</span>
      </span>
      <input
        type="range"
        min={HARMONY_LIMITS[key].min}
        max={HARMONY_LIMITS[key].max}
        step={1}
        value={clean[key]}
        onChange={(e) => setSettings((s) => ({ ...s, [key]: Number(e.target.value) }))}
        className="w-full accent-primary"
        aria-label={`Harmony maker ${title.toLowerCase()}`}
      />
      <span className="text-muted-foreground">{hint}</span>
    </label>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Harmony maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Music className="h-5 w-5 text-primary" /> Harmony maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Add harmony voices to a vocal: pitch-shifted copies at musical intervals — a third above,
        a fifth, an octave — mixed under the dry take and spread across the stereo field. Pick up
        to three. Honest limits: the interval is fixed, so the harmony follows your melody
        note-for-note and lands on wrong notes where the melody moves against the key (a third
        here is a major third) — this is not a key-aware harmonizer and not autotune. Formants
        shift with the pitch, so octave harmonies sound smaller or bigger, not like another
        singer, and a clean single vocal works best; chords and full mixes smear. Free, in your
        browser, original never overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and build harmonies here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {monoIn && (
            <p className="text-sm text-muted-foreground">
              This recording is mono — the render comes out stereo, dry voice centre with the
              harmonies spread around it.
            </p>
          )}

          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Harmony maker presets"
          >
            {HARMONY_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={preset?.id === p.id ? "default" : "outline"}
                onClick={() => setSettings({ ...p.settings, intervals: [...p.settings.intervals] })}
              >
                {p.name}
              </Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {preset ? preset.blurb : "Custom — your own intervals, level and spread."}
          </p>

          <div>
            <p className="text-sm font-medium">
              Harmony intervals{" "}
              <span className="font-normal text-muted-foreground">
                ({clean.intervals.length} of {MAX_HARMONIES} selected)
              </span>
            </p>
            <div
              className="mt-1 flex flex-wrap items-center gap-1"
              role="group"
              aria-label="Harmony intervals"
            >
              {HARMONY_INTERVALS.map((interval) => {
                const active = clean.intervals.includes(interval.id);
                const full = !active && clean.intervals.length >= MAX_HARMONIES;
                return (
                  <Button
                    key={interval.id}
                    size="sm"
                    variant={active ? "default" : "outline"}
                    aria-pressed={active}
                    disabled={full}
                    onClick={() => toggleInterval(interval.id)}
                  >
                    {interval.name}
                  </Button>
                );
              })}
            </div>
            {clean.intervals.length >= MAX_HARMONIES && (
              <p className="mt-1 text-sm text-muted-foreground">
                Three harmonies is the cap — switch one off to pick another.
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {slider("level", "Harmony level", "Level of the harmonies under the dry voice. 0% renders dry.")}
            {slider("spread", "Stereo spread", "How far the harmonies pan apart. 0% keeps them centre.")}
          </div>

          <p className="text-sm">{harmonySummary(clean, monoIn)}</p>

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
                  download(url, harmonyFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Harmony {ext.toUpperCase()}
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
