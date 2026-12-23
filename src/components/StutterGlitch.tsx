import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Repeat, Save, Shuffle } from "lucide-react";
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
  STUTTER_DEFAULTS,
  STUTTER_LIMITS,
  STUTTER_PRESETS,
  matchingStutterPreset,
  renderStutterGlitch,
  sanitizeStutter,
  stutterFileName,
  stutterLabel,
  stutterSliceSeconds,
  stutterSummary,
  type StutterDivision,
  type StutterSettings,
} from "@/lib/stutter-glitch";
import { errorMessage } from "@/lib/timeline";

/**
 * Stutter & glitch panel (Studio Sound page) — seeded rhythmic
 * slice repeats (src/lib/stutter-glitch). Honest limits: the
 * pattern does not listen to the music; reroll the seed if
 * repeats land on ugly transients. Free, in the browser,
 * original never overwritten; signed-out can render/download.
 */

export function StutterGlitch({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<StutterSettings>(STUTTER_DEFAULTS);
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
  const clean = sanitizeStutter(settings);
  const preset = matchingStutterPreset(clean);
  const label = stutterLabel(clean);
  const monoIn = (source?.channels.length ?? 0) < 2;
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
    const channels = renderStutterGlitch(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — stutter & glitch (${stutterSummary(clean, monoIn)}), ${formatClock(duration)}`,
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

  const toggle = (
    name: string,
    checked: boolean,
    onChange: (v: boolean) => void,
    hint: string,
  ) => (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-primary"
      />
      {name}
      <span className="text-muted-foreground">({hint})</span>
    </label>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Stutter & glitch maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Repeat className="h-5 w-5 text-primary" /> Stutter &amp; glitch maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Cut the recording into rhythmic slices and repeat some of them — vocal chops, trance
        gates, glitch-hop stutters. The pattern is seeded, so the same seed always renders the
        same glitches; reroll until it grooves. Honest limits: the pattern does not listen to
        the music, so repeats can land on ugly transients — check, reroll, or lower the density.
        Free, in your browser, original never overwritten. Nothing leaves this device until you
        tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and stutter it here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {monoIn && (
            <p className="text-sm text-muted-foreground">
              This recording is mono — the stutter renders stereo, especially with ping-pong on.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Stutter presets">
            {STUTTER_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={preset?.id === p.id ? "default" : "outline"}
                onClick={() => setSettings((s) => ({ ...p.settings, seed: s.seed }))}
              >
                {p.name}
              </Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {preset ? preset.blurb : "Custom — your own slices, density and seed."}
          </p>

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Slice timing</span>
            <div className="flex gap-1" role="group" aria-label="Slice timing mode">
              {(
                [
                  ["bpm", "BPM"],
                  ["ms", "Milliseconds"],
                ] as const
              ).map(([id, name]) => (
                <Button
                  key={id}
                  size="sm"
                  variant={clean.mode === id ? "default" : "outline"}
                  onClick={() => setSettings((s) => ({ ...s, mode: id }))}
                >
                  {name}
                </Button>
              ))}
            </div>
            {clean.mode === "bpm" && (
              <div className="flex gap-1" role="group" aria-label="Slice division">
                {([4, 8, 16, 32] as StutterDivision[]).map((d) => (
                  <Button
                    key={d}
                    size="sm"
                    variant={clean.division === d ? "default" : "outline"}
                    onClick={() => setSettings((s) => ({ ...s, division: d }))}
                  >
                    1/{d}
                  </Button>
                ))}
              </div>
            )}
            <span className="text-muted-foreground">
              slice = {Math.round(stutterSliceSeconds(clean) * 1000)} ms
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {clean.mode === "bpm"
              ? slider(
                  "Tempo",
                  `${clean.bpm} BPM`,
                  STUTTER_LIMITS.bpm.min,
                  STUTTER_LIMITS.bpm.max,
                  1,
                  clean.bpm,
                  (v) => setSettings((s) => ({ ...s, bpm: v })),
                  "Match your track's tempo so slices land on the grid.",
                )
              : slider(
                  "Slice length",
                  `${clean.sliceMs} ms`,
                  STUTTER_LIMITS.sliceMs.min,
                  STUTTER_LIMITS.sliceMs.max,
                  5,
                  clean.sliceMs,
                  (v) => setSettings((s) => ({ ...s, sliceMs: v })),
                  "Fixed slice length, no tempo grid.",
                )}
            {slider(
              "Density",
              `${clean.density}%`,
              0,
              STUTTER_LIMITS.density.max,
              5,
              clean.density,
              (v) => setSettings((s) => ({ ...s, density: v })),
              "Chance a slice is captured and repeated 1–3 times. 0% = untouched.",
            )}
            {slider(
              "Gate",
              `${clean.gate}%`,
              STUTTER_LIMITS.gate.min,
              STUTTER_LIMITS.gate.max,
              5,
              clean.gate,
              (v) => setSettings((s) => ({ ...s, gate: v })),
              "How much of each slice sounds before it cuts to silence.",
            )}
            {slider(
              "Pitch drop",
              `${clean.pitchDrop} st`,
              0,
              STUTTER_LIMITS.pitchDrop.max,
              1,
              clean.pitchDrop,
              (v) => setSettings((s) => ({ ...s, pitchDrop: v })),
              "Semitones each repeat drops — tape-stop stutters.",
            )}
            {slider(
              "Wet mix",
              `${clean.wet}%`,
              0,
              STUTTER_LIMITS.wet.max,
              5,
              clean.wet,
              (v) => setSettings((s) => ({ ...s, wet: v })),
              "Blend the stutter under the dry original. 0% = untouched.",
            )}
            <div className="space-y-2">
              {toggle("Reverse repeats", clean.reverseRepeats, (v) =>
                setSettings((s) => ({ ...s, reverseRepeats: v })),
              "repeats play backwards")}
              {toggle("Ping-pong repeats", clean.pingPong, (v) =>
                setSettings((s) => ({ ...s, pingPong: v })),
              "repeats bounce left-right")}
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">
                  Seed <span className="tabular-nums">{clean.seed}</span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setSettings((s) => ({ ...s, seed: Math.floor(Math.random() * 999999) + 1 }))
                  }
                >
                  <Shuffle className="mr-1 h-4 w-4" /> Reroll pattern
                </Button>
                <span className="text-muted-foreground">same seed, same glitches</span>
              </div>
            </div>
          </div>

          <p className="text-sm">{stutterSummary(clean, monoIn)}</p>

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
                  download(url, stutterFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Stutter {ext.toUpperCase()}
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
