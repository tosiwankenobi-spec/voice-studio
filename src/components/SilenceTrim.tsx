import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Download, Layers, Save, Scissors } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { waveformPeaks } from "@/lib/enhance";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import {
  SILENCE_PRESETS,
  formatTrimSeconds,
  planSilenceTrim,
  renderSilenceTrim,
  silencePresetSettings,
  silenceTrimmedFileName,
  silenceTrimmedLabel,
  type SilenceGap,
  type SilencePresetId,
  type SilenceSettings,
} from "@/lib/silence-trim";
import { errorMessage } from "@/lib/timeline";

/**
 * Silence trimmer panel (Studio Sound page) — shorten long pauses free,
 * entirely in the browser. Detection/rendering are pure DSP in
 * src/lib/silence-trim; nothing leaves the device until Save, the
 * original is never overwritten, and signed-out users can trim and
 * download (saving prompts sign-in, same as Studio Sound).
 */

export type SilenceTrimSource = {
  name: string;
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
  url: string;
};

function GapWaveform({
  channels,
  gaps,
  seconds,
}: {
  channels: Float32Array[];
  gaps: SilenceGap[];
  seconds: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const peaks = waveformPeaks(channels, 160);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    // Shade the ranges that will be removed first, waveform on top.
    ctx.fillStyle = "rgba(239, 68, 68, 0.28)";
    for (const gap of gaps) {
      const x = seconds ? (gap.removeStart / seconds) * width : 0;
      const w = seconds ? ((gap.removeEnd - gap.removeStart) / seconds) * width : 0;
      ctx.fillRect(x, 0, Math.max(1, w), height);
    }
    ctx.fillStyle = getComputedStyle(canvas).color;
    const barW = width / peaks.length;
    peaks.forEach((peak, i) => {
      const h = Math.max(2, peak * height);
      ctx.fillRect(i * barW, (height - h) / 2, Math.max(1, barW - 1), h);
    });
  }, [channels, gaps, seconds]);
  return (
    <canvas
      ref={ref}
      width={640}
      height={72}
      role="img"
      aria-label="Waveform with silence to be removed shaded red"
      className="h-[72px] w-full text-primary"
    />
  );
}

const clock = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}.${Math.floor((s % 1) * 10)}`;

export function SilenceTrim({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<SilenceSettings>(() =>
    silencePresetSettings("standard"),
  );
  const [ab, setAb] = useState<"original" | "trimmed">("trimmed");
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const originalRef = useRef<HTMLAudioElement>(null);
  const trimmedRef = useRef<HTMLAudioElement>(null);

  const presetLabel =
    settings.preset === "custom" ? "Custom" : SILENCE_PRESETS[settings.preset].label;

  const plan = useMemo(
    () => (source ? planSilenceTrim(source.channels, source.sampleRate, settings) : null),
    [source, settings],
  );
  const trimmed = useMemo(() => {
    if (!source || !plan || plan.allSilent || !plan.gaps.length) return null;
    const channels = renderSilenceTrim(source.channels, source.sampleRate, plan);
    const blob = encodeWavSamples(channels, source.sampleRate);
    return { channels, blob, url: URL.createObjectURL(blob) };
  }, [source, plan]);
  useEffect(() => {
    setSavedPath(null);
    return () => {
      if (trimmed) URL.revokeObjectURL(trimmed.url);
    };
  }, [trimmed]);

  const tweak = (patch: Partial<SilenceSettings>) =>
    setSettings((s) => ({ ...s, ...patch, preset: "custom" }));

  function switchAb(next: "original" | "trimmed") {
    const from = ab === "original" ? originalRef.current : trimmedRef.current;
    const to = next === "original" ? originalRef.current : trimmedRef.current;
    if (from && to && from !== to && from.duration > 0 && to.duration > 0) {
      // Durations differ after trimming — keep the same fraction through.
      to.currentTime = (from.currentTime / from.duration) * to.duration;
      if (!from.paused) void to.play().catch(() => undefined);
      from.pause();
    }
    setAb(next);
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!trimmed || !source || !plan) return null;
    if (savedPath) return savedPath;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the trimmed audio."));
        reader.readAsDataURL(trimmed.blob);
      });
      const saved = await saveClip({
        dataUrl,
        voice: silenceTrimmedLabel(presetLabel),
        text: `${source.name} — silence-trimmed (${presetLabel}), ${plan.gaps.length} pauses shortened, ${formatTrimSeconds(plan.totalSaved)} saved, ${formatTrimSeconds(plan.originalSeconds)} → ${formatTrimSeconds(plan.trimmedSeconds)}`,
      });
      setSavedPath(saved.path);
      toast.success(`Saved to My Library as ${silenceTrimmedLabel(presetLabel)}.`);
      return saved.path;
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't save to My Library."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendToTimeline() {
    if (!user || !source || !plan) return;
    const path = await saveToLibrary();
    if (!path) return;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([
        {
          title: silenceTrimmedLabel(presetLabel),
          path,
          seconds: Math.max(0.5, plan.trimmedSeconds),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Silence trimmer">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Scissors className="h-5 w-5 text-primary" /> Silence trimmer
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Shorten long pauses in the recording above — free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {(Object.keys(SILENCE_PRESETS) as SilencePresetId[]).map((id) => (
          <button
            key={id}
            onClick={() => setSettings(silencePresetSettings(id))}
            aria-pressed={settings.preset === id}
            className={`rounded-xl border p-3 text-left ${
              settings.preset === id ? "border-primary bg-primary/10" : "hover:bg-muted"
            }`}
          >
            <span className="text-sm font-semibold">{SILENCE_PRESETS[id].label}</span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {SILENCE_PRESETS[id].blurb}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <label className="block text-sm">
          <span className="flex justify-between font-medium">
            Silence threshold <span>{settings.thresholdDb} dB</span>
          </span>
          <input
            type="range"
            min={-60}
            max={-25}
            step={1}
            value={settings.thresholdDb}
            onChange={(e) => tweak({ thresholdDb: Number(e.target.value) })}
            className="w-full accent-primary"
            aria-label="Silence threshold in decibels"
          />
          <span className="text-xs text-muted-foreground">
            Quieter than this counts as silence.
          </span>
        </label>
        <label className="block text-sm">
          <span className="flex justify-between font-medium">
            Minimum pause <span>{settings.minSilence.toFixed(1)}s</span>
          </span>
          <input
            type="range"
            min={0.2}
            max={2}
            step={0.1}
            value={settings.minSilence}
            onChange={(e) => tweak({ minSilence: Number(e.target.value) })}
            className="w-full accent-primary"
            aria-label="Minimum pause length in seconds"
          />
          <span className="text-xs text-muted-foreground">Shorter pauses are left alone.</span>
        </label>
        <label className="block text-sm">
          <span className="flex justify-between font-medium">
            Keep gap <span>{settings.keepGap.toFixed(2)}s</span>
          </span>
          <input
            type="range"
            min={0.05}
            max={0.6}
            step={0.01}
            value={settings.keepGap}
            onChange={(e) => tweak({ keepGap: Number(e.target.value) })}
            className="w-full accent-primary"
            aria-label="Kept gap length in seconds"
          />
          <span className="text-xs text-muted-foreground">
            Half stays as padding on each side of the speech.
          </span>
        </label>
      </div>

      {!source || !plan ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and detected pauses appear here with the time you'd save — before
          anything is applied.
        </p>
      ) : plan.allSilent ? (
        <p className="mt-4 flex gap-2 rounded-xl bg-muted/60 p-3 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0 text-primary" />
          The whole clip sits below the {settings.thresholdDb} dB threshold, so there's nothing to
          trim safely. Lower the threshold (more negative) or check the recording level.
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          <GapWaveform channels={source.channels} gaps={plan.gaps} seconds={source.seconds} />
          {plan.gaps.length ? (
            <>
              <p className="text-sm">
                <strong>{plan.gaps.length}</strong> {plan.gaps.length === 1 ? "pause" : "pauses"} to
                shorten · saves <strong>{formatTrimSeconds(plan.totalSaved)}</strong> ·{" "}
                {formatTrimSeconds(plan.originalSeconds)} → {formatTrimSeconds(plan.trimmedSeconds)}{" "}
                (red shading is what comes out)
              </p>
              <ul className="max-h-32 space-y-0.5 overflow-auto text-xs text-muted-foreground">
                {plan.gaps.slice(0, 12).map((gap, i) => (
                  <li key={i} className="tabular-nums">
                    {clock(gap.start)}–{clock(gap.end)} · {gap.seconds.toFixed(1)}s pause
                    {gap.edge !== "interior" ? ` (${gap.edge})` : ""} · saves {gap.saved.toFixed(1)}
                    s
                  </li>
                ))}
                {plan.gaps.length > 12 && <li>…and {plan.gaps.length - 12} more</li>}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              No pauses over {settings.minSilence.toFixed(1)}s below {settings.thresholdDb} dB in
              this recording — nothing to trim at these settings.
            </p>
          )}
          <p className="flex gap-2 text-xs text-muted-foreground">
            <AlertTriangle className="h-4 w-4 shrink-0 text-primary" />
            Threshold-based, not speech-aware: quiet speech, breaths and soft word endings can be
            cut, and music beds aren't a good fit. Preview A/B before saving.
          </p>

          {trimmed && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl bg-muted/60 p-3">
                  <p className="text-sm font-medium">
                    A · Original · {formatTrimSeconds(plan.originalSeconds)}
                  </p>
                  <audio
                    ref={originalRef}
                    controls
                    src={source.url}
                    className="mt-1 w-full"
                    onPlay={() => setAb("original")}
                  />
                </div>
                <div className="rounded-xl border p-3">
                  <p className="text-sm font-medium">
                    B · Trimmed · {presetLabel} · {formatTrimSeconds(plan.trimmedSeconds)}
                  </p>
                  <audio
                    ref={trimmedRef}
                    controls
                    src={trimmed.url}
                    className="mt-1 w-full"
                    onPlay={() => setAb("trimmed")}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex gap-2" role="group" aria-label="A/B compare trimmed">
                  <Button
                    size="sm"
                    variant={ab === "original" ? "default" : "outline"}
                    onClick={() => switchAb("original")}
                  >
                    A · Original
                  </Button>
                  <Button
                    size="sm"
                    variant={ab === "trimmed" ? "default" : "outline"}
                    onClick={() => switchAb("trimmed")}
                  >
                    B · Trimmed
                  </Button>
                </div>
                <span className="text-xs text-muted-foreground">
                  Switching keeps the same fraction through the clip.
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {user ? (
                  <Button size="sm" disabled={saving} onClick={() => void saveToLibrary()}>
                    <Save className="mr-1 h-4 w-4" />{" "}
                    {savedPath ? "In My Library" : "Save to Library"}
                  </Button>
                ) : (
                  <Button size="sm" asChild>
                    <Link to="/auth">Sign in to save</Link>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    download(trimmed.url, silenceTrimmedFileName(source.name, presetLabel, "wav"))
                  }
                >
                  <Download className="mr-1 h-4 w-4" /> WAV
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const blob = encodeMp3Samples(trimmed.channels, source.sampleRate);
                    const url = URL.createObjectURL(blob);
                    download(url, silenceTrimmedFileName(source.name, presetLabel, "mp3"));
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
            </>
          )}
        </div>
      )}
    </section>
  );
}
