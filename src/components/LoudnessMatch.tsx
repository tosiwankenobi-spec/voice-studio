import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Save, Upload, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import {
  formatLufs,
  matchFileName,
  matchLabel,
  matchLoudness,
  matchSummary,
  measureClip,
  type LoudnessMatchResult,
  type MatchDirection,
} from "@/lib/loudness-match";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Loudness match panel (Studio Sound page) — the shared source is
 * reference clip A; clip B is uploaded and decoded locally. Both
 * are measured with gated BS.1770 integrated LUFS and one clip is
 * gained to the other through the -1 dB limiter, with the shortfall
 * reported honestly when peaks stop a full match. Free, in the
 * browser; signed-out can match and download.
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

export function LoudnessMatch({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [clipB, setClipB] = useState<ClipB | null>(null);
  const [direction, setDirection] = useState<MatchDirection>("adjust-b");
  const [result, setResult] = useState<LoudnessMatchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [matchedUrl, setMatchedUrl] = useState<string | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setResult(null);
    setSavedPath(null);
  }, [source?.url, clipB, direction]);
  useEffect(
    () => () => {
      if (matchedUrl) URL.revokeObjectURL(matchedUrl);
      if (originalUrl) URL.revokeObjectURL(originalUrl);
    },
    [matchedUrl, originalUrl],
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

  function match() {
    if (!source || !clipB) return;
    setBusy(true);
    setTimeout(() => {
      try {
        const r = matchLoudness(
          source.channels,
          source.sampleRate,
          clipB.channels,
          clipB.sampleRate,
          direction,
        );
        setResult(r);
        if (r.ok) {
          setMatchedUrl(URL.createObjectURL(encodeWavSamples(r.channels, r.sampleRate)));
          const original =
            direction === "adjust-b"
              ? { channels: clipB.channels, rate: clipB.sampleRate }
              : { channels: source.channels, rate: source.sampleRate };
          setOriginalUrl(
            URL.createObjectURL(encodeWavSamples(original.channels, original.rate)),
          );
        } else {
          setMatchedUrl(null);
          setOriginalUrl(null);
        }
      } finally {
        setBusy(false);
      }
    }, 30);
  }

  function matchedBlob(ext: "wav" | "mp3"): Blob | null {
    if (!result?.ok) return null;
    return ext === "wav"
      ? encodeWavSamples(result.channels, result.sampleRate)
      : encodeMp3Samples(result.channels, result.sampleRate);
  }

  const adjustedName =
    direction === "adjust-b" ? (clipB?.name ?? "clip B") : (source?.name ?? "clip A");
  const adjustedSeconds = result?.ok
    ? (result.channels[0]?.length ?? 0) / result.sampleRate
    : 0;

  async function saveToLibrary(): Promise<string | null> {
    if (!result?.ok) return null;
    if (savedPath) return savedPath;
    const blob = matchedBlob("wav");
    if (!blob) return null;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the matched audio."));
        reader.readAsDataURL(blob);
      });
      const saved = await saveClip({
        dataUrl,
        voice: matchLabel(result.after.lufs),
        text: `${adjustedName} matched to ${formatLufs(result.targetLufs)} (${result.gainDb >= 0 ? "+" : ""}${result.gainDb.toFixed(1)} dB), ${formatClock(adjustedSeconds)}`,
      });
      setSavedPath(saved.path);
      toast.success(`Saved to My Library as ${matchLabel(result.after.lufs)}.`);
      return saved.path;
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't save to My Library."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendToTimeline() {
    if (!user || !result?.ok) return;
    const path = await saveToLibrary();
    if (!path) return;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([
        {
          title: matchLabel(result.after.lufs),
          path,
          seconds: Math.max(0.5, adjustedSeconds),
          text: adjustedName,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const aLufs = useMemo(
    () => (source ? measureClip(source.channels, source.sampleRate) : null),
    [source],
  );
  const bLufs = useMemo(
    () => (clipB ? measureClip(clipB.channels, clipB.sampleRate) : null),
    [clipB],
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Loudness match">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Volume2 className="h-5 w-5 text-primary" /> Loudness match
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Two clips that should sit at the same level — a guest track against your host track, a
        new intro against last week&apos;s episode. The recording above is clip A; add clip B
        here, pick which one moves, and the other&apos;s gated BS.1770 integrated loudness (the
        LUFS measure podcast platforms use) becomes the target, applied through a -1 dB limiter.
        Honest limits: one static gain, so dynamics inside a clip don&apos;t change; a peaky
        clip may land short of the target and the panel says by how much; matching loudness
        isn&apos;t matching quality, and very short clips measure less reliably. Free, in your
        browser — clip B is decoded on this device and nothing leaves it until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add the reference recording (clip A) above, then add clip B here to match loudness.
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
            {clipB && aLufs && bLufs && (
              <span className="text-sm text-muted-foreground">
                A: {source.name} · {formatClock(source.seconds)} · {formatLufs(aLufs.lufs)} · B:{" "}
                {clipB.name} · {formatClock(clipB.seconds)} · {formatLufs(bLufs.lufs)}
              </span>
            )}
          </div>

          {clipB && (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Match direction">
              <Button
                size="sm"
                variant={direction === "adjust-b" ? "default" : "outline"}
                onClick={() => setDirection("adjust-b")}
              >
                Adjust B to match A
              </Button>
              <Button
                size="sm"
                variant={direction === "adjust-a" ? "default" : "outline"}
                onClick={() => setDirection("adjust-a")}
              >
                Adjust A to match B
              </Button>
              <Button size="sm" disabled={busy} onClick={match}>
                {busy ? "Working…" : "Match loudness"}
              </Button>
            </div>
          )}

          {result && (
            <div className="space-y-3">
              <p className="text-sm">{matchSummary(result)}</p>
              {result.ok && (
                <>
                  <div className="grid gap-2 text-sm sm:grid-cols-3">
                    <div className="rounded-xl border p-3">
                      <p className="font-medium">Reference</p>
                      <p className="text-muted-foreground">
                        {formatLufs(result.reference.lufs)} · peak{" "}
                        {result.reference.peakDb.toFixed(1)} dB
                      </p>
                    </div>
                    <div className="rounded-xl border p-3">
                      <p className="font-medium">Adjusted, before</p>
                      <p className="text-muted-foreground">
                        {formatLufs(result.before.lufs)} · peak {result.before.peakDb.toFixed(1)}{" "}
                        dB
                      </p>
                    </div>
                    <div className="rounded-xl border p-3">
                      <p className="font-medium">
                        Adjusted, after ({result.gainDb >= 0 ? "+" : ""}
                        {result.gainDb.toFixed(1)} dB)
                      </p>
                      <p className="text-muted-foreground">
                        {formatLufs(result.after.lufs)} · peak {result.after.peakDb.toFixed(1)} dB
                      </p>
                    </div>
                  </div>
                  {(source.seconds < 10 || (clipB?.seconds ?? 0) < 10) && (
                    <p className="text-xs text-muted-foreground">
                      One clip is under 10 seconds — integrated loudness over a very short clip
                      is a rough guide, so trust your ears on the A/B.
                    </p>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {originalUrl && (
                      <div className="rounded-xl border p-3">
                        <p className="text-sm font-medium">A · original adjusted clip</p>
                        <audio controls src={originalUrl} preload="metadata" className="mt-1 w-full" />
                      </div>
                    )}
                    {matchedUrl && (
                      <div className="rounded-xl border p-3">
                        <p className="text-sm font-medium">B · loudness matched</p>
                        <audio controls src={matchedUrl} preload="metadata" className="mt-1 w-full" />
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {user ? (
                      <Button size="sm" disabled={saving} onClick={() => void saveToLibrary()}>
                        <Save className="mr-1 h-4 w-4" />{" "}
                        {savedPath ? "In My Library" : "Save matched clip"}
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
                          const blob = matchedBlob(ext);
                          if (!blob) return;
                          const url = URL.createObjectURL(blob);
                          download(url, matchFileName(adjustedName, ext));
                          setTimeout(() => URL.revokeObjectURL(url), 5000);
                        }}
                      >
                        <Download className="mr-1 h-4 w-4" /> Matched {ext.toUpperCase()}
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
