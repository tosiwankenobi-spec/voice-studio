import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Disc3, Download, Layers, Play, Save } from "lucide-react";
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
  VINYL_DEFAULTS,
  VINYL_PRESETS,
  matchingVinylPreset,
  renderVinyl,
  sanitizeVinyl,
  vinylFileName,
  vinylLabel,
  vinylSummary,
  type VinylSettings,
} from "@/lib/vinyl-lofi";
import { errorMessage } from "@/lib/timeline";

/**
 * Vinyl & lo-fi maker panel (Studio Sound) — seeded crackle,
 * wow/flutter, warmth, saturation and mono-ize
 * (src/lib/vinyl-lofi). Honest limits: synthesized crackle,
 * not a real pressing; pitch wobbles with the wow. Free, in
 * the browser, original never overwritten; signed-out can
 * render/download.
 */

export function VinylLofi({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<VinylSettings>(VINYL_DEFAULTS);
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
  const clean = sanitizeVinyl(settings);
  const label = vinylLabel(clean);
  const activePreset = matchingVinylPreset(clean);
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
    const channels = renderVinyl(source.channels, source.sampleRate, clean);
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
        text: `${source.name} — vinyl & lo-fi (${vinylSummary(clean)})`,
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
    key: "crackle" | "wow" | "warmth" | "saturation" | "mono" | "mix",
    hint: string,
  ) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {name} <span className="tabular-nums">{clean[key]}%</span>
      </span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={clean[key]}
        onChange={(e) => setSettings((s) => ({ ...s, [key]: Number(e.target.value) }))}
        className="w-full accent-primary"
        aria-label={name}
      />
      <span className="text-muted-foreground">{hint}</span>
    </label>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Vinyl & lo-fi maker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Disc3 className="h-5 w-5 text-primary" /> Vinyl &amp; lo-fi maker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Age a clip like a dusty record, a worn cassette or an old radio: surface crackle,
        wow/flutter pitch wobble, warmth, saturation glue and mono blend. Honest limits: the
        crackle is synthesized (seeded — same seed, same pops), not a real pressing, and pitch
        wobbles with the wow. Free, in your browser, original never overwritten. Nothing leaves
        this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and age it here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Preset</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Vinyl preset">
              {VINYL_PRESETS.map((p) => (
                <Button
                  key={p.id}
                  size="sm"
                  variant={activePreset?.id === p.id ? "default" : "outline"}
                  onClick={() => setSettings((s) => ({ ...p.settings, seed: s.seed }))}
                >
                  {p.name}
                </Button>
              ))}
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setSettings((s) => ({ ...s, seed: Math.floor(Math.random() * 100000) }))
              }
            >
              Reroll crackle (seed {clean.seed})
            </Button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {slider("Crackle & pops", "crackle", "Surface noise and random pops, seeded.")}
            {slider("Wow & flutter", "wow", "Slow pitch wobble, like a warped record or tired tape.")}
            {slider("Warmth", "warmth", "Low-pass dulling plus rumble cut. Detail goes first.")}
            {slider("Saturation", "saturation", "Soft glue that rounds peaks and adds harmonics.")}
            {slider("Mono-ize", "mono", "Blend toward mono — old radios and single speakers.")}
            {slider("Mix", "mix", "Wet/dry blend. 0% is the original, untouched.")}
          </div>

          <p className="text-sm">{vinylSummary(clean)}</p>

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
                  download(url, vinylFileName(source.name, ext));
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Vinyl {ext.toUpperCase()}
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
