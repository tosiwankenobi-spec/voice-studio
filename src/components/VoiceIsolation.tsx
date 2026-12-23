import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Download, Layers, Loader2, Save, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { useMonthUsage } from "@/hooks/useMonthUsage";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { isolateVoice } from "@/lib/studio.functions";
import { errorMessage } from "@/lib/timeline";
import {
  ISOLATION_CREDITS_PER_MINUTE,
  MAX_ISOLATE_SECONDS,
  isolatedFileName,
  isolatedLabel,
  isolatedText,
  isolationBlock,
  isolationCredits,
} from "@/lib/voice-isolation";

/**
 * AI voice isolation — the one PAID Studio Sound panel (20 credits/min).
 * Shares the Studio Sound source, but unlike the free tools the audio
 * leaves the device: it is sent to ElevenLabs for processing, and the
 * copy says so plainly. Exact estimate from the probed duration before
 * the approve tap; nothing spends on the estimate. Sign-in required to
 * run; trial and credit-pack credits spend on it.
 */
export function VoiceIsolation({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const usage = useMonthUsage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const runIsolate = useServerFn(isolateVoice);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{
    url: string;
    blob: Blob;
    mime: string;
    seconds: number;
    sourceUrl: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const credits = source ? isolationCredits(source.seconds) : 0;
  // The panel uploads an MP3 encode of the shared source (128 kbps), so
  // the byte cap is checked against that encode size, not the original.
  const uploadBytes = source ? Math.ceil(source.seconds * 16_000) : 0;
  const block = source
    ? isolationBlock({ seconds: source.seconds, bytes: uploadBytes, type: "audio/mpeg" })
    : null;
  const creditsLeft = user ? usage.left : null;
  const overCredits = creditsLeft !== null && credits > creditsLeft;
  const canRun = !!user && !!source && !block && !overCredits && !running;
  const ready = result && source && result.sourceUrl === source.url ? result : null;

  useEffect(() => {
    setSavedPath(null);
  }, [source?.url]);
  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  async function run() {
    if (!canRun || !source) return;
    setRunning(true);
    setResult(null);
    setSavedPath(null);
    try {
      const mp3 = encodeMp3Samples(source.channels, source.sampleRate);
      const fd = new FormData();
      fd.append("file", new File([mp3], "recording.mp3", { type: "audio/mpeg" }));
      fd.append("seconds", String(source.seconds));
      const out = await runIsolate({ data: fd });
      const blob = await (await fetch(`data:${out.mime};base64,${out.audio}`)).blob();
      let seconds = source.seconds;
      try {
        const ctx = new AudioContext();
        const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
        seconds = decoded.duration;
        await ctx.close();
      } catch {
        /* Keep the source duration for the Timeline handoff. */
      }
      setResult({
        url: URL.createObjectURL(blob),
        blob,
        mime: out.mime,
        seconds,
        sourceUrl: source.url,
      });
      void queryClient.invalidateQueries({ queryKey: ["usage", "month", user?.id] });
      toast.success(`Voice isolated — ${out.credits} credits used.`);
    } catch (e) {
      toast.error(errorMessage(e, "AI voice isolation failed. Nothing was saved."));
    } finally {
      setRunning(false);
    }
  }

  async function decodedChannels(): Promise<{ channels: Float32Array[]; sampleRate: number }> {
    const ctx = new AudioContext();
    const buffer = await ctx.decodeAudioData(await ready!.blob.arrayBuffer());
    const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) =>
      buffer.getChannelData(i).slice(),
    );
    const sampleRate = buffer.sampleRate;
    await ctx.close();
    return { channels, sampleRate };
  }

  async function downloadAs(ext: "mp3" | "wav") {
    if (!ready || !source) return;
    try {
      const isMp3 = ready.mime.includes("mpeg") || ready.mime.includes("mp3");
      const isWav = ready.mime.includes("wav");
      let blob: Blob;
      if ((ext === "mp3" && isMp3) || (ext === "wav" && isWav)) {
        blob = ready.blob; // provider bytes as-is
      } else {
        const { channels, sampleRate } = await decodedChannels();
        blob =
          ext === "wav"
            ? encodeWavSamples(channels, sampleRate)
            : encodeMp3Samples(channels, sampleRate);
      }
      const url = URL.createObjectURL(blob);
      download(url, isolatedFileName(source.name, ext));
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't prepare that download."));
    }
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!ready || !source) return null;
    if (savedPath) return savedPath;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the isolated audio."));
        reader.readAsDataURL(ready.blob);
      });
      const saved = await saveClip({
        dataUrl,
        voice: isolatedLabel(),
        text: isolatedText(source.name),
      });
      setSavedPath(saved.path);
      toast.success(`Saved to My Library as ${isolatedLabel()}.`);
      return saved.path;
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't save to My Library."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendToTimeline() {
    if (!user || !ready || !source) return;
    const path = await saveToLibrary();
    if (!path) return;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([
        {
          title: isolatedLabel(),
          path,
          seconds: Math.max(0.5, ready.seconds),
          text: isolatedText(source.name),
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5">
      <h2 className="font-display text-lg font-bold">
        AI voice isolation — {ISOLATION_CREDITS_PER_MINUTE} credits/min
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Paid AI cleanup for recordings the free tools can't save: background music, traffic, a busy
        room. The AI keeps the voice and suppresses everything else.{" "}
        <strong className="text-foreground">
          This is the one Studio Sound tool that is not free and not browser-local
        </strong>{" "}
        — {ISOLATION_CREDITS_PER_MINUTE} credits per started minute (minimum{" "}
        {ISOLATION_CREDITS_PER_MINUTE}), up to {MAX_ISOLATE_SECONDS / 60} minutes per run, and your
        audio is sent to ElevenLabs for processing when you approve. Trial credits and credit-pack
        credits spend on it too, and it doesn't count against the premium-voice cap.
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        Honest limits: AI isolation is not magic — overlapping speakers and loud music bleed can
        leave artefacts or a watery voice. For light steady hiss, the free Noise reduction panel
        above usually does the job on-device for no credits.
      </p>

      <div className="mt-4 rounded-xl bg-muted/60 p-3 text-sm" aria-live="polite">
        {source ? (
          <>
            <p>
              <strong>
                {credits} credit{credits === 1 ? "" : "s"}
              </strong>{" "}
              for {formatClock(source.seconds)} of audio ({ISOLATION_CREDITS_PER_MINUTE} credits per
              started minute, minimum {ISOLATION_CREDITS_PER_MINUTE}). The estimate itself costs
              nothing.
            </p>
            {user && creditsLeft !== null && (
              <p className="text-muted-foreground">
                You have {creditsLeft.toLocaleString()} credits left (trial, allowance and pack
                credits all spend here).
              </p>
            )}
            {overCredits && (
              <p className="text-destructive">
                Not enough credits left for this run — top up on Pricing or trim the clip.
              </p>
            )}
            {block && (
              <p className="mt-1 flex items-start gap-1 text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {block}
              </p>
            )}
          </>
        ) : (
          <p className="text-muted-foreground">
            Add a recording above to see the exact estimate — {ISOLATION_CREDITS_PER_MINUTE} credits
            per started minute, minimum {ISOLATION_CREDITS_PER_MINUTE}, shown before anything
            spends.
          </p>
        )}
      </div>

      {user ? (
        <Button className="mt-4 w-full" disabled={!canRun} onClick={() => void run()}>
          {running ? (
            <>
              <Loader2 className="mr-1 h-4 w-4 animate-spin" /> Isolating voice…
            </>
          ) : (
            <>
              <Sparkles className="mr-1 h-4 w-4" /> Approve &amp; isolate
              {source ? ` — ${credits} credits` : ""}
            </>
          )}
        </Button>
      ) : (
        <Button className="mt-4 w-full" asChild>
          <Link to="/auth">
            Sign in to run AI voice isolation
            {source ? ` — ${credits} credits` : ` (${ISOLATION_CREDITS_PER_MINUTE} credits/min)`}
          </Link>
        </Button>
      )}
      <p className="mt-2 text-center text-xs text-muted-foreground">
        If ElevenLabs fails, the credits are refunded automatically — you aren't charged for a
        failed run.
      </p>

      {ready && source && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl bg-muted/60 p-3">
            <p className="text-sm font-medium">A · Original · {source.name}</p>
            <audio controls src={source.url} className="mt-2 w-full" />
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-sm font-medium">
              B · Voice isolated <span className="text-muted-foreground">(AI)</span>
            </p>
            <audio controls src={ready.url} className="mt-2 w-full" />
          </div>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => void saveToLibrary()}
            >
              <Save className="mr-1 h-4 w-4" /> {savedPath ? "In My Library" : "Save to Library"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void downloadAs("wav")}>
              <Download className="mr-1 h-4 w-4" /> WAV
            </Button>
            <Button size="sm" variant="outline" onClick={() => void downloadAs("mp3")}>
              <Download className="mr-1 h-4 w-4" /> MP3
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => void sendToTimeline()}
            >
              <Layers className="mr-1 h-4 w-4" /> Send to Timeline
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
