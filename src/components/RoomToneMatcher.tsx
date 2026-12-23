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
  DEFAULT_ROOM_TONE,
  fillSilentGaps,
  findQuietSection,
  manualSection,
  renderRoomToneBed,
  roomToneFileName,
  roomToneLabel,
  roomToneSummary,
  sanitizeRoomTone,
  type RoomToneSettings,
} from "@/lib/room-tone";
import { errorMessage } from "@/lib/timeline";

/**
 * Room tone matcher panel (Studio Sound page) — builds a seamless
 * loopable room-tone bed from the recording's quietest section so
 * edits can be patched without dropping to dead silence, and can
 * fill near-silent gaps in the clip with that tone. Pure DSP in
 * src/lib/room-tone, free and entirely in the browser. Nothing
 * leaves the device until Save; original never overwritten;
 * signed-out can render + download.
 */
export function RoomToneMatcher({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<RoomToneSettings>(DEFAULT_ROOM_TONE);
  const [manual, setManual] = useState<{ start: number; end: number } | null>(null);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
    filledUrl: string | null;
    gapCount: number;
    filledSeconds: number;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeRoomTone(settings);
  const duration = source?.seconds ?? 0;
  const label = roomToneLabel(clean);

  const autoSection = useMemo(
    () => (source ? findQuietSection(source.channels, source.sampleRate) : null),
    [source],
  );
  const section = useMemo(() => {
    if (!source) return null;
    if (manual) return manualSection(source.channels, source.sampleRate, manual.start, manual.end);
    return autoSection;
  }, [source, manual, autoSection]);

  const renderKey = source
    ? `${source.url}|${JSON.stringify(clean)}|${manual ? `${manual.start}-${manual.end}` : "auto"}`
    : "";
  const previewReady = rendered?.key === renderKey;

  useEffect(() => {
    setSavedPath(null);
    setManual(null);
  }, [source?.url]);
  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) {
        URL.revokeObjectURL(rendered.url);
        if (rendered.filledUrl) URL.revokeObjectURL(rendered.filledUrl);
      }
    },
    [rendered],
  );

  const patch = (p: Partial<RoomToneSettings>) =>
    setSettings((prev) => sanitizeRoomTone({ ...prev, ...p }));

  function renderNow() {
    if (!source || !section) return null;
    if (previewReady && rendered) return rendered;
    const bed = renderRoomToneBed(source.channels, source.sampleRate, section, clean);
    const blob = encodeWavSamples(bed.channels, source.sampleRate);
    const filled = fillSilentGaps(source.channels, source.sampleRate, section, clean);
    const next = {
      key: renderKey,
      channels: bed.channels,
      blob,
      url: URL.createObjectURL(blob),
      filledUrl: filled.gaps.length
        ? URL.createObjectURL(encodeWavSamples(filled.channels, source.sampleRate))
        : null,
      gapCount: filled.gaps.length,
      filledSeconds: filled.filledSeconds,
    };
    setRendered(next);
    return next;
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!source || !section) return null;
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
        text: `${source.name} — ${roomToneSummary(section, clean)}`,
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
        { title: label, path, seconds: clean.lengthSeconds, text: source.name },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const slider = (name: string, valueLabel: string, input: React.ReactNode, hint?: string) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {name} <span className="tabular-nums">{valueLabel}</span>
      </span>
      {input}
      {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
  const range = (
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
    aria: string,
  ) => (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-primary"
      aria-label={aria}
    />
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Room tone matcher">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioLines className="h-5 w-5 text-primary" /> Room tone matcher
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Patch cuts with matching room tone so edits don't drop to dead silence — the ear hears a
        silent hole instantly. This panel finds the quietest clean stretch of your recording and
        tiles that actual room sound into a seamless, loopable bed at the same level; it can also
        fill near-silent gaps in the clip itself. Honest limits: generated from your recording's
        quiet section, not AI — if there's no clean quiet stretch, the bed carries whatever was in
        it, and recording 5–10 seconds of plain room tone beats any repair. Level and spectrum
        matching is approximate; judge by ear. Free, in your browser, original never overwritten.
        Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and build its matching room tone here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {section && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm tabular-nums sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">
                  {manual ? "Your section" : "Quietest section found"}
                </dt>
                <dd>
                  {formatClock(section.startSeconds)}–{formatClock(section.endSeconds)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Room tone level</dt>
                <dd>{Number.isFinite(section.rmsDb) ? `${section.rmsDb.toFixed(1)} dBFS` : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Bed</dt>
                <dd>
                  {clean.lengthSeconds}s, loopable
                  {clean.levelDb
                    ? `, ${clean.levelDb > 0 ? "+" : ""}${clean.levelDb} dB`
                    : ", matched level"}
                </dd>
              </div>
            </dl>
          )}
          {section?.warning && (
            <p className="text-sm text-muted-foreground">{section.warning}</p>
          )}

          <div className="flex flex-wrap items-end gap-2 text-sm">
            <label className="block">
              <span className="font-medium">Section start (s)</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, duration)}
                step={0.1}
                value={manual?.start ?? Number((section?.startSeconds ?? 0).toFixed(1))}
                onChange={(e) =>
                  setManual({
                    start: Number(e.target.value),
                    end: manual?.end ?? section?.endSeconds ?? 2,
                  })
                }
                className="mt-1 block w-24 rounded-md border bg-background px-2 py-1 tabular-nums"
                aria-label="Room tone section start in seconds"
              />
            </label>
            <label className="block">
              <span className="font-medium">Section end (s)</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, duration)}
                step={0.1}
                value={manual?.end ?? Number((section?.endSeconds ?? 0).toFixed(1))}
                onChange={(e) =>
                  setManual({
                    start: manual?.start ?? section?.startSeconds ?? 0,
                    end: Number(e.target.value),
                  })
                }
                className="mt-1 block w-24 rounded-md border bg-background px-2 py-1 tabular-nums"
                aria-label="Room tone section end in seconds"
              />
            </label>
            {manual && (
              <Button size="sm" variant="outline" onClick={() => setManual(null)}>
                Use auto-found section
              </Button>
            )}
            <span className="text-xs text-muted-foreground">
              Pick your own quiet stretch if the auto-found one has a cough or a chair creak in it.
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {slider(
              "Bed length",
              `${clean.lengthSeconds}s`,
              range(clean.lengthSeconds, 5, 120, 5, (v) => patch({ lengthSeconds: v }), "Bed length"),
              "Longer beds patch longer edits; the bed loops seamlessly either way.",
            )}
            {slider(
              "Level trim",
              `${clean.levelDb > 0 ? "+" : ""}${clean.levelDb} dB`,
              range(clean.levelDb, -12, 12, 1, (v) => patch({ levelDb: v }), "Level trim"),
              "0 dB matches the recording's own room tone level.",
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
              <p className="mt-1 text-sm text-muted-foreground">
                Scrub to the quiet section above — that's the sound the bed is built from.
              </p>
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label} bed · {formatClock(clean.lengthSeconds)}
              </p>
              {previewReady && rendered ? (
                <>
                  <audio ref={previewRef} controls loop src={rendered.url} className="mt-1 w-full" />
                  <p className="mt-1 text-sm text-muted-foreground">
                    Looping preview — there should be no click or pulse at the join, and it should
                    sound like the room between sentences.
                  </p>
                  {rendered.filledUrl ? (
                    <>
                      <p className="mt-2 text-sm font-medium">
                        Gaps filled in your clip ({rendered.gapCount}{" "}
                        {rendered.gapCount === 1 ? "gap" : "gaps"},{" "}
                        {rendered.filledSeconds.toFixed(1)}s)
                      </p>
                      <audio controls src={rendered.filledUrl} className="mt-1 w-full" />
                      <p className="mt-1 text-sm text-muted-foreground">
                        Near-silent gaps replaced with matched tone; everything else untouched.
                      </p>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">
                      No near-silent gaps found to fill in this clip — the bed above is for
                      patching edits in your editor or the Timeline.
                    </p>
                  )}
                </>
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
                  <Play className="mr-1 h-4 w-4" /> Render bed and play
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {user ? (
              <Button size="sm" disabled={saving} onClick={() => void saveToLibrary()}>
                <Save className="mr-1 h-4 w-4" /> {savedPath ? "In My Library" : "Save bed to Library"}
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
                if (out) download(out.url, roomToneFileName(source.name, clean, "wav"));
              }}
            >
              <Download className="mr-1 h-4 w-4" /> Bed WAV
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = renderNow();
                if (!out) return;
                const blob = encodeMp3Samples(out.channels, source.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, roomToneFileName(source.name, clean, "mp3"));
                setTimeout(() => URL.revokeObjectURL(url), 5000);
              }}
            >
              <Download className="mr-1 h-4 w-4" /> Bed MP3
            </Button>
            {previewReady && rendered?.filledUrl && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => download(rendered.filledUrl!, roomToneFileName(source.name, clean, "wav").replace("-room-tone-", "-gaps-filled-"))}
              >
                <Download className="mr-1 h-4 w-4" /> Gaps-filled WAV
              </Button>
            )}
            {user && (
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => void sendToTimeline()}
              >
                <Layers className="mr-1 h-4 w-4" /> Send bed to Timeline
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
