import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  Combine,
  Download,
  Layers,
  Library,
  Play,
  Plus,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { encodeWavSamples } from "@/lib/audio";
import {
  DEFAULT_JOIN_SETTINGS,
  MAX_CROSSFADE_SECONDS,
  MAX_GAP_SECONDS,
  MAX_JOIN_CLIPS,
  MAX_TARGET_LUFS,
  MIN_TARGET_LUFS,
  effectiveJoins,
  joinedFileName,
  joinedLabel,
  joinedSeconds,
  joinSummary,
  moveClip,
  renderJoined,
  sanitizeJoinPoint,
  sanitizeJoinSettings,
  type JoinPoint,
  type JoinSettings,
} from "@/lib/audio-joiner";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import { integratedLoudness } from "@/lib/cleanup";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Audio joiner panel (Studio Sound page) — combine clips end to end
 * with a silence gap or equal-power crossfade at each join. Pure
 * DSP in src/lib/audio-joiner, free and entirely in the browser.
 * Clips come from the shared Studio Sound source, multi-file
 * upload, or My Library picks. Mixed sample rates/channels are
 * unified (resampled to the highest rate, mono duplicated into
 * stereo). Optional loudness match gains each clip toward a common
 * LUFS target. Nothing leaves the device until Save; originals
 * never overwritten; signed-out can join + download.
 */

type JoinerClip = {
  id: string;
  name: string;
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
  url: string;
};
type LibraryClip = { id: string; voice: string; text: string; storage_path: string };

const MAX_FILE_BYTES = 50 * 1024 * 1024;

async function decodeBlob(blob: Blob, name: string): Promise<JoinerClip> {
  const ctx = new AudioContext();
  try {
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    return {
      id: crypto.randomUUID(),
      name,
      channels: Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) =>
        buffer.getChannelData(i).slice(),
      ),
      sampleRate: buffer.sampleRate,
      seconds: buffer.duration,
      url: URL.createObjectURL(blob),
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export function AudioJoiner({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [clips, setClips] = useState<JoinerClip[]>([]);
  const [overrides, setOverrides] = useState<(JoinPoint | null)[]>([]);
  const [settings, setSettings] = useState<JoinSettings>(DEFAULT_JOIN_SETTINGS);
  const [libraryClips, setLibraryClips] = useState<LibraryClip[]>([]);
  const [showLibrary, setShowLibrary] = useState(false);
  const [loadingClip, setLoadingClip] = useState<string | null>(null);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    sampleRate: number;
    blob: Blob;
    url: string;
    gainsDb: number[];
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeJoinSettings(settings);
  const joins = effectiveJoins(clips.length, clean, overrides);
  const totalSeconds = joinedSeconds(clips, joins);
  const label = joinedLabel(clips.length);
  const renderKey = `${clips.map((c) => c.id).join(",")}|${JSON.stringify(joins)}|${JSON.stringify(clean)}`;
  const previewReady = rendered?.key === renderKey;

  const clipLufs = useMemo(
    () =>
      clips.map((c) => {
        const v = integratedLoudness(c.channels, c.sampleRate);
        return Number.isFinite(v) ? v : null;
      }),
    [clips],
  );

  useEffect(() => {
    if (!user) return;
    let live = true;
    void supabase
      .from("clips")
      .select("id, voice, text, storage_path")
      .order("created_at", { ascending: false })
      .limit(30)
      .then(({ data }) => {
        if (live && data) setLibraryClips(data);
      });
    return () => {
      live = false;
    };
  }, [user]);

  useEffect(() => setSavedPath(null), [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  function addClips(next: JoinerClip[]) {
    setClips((prev) => {
      const room = MAX_JOIN_CLIPS - prev.length;
      if (room <= 0) {
        toast.error(`The joiner holds up to ${MAX_JOIN_CLIPS} clips.`);
        next.forEach((c) => URL.revokeObjectURL(c.url));
        return prev;
      }
      if (next.length > room) {
        toast.error(`Only the first ${room} fit — the joiner holds up to ${MAX_JOIN_CLIPS} clips.`);
        next.slice(room).forEach((c) => URL.revokeObjectURL(c.url));
      }
      return [...prev, ...next.slice(0, room)];
    });
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    const decoded: JoinerClip[] = [];
    for (const file of Array.from(files)) {
      if (file.size > MAX_FILE_BYTES) {
        toast.error(`${file.name} is over 50 MB — skipped.`);
        continue;
      }
      try {
        decoded.push(await decodeBlob(file, file.name.replace(/\.[^.]+$/, "")));
      } catch {
        toast.error(`Couldn't decode ${file.name} — try MP3, WAV, M4A or WebM.`);
      }
    }
    if (decoded.length) addClips(decoded);
  }

  async function addLibraryClip(clip: LibraryClip) {
    setLoadingClip(clip.id);
    try {
      const { data, error } = await supabase.storage
        .from("clips")
        .createSignedUrl(clip.storage_path, 600);
      if (error || !data) throw new Error("Couldn't load that clip.");
      const blob = await (await fetch(data.signedUrl)).blob();
      addClips([await decodeBlob(blob, (clip.text || clip.voice || "Library clip").slice(0, 60))]);
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't load that clip."));
    } finally {
      setLoadingClip(null);
    }
  }

  function addSource() {
    if (!source) return;
    addClips([
      {
        id: crypto.randomUUID(),
        name: source.name,
        channels: source.channels.map((ch) => ch.slice()),
        sampleRate: source.sampleRate,
        seconds: source.seconds,
        url: source.url,
      },
    ]);
  }

  function removeClip(index: number) {
    setClips((prev) => {
      const gone = prev[index];
      if (gone && gone.url !== source?.url) URL.revokeObjectURL(gone.url);
      return prev.filter((_, i) => i !== index);
    });
    setOverrides((prev) => prev.filter((_, i) => i !== index && i !== index - 1));
  }

  function reorder(index: number, dir: -1 | 1) {
    setClips((prev) => moveClip(prev, index, index + dir));
  }

  function setJoin(index: number, point: JoinPoint) {
    setOverrides((prev) => {
      const next = [...prev];
      next[index] = sanitizeJoinPoint(point);
      return next;
    });
  }

  function renderNow() {
    if (!clips.length) return null;
    if (previewReady && rendered) return rendered;
    const result = renderJoined(clips, joins, clean);
    const blob = encodeWavSamples(result.channels, result.sampleRate);
    const next = {
      key: renderKey,
      channels: result.channels,
      sampleRate: result.sampleRate,
      blob,
      url: URL.createObjectURL(blob),
      gainsDb: result.gainsDb,
    };
    setRendered(next);
    return next;
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!clips.length) return null;
    if (savedPath) return savedPath;
    const out = renderNow();
    if (!out) return null;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the joined audio."));
        reader.readAsDataURL(out.blob);
      });
      const saved = await saveClip({
        dataUrl,
        voice: label,
        text: `${clips.map((c) => c.name).join(" + ")} — ${joinSummary(clips, joins, clean)} ${formatClock(totalSeconds)}`,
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
    if (!user || !clips.length) return;
    const path = await saveToLibrary();
    if (!path) return;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([{ title: label, path, seconds: Math.max(0.5, totalSeconds), text: label }]),
    );
    void navigate({ to: "/timeline" });
  }

  const joinControls = (point: JoinPoint, onChange: (p: JoinPoint) => void, ariaPrefix: string) => (
    <span className="flex flex-wrap items-center gap-2">
      <select
        aria-label={`${ariaPrefix} type`}
        className="rounded-md border bg-background px-2 py-1 text-sm"
        value={point.mode}
        onChange={(e) =>
          onChange(
            sanitizeJoinPoint({
              mode: e.target.value === "crossfade" ? "crossfade" : "gap",
              seconds: point.seconds,
            }),
          )
        }
      >
        <option value="gap">Silence gap</option>
        <option value="crossfade">Crossfade</option>
      </select>
      <input
        type="range"
        min={0}
        max={point.mode === "crossfade" ? MAX_CROSSFADE_SECONDS : MAX_GAP_SECONDS}
        step={0.1}
        value={point.seconds}
        onChange={(e) => onChange({ ...point, seconds: Number(e.target.value) })}
        className="w-32 accent-primary"
        aria-label={`${ariaPrefix} seconds`}
      />
      <span className="tabular-nums">{point.seconds.toFixed(1)}s</span>
    </span>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Audio joiner">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Combine className="h-5 w-5 text-primary" /> Audio joiner
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Combine clips end to end — chapters, takes, intro + episode + outro — with a silence gap or
        an equal-power crossfade at each join. Free, in your browser, originals never overwritten.
        Nothing leaves this device until you tap Save. Mixed sample rates are resampled to the
        highest rate present and mono clips are duplicated when any clip is stereo, so the result is
        one consistent file.
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
          <Upload className="mr-1 h-4 w-4" /> Add files
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="audio/*,video/*"
          multiple
          className="hidden"
          aria-label="Add audio files to join"
          onChange={(e) => {
            void addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {source && (
          <Button size="sm" variant="outline" onClick={addSource}>
            <Plus className="mr-1 h-4 w-4" /> Add recording above
          </Button>
        )}
        {user && (
          <Button size="sm" variant="outline" onClick={() => setShowLibrary((v) => !v)}>
            <Library className="mr-1 h-4 w-4" /> Add from My Library
          </Button>
        )}
      </div>

      {showLibrary && user && (
        <div className="mt-3 max-h-48 space-y-1 overflow-y-auto rounded-xl border p-2">
          {libraryClips.length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">No Library clips yet.</p>
          ) : (
            libraryClips.map((clip) => (
              <button
                key={clip.id}
                type="button"
                disabled={loadingClip === clip.id}
                onClick={() => void addLibraryClip(clip)}
                className="block w-full truncate rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50"
              >
                <Plus className="mr-1 inline h-3.5 w-3.5" />
                {(clip.text || clip.voice || "Library clip").slice(0, 80)}
                {loadingClip === clip.id ? " — loading…" : ""}
              </button>
            ))
          )}
        </div>
      )}

      {!clips.length ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add two or more clips and join them here. Signed out you can join and download; saving
          needs sign-in.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Default join</span>
            {joinControls(
              clean.defaultJoin,
              (p) => setSettings((prev) => ({ ...prev, defaultJoin: p })),
              "Default join",
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setOverrides([])}
              disabled={!overrides.some(Boolean)}
            >
              Apply to all joins
            </Button>
          </div>

          <ol className="space-y-2">
            {clips.map((clip, i) => (
              <li key={clip.id}>
                <div className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
                  <span className="font-medium tabular-nums">{i + 1}.</span>
                  <span className="min-w-0 flex-1 truncate text-sm" title={clip.name}>
                    {clip.name}
                  </span>
                  <span className="text-sm tabular-nums text-muted-foreground">
                    {formatClock(clip.seconds)} · {clip.channels.length === 2 ? "stereo" : "mono"} ·{" "}
                    {(clip.sampleRate / 1000).toFixed(1)} kHz
                    {clipLufs[i] != null && ` · ${clipLufs[i]!.toFixed(1)} LUFS`}
                  </span>
                  <span className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={i === 0}
                      onClick={() => reorder(i, -1)}
                      aria-label={`Move ${clip.name} up`}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={i === clips.length - 1}
                      onClick={() => reorder(i, 1)}
                      aria-label={`Move ${clip.name} down`}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => removeClip(i)}
                      aria-label={`Remove ${clip.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </span>
                  <audio controls src={clip.url} preload="metadata" className="w-full" />
                </div>
                {i < clips.length - 1 && (
                  <div className="flex flex-wrap items-center gap-2 py-1 pl-6 text-sm text-muted-foreground">
                    <span>
                      Join {i + 1}→{i + 2}
                    </span>
                    {joinControls(joins[i]!, (p) => setJoin(i, p), `Join ${i + 1}`)}
                    {overrides[i] && <span>(custom)</span>}
                  </div>
                )}
              </li>
            ))}
          </ol>

          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-2 font-medium">
              <Checkbox
                checked={clean.loudnessMatch}
                onCheckedChange={(v) =>
                  setSettings((prev) => ({ ...prev, loudnessMatch: v === true }))
                }
                aria-label="Match clip loudness"
              />
              Match clip loudness
            </label>
            {clean.loudnessMatch && (
              <span className="flex items-center gap-2">
                <input
                  type="range"
                  min={MIN_TARGET_LUFS}
                  max={MAX_TARGET_LUFS}
                  step={1}
                  value={clean.targetLufs}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, targetLufs: Number(e.target.value) }))
                  }
                  className="w-32 accent-primary"
                  aria-label="Loudness match target LUFS"
                />
                <span className="tabular-nums">{clean.targetLufs} LUFS</span>
              </span>
            )}
            <span className="text-muted-foreground">
              Each clip is measured (integrated LUFS) and gained toward the target before joining —
              gain is capped at ±24 dB and the -1 dB limiter still applies, so a very quiet clip may
              not fully reach the target.
            </span>
          </div>

          <p className="text-sm tabular-nums">
            {clips.length} clip{clips.length === 1 ? "" : "s"} · joined length{" "}
            <strong>{formatClock(totalSeconds)}</strong> exactly (clips + gaps − crossfade overlaps)
            {clips.length === 1 &&
              !clean.loudnessMatch &&
              " — a single clip renders as an exact copy"}
          </p>

          <div className="rounded-xl border p-3">
            <p className="text-sm font-medium">
              {label} · {formatClock(totalSeconds)}
            </p>
            {previewReady && rendered ? (
              <>
                <audio ref={previewRef} controls src={rendered.url} className="mt-1 w-full" />
                {clean.loudnessMatch && (
                  <p className="mt-1 text-sm tabular-nums text-muted-foreground">
                    Loudness gains applied:{" "}
                    {rendered.gainsDb
                      .map((g, i) => `clip ${i + 1} ${g >= 0 ? "+" : ""}${g.toFixed(1)} dB`)
                      .join(", ")}
                    .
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
                  if (out)
                    requestAnimationFrame(() => {
                      void previewRef.current?.play().catch(() => undefined);
                    });
                }}
              >
                <Play className="mr-1 h-4 w-4" /> Render joined and play
              </Button>
            )}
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
                if (out) download(out.url, joinedFileName(clips.length, "wav"));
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
                const blob = encodeMp3Samples(out.channels, out.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, joinedFileName(clips.length, "mp3"));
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
