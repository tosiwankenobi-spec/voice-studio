import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AudioWaveform, Download, Layers, Save, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import {
  findClipSync,
  formatOffset,
  renderAlignedB,
  renderSyncMix,
  syncFileName,
  syncLabel,
  syncSummary,
  type ClipSyncResult,
} from "@/lib/clip-sync";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Two-clip sync finder panel (Studio Sound page) — the shared
 * source is clip A; clip B is uploaded and decoded locally in the
 * panel. Envelope cross-correlation (src/lib/clip-sync) finds B's
 * offset on A's timeline, with a drift check between the ends of
 * the overlap. Exports aligned B (padded/trimmed) and an A+B mix
 * preview. Free, in the browser, nothing leaves the device until
 * Save; signed-out can analyse and download.
 */

type ClipB = {
  name: string;
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
};

const MAX_FILE_BYTES = 50 * 1024 * 1024;

async function decodeFile(file: File): Promise<ClipB> {
  const ctx = new AudioContext();
  try {
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    return {
      name: file.name,
      channels: Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) =>
        buffer.getChannelData(i).slice(),
      ),
      sampleRate: buffer.sampleRate,
      seconds: buffer.duration,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export function ClipSyncFinder({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [clipB, setClipB] = useState<ClipB | null>(null);
  const [result, setResult] = useState<ClipSyncResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [mixUrl, setMixUrl] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setResult(null);
    setSavedPath(null);
  }, [source?.url, clipB]);
  useEffect(
    () => () => {
      if (mixUrl) URL.revokeObjectURL(mixUrl);
    },
    [mixUrl],
  );

  async function onPickB(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      toast.error("Clip B is over 50 MB — trim it down first.");
      return;
    }
    setBusy(true);
    try {
      setClipB(await decodeFile(file));
    } catch {
      toast.error("Couldn't decode that file — try WAV, MP3 or M4A audio.");
    } finally {
      setBusy(false);
    }
  }

  function analyse() {
    if (!source || !clipB) return;
    setBusy(true);
    // Let the busy state paint before the correlation runs.
    setTimeout(() => {
      try {
        const r = findClipSync(source.channels, source.sampleRate, clipB.channels, clipB.sampleRate);
        setResult(r);
        if (r.reliable) {
          const mix = renderSyncMix(
            source.channels,
            source.sampleRate,
            clipB.channels,
            clipB.sampleRate,
            r.offsetSeconds,
          );
          setMixUrl(URL.createObjectURL(encodeWavSamples(mix, source.sampleRate)));
        } else {
          setMixUrl(null);
        }
      } finally {
        setBusy(false);
      }
    }, 30);
  }

  function alignedBlob(ext: "wav" | "mp3"): Blob | null {
    if (!clipB || !result?.reliable) return null;
    const channels = renderAlignedB(clipB.channels, clipB.sampleRate, result.offsetSeconds);
    return ext === "wav"
      ? encodeWavSamples(channels, clipB.sampleRate)
      : encodeMp3Samples(channels, clipB.sampleRate);
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!clipB || !result?.reliable) return null;
    if (savedPath) return savedPath;
    const blob = alignedBlob("wav");
    if (!blob) return null;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the aligned audio."));
        reader.readAsDataURL(blob);
      });
      const alignedSeconds =
        (renderAlignedB(clipB.channels, clipB.sampleRate, result.offsetSeconds)[0]?.length ?? 0) /
        clipB.sampleRate;
      const saved = await saveClip({
        dataUrl,
        voice: syncLabel(result.offsetSeconds),
        text: `${clipB.name} aligned to ${source?.name ?? "clip A"} (${formatOffset(result.offsetSeconds)}), ${formatClock(alignedSeconds)}`,
      });
      setSavedPath(saved.path);
      toast.success(`Saved to My Library as ${syncLabel(result.offsetSeconds)}.`);
      return saved.path;
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't save to My Library."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendToTimeline() {
    if (!user || !clipB || !result?.reliable) return;
    const path = await saveToLibrary();
    if (!path) return;
    const alignedSeconds =
      (renderAlignedB(clipB.channels, clipB.sampleRate, result.offsetSeconds)[0]?.length ?? 0) /
      clipB.sampleRate;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([
        {
          title: syncLabel(result.offsetSeconds),
          path,
          seconds: Math.max(0.5, alignedSeconds),
          text: clipB.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Two clip sync finder">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <AudioWaveform className="h-5 w-5 text-primary" /> Two-clip sync finder
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Two recorders, one conversation, files that start at different moments. The recording
        above is clip A; add clip B here and the finder cross-correlates the shared audio — a
        clap, headphone bleed, room sound — to find where B sits on A&apos;s timeline, and checks
        whether the two clocks drifted apart. Honest limits: the clips need shared audible
        content, analysis covers the first 3 minutes of each, and unrelated clips get a low
        confidence result, not a made-up offset. Free, in your browser — clip B is decoded on this
        device and nothing leaves it until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add the main recording (clip A) above, then add clip B here to find the sync offset.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,video/*"
              className="hidden"
              aria-label="Upload clip B"
              onChange={(e) => void onPickB(e.target.files?.[0])}
            />
            <Button size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>
              <Upload className="mr-1 h-4 w-4" /> {clipB ? "Replace clip B" : "Add clip B"}
            </Button>
            {clipB && (
              <span className="text-sm text-muted-foreground">
                B: {clipB.name} · {formatClock(clipB.seconds)} · A: {source.name} ·{" "}
                {formatClock(source.seconds)}
              </span>
            )}
            <Button size="sm" disabled={!clipB || busy} onClick={analyse}>
              {busy ? "Working…" : "Find sync"}
            </Button>
          </div>

          {result && (
            <div className="space-y-3">
              <p className="text-sm">{syncSummary(result)}</p>
              {result.reliable && (
                <>
                  <p className="text-sm text-muted-foreground">
                    Aligned start: clip B{" "}
                    {result.offsetSeconds >= 0
                      ? `gets ${result.offsetSeconds.toFixed(3)} s of silence padded at the front`
                      : `has its first ${Math.abs(result.offsetSeconds).toFixed(3)} s trimmed`}{" "}
                    so both files start at the same moment.
                    {result.truncated
                      ? " Analysis used the first 3 minutes of each clip."
                      : ""}
                  </p>
                  {result.driftMs !== null && (
                    <p className="text-sm text-muted-foreground">
                      Drift check: offset at the end differs by {result.driftMs.toFixed(0)} ms
                      from the start.
                      {result.driftWarning
                        ? " That's clock drift — a single pad or trim won't hold sync to the end. Stretch clip B with the Speed changer, or re-sync at each edit point."
                        : " Within tolerance for a single alignment."}
                    </p>
                  )}
                  {mixUrl && (
                    <div className="rounded-xl border p-3">
                      <p className="text-sm font-medium">Aligned mix preview (A + B)</p>
                      <audio controls src={mixUrl} preload="metadata" className="mt-1 w-full" />
                      <p className="mt-1 text-xs text-muted-foreground">
                        Listen for echo or doubling — clean single voices mean the sync is right.
                      </p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {user ? (
                      <Button size="sm" disabled={saving} onClick={() => void saveToLibrary()}>
                        <Save className="mr-1 h-4 w-4" />{" "}
                        {savedPath ? "In My Library" : "Save aligned B"}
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
                          const blob = alignedBlob(ext);
                          if (!blob || !clipB) return;
                          const url = URL.createObjectURL(blob);
                          download(url, syncFileName(clipB.name, result.offsetSeconds, ext));
                          setTimeout(() => URL.revokeObjectURL(url), 5000);
                        }}
                      >
                        <Download className="mr-1 h-4 w-4" /> Aligned B {ext.toUpperCase()}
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
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
