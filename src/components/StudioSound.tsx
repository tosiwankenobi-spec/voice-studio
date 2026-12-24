import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Download,
  Languages,
  Layers,
  Library,
  Loader2,
  Mic,
  Repeat2,
  Save,
  Sparkles,
  Upload,
  Wand2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import { takeHomeUpload } from "@/lib/home-vera";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RecordStudio } from "@/components/RecordStudio";
import { ChapterSplitter } from "@/components/ChapterSplitter";
import { ClipTrim } from "@/components/ClipTrim";
import { SilenceTrim } from "@/components/SilenceTrim";
import { EffectsRack } from "@/components/EffectsRack";
import { Equalizer } from "@/components/Equalizer";
import { PitchShift } from "@/components/PitchShift";
import { ReverseLoop } from "@/components/ReverseLoop";
import { SpeedChange } from "@/components/SpeedChange";
import { StereoTools } from "@/components/StereoTools";
import { VocalRemover } from "@/components/VocalRemover";
import { Compressor } from "@/components/Compressor";
import { Deesser } from "@/components/Deesser";
import { NoiseReduction } from "@/components/NoiseReduction";
import { VoiceIsolation } from "@/components/VoiceIsolation";
import { AudioJoiner } from "@/components/AudioJoiner";
import { HumRemover } from "@/components/HumRemover";
import { Spectrogram } from "@/components/Spectrogram";
import { RingtoneMaker } from "@/components/RingtoneMaker";
import { BpmKey } from "@/components/BpmKey";
import { AudioConverter } from "@/components/AudioConverter";
import { LrcMaker } from "@/components/LrcMaker";
import { TagEditor } from "@/components/TagEditor";
import { LoudnessTimeline } from "@/components/LoudnessTimeline";
import { Declipper } from "@/components/Declipper";
import { Declicker } from "@/components/Declicker";
import { RepairChain } from "@/components/RepairChain";
import { AcxCheck } from "@/components/AcxCheck";
import { BatchNormalize } from "@/components/BatchNormalize";
import { Saturation } from "@/components/Saturation";
import { Multiband } from "@/components/Multiband";
import { VoiceLeveller } from "@/components/VoiceLeveller";
import { Mp3Chapters } from "@/components/Mp3Chapters";
import { DynamicEq } from "@/components/DynamicEq";
import { NoiseGate } from "@/components/NoiseGate";
import { StereoImager } from "@/components/StereoImager";
import { TransientShaper } from "@/components/TransientShaper";
import { Dereverb } from "@/components/Dereverb";
import { SpectralRepair } from "@/components/SpectralRepair";
import { PlosiveRemover } from "@/components/PlosiveRemover";
import { AutoEqVoice } from "@/components/AutoEqVoice";
import { RoomToneMatcher } from "@/components/RoomToneMatcher";
import { DcOffsetFixer } from "@/components/DcOffsetFixer";
import { VocalPitchTracker } from "@/components/VocalPitchTracker";
import { ClipSyncFinder } from "@/components/ClipSyncFinder";
import { LoudnessMatch } from "@/components/LoudnessMatch";
import { EqMatch } from "@/components/EqMatch";
import { VocalDoubler } from "@/components/VocalDoubler";
import { HarmonyMaker } from "@/components/HarmonyMaker";
import { ReverseSwell } from "@/components/ReverseSwell";
import { FreezeDrone } from "@/components/FreezeDrone";
import { StutterGlitch } from "@/components/StutterGlitch";
import { TapeStop } from "@/components/TapeStop";
import { VinylLofi } from "@/components/VinylLofi";
import { EightDAudio } from "@/components/EightDAudio";
import { SlowedReverb } from "@/components/SlowedReverb";
import { RobotVoice } from "@/components/RobotVoice";
import { DeepVoice } from "@/components/DeepVoice";
import { ChipmunkVoice } from "@/components/ChipmunkVoice";
import { EchoDelay } from "@/components/EchoDelay";
import { ReverbMaker } from "@/components/ReverbMaker";
import { ChorusMaker } from "@/components/ChorusMaker";
import { PhaserFlanger } from "@/components/PhaserFlanger";
import { TremoloAutopan } from "@/components/TremoloAutopan";
import { DistortionMaker } from "@/components/DistortionMaker";
import { WahMaker } from "@/components/WahMaker";
import { RingModulator } from "@/components/RingModulator";
import { FrequencyShifter } from "@/components/FrequencyShifter";
import { VibratoMaker } from "@/components/VibratoMaker";
import { SlapbackDelay } from "@/components/SlapbackDelay";
import { SpringReverb } from "@/components/SpringReverb";
import { PlateReverb } from "@/components/PlateReverb";
import { GatedReverb } from "@/components/GatedReverb";
import { MidSideEq } from "@/components/MidSideEq";
import { WindRemover } from "@/components/WindRemover";
import { ToolFinder } from "@/components/ToolFinder";
import { STUDIO_TOOLS, toolById } from "@/lib/tool-finder";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { encodeWav } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import {
  ENHANCE_PRESETS,
  enhanceBlock,
  enhanceChannels,
  enhancedFileName,
  enhancedLabel,
  formatDb,
  presetSettings,
  waveformPeaks,
  type AudioStats,
  type EnhancePresetId,
  type EnhanceResult,
  type EnhanceSettings,
} from "@/lib/enhance";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Studio Sound — browser-local audio enhance. The whole chain (noise
 * gate, rumble cut, presence EQ, de-ess, compression, loudness
 * normalize, limiter) runs on this device in pure DSP (src/lib/enhance):
 * free, no credits, and nothing leaves the device until Save. The one
 * exception is the paid AI voice isolation panel (20 credits/min),
 * which sends audio to ElevenLabs and is labelled as such.
 */

type Source = {
  name: string;
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
  url: string;
};
type LibraryClip = { id: string; voice: string; text: string; storage_path: string };

function channelsToWavBlob(channels: Float32Array[], sampleRate: number): Blob {
  const ctx = new OfflineAudioContext(channels.length, channels[0]?.length ?? 1, sampleRate);
  const buffer = ctx.createBuffer(channels.length, channels[0]?.length ?? 1, sampleRate);
  channels.forEach((ch, i) => buffer.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
  return encodeWav(buffer);
}

function Waveform({ channels, label }: { channels: Float32Array[]; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const peaks = waveformPeaks(channels, 140);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = getComputedStyle(canvas).color;
    const barW = width / peaks.length;
    peaks.forEach((peak, i) => {
      const h = Math.max(2, peak * height);
      ctx.fillRect(i * barW, (height - h) / 2, Math.max(1, barW - 1), h);
    });
  }, [channels]);
  return (
    <canvas
      ref={ref}
      width={560}
      height={72}
      role="img"
      aria-label={label}
      className="h-[72px] w-full text-primary"
    />
  );
}

function StatsRow({ label, before, after }: { label: string; before: string; after: string }) {
  return (
    <tr className="border-t">
      <td className="py-1.5 pr-3 text-muted-foreground">{label}</td>
      <td className="py-1.5 pr-3 tabular-nums">{before}</td>
      <td className="py-1.5 font-medium tabular-nums">{after}</td>
    </tr>
  );
}

const statsCells = (s: AudioStats) => ({
  loudness: Number.isFinite(s.loudnessLufs) ? `${s.loudnessLufs.toFixed(1)} LUFS` : "—",
  peak: formatDb(s.peakDb),
  noise: formatDb(s.noiseFloorDb),
});

/**
 * Collapsible wrapper for one Studio Sound panel. Collapsed panels stay
 * MOUNTED (CSS-hidden), so settings, renders and players keep their
 * state — expanding restores exactly what was there.
 */
function ToolPanel({
  id,
  name,
  slug,
  collapsed,
  highlighted,
  onToggle,
  children,
}: {
  id: string;
  name: string;
  /** Landing-page slug; omitted on the standalone tool page itself. */
  slug?: string | undefined;
  collapsed: boolean;
  highlighted: boolean;
  onToggle: (id: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div
      id={`tool-${id}`}
      className={`relative scroll-mt-56 rounded-2xl transition-shadow lg:scroll-mt-40 ${
        highlighted ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""
      }`}
    >
      {collapsed ? (
        <section className="flex items-center justify-between rounded-2xl border bg-card px-5 py-3">
          <h2 className="font-display text-base font-bold">{name}</h2>
          {slug && (
            <Link
              to="/tools/$slug"
              params={{ slug }}
              className="ml-auto mr-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Open tool page <ExternalLink className="h-3 w-3" />
            </Link>
          )}
          <Button size="sm" variant="ghost" onClick={() => onToggle(id)} aria-expanded={false}>
            <ChevronDown className="mr-1 h-4 w-4" /> Expand
          </Button>
        </section>
      ) : (
        <>
          {slug && (
            <Link
              to="/tools/$slug"
              params={{ slug }}
              className="absolute right-12 top-3 z-10 inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-1.5 text-xs font-medium text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground"
            >
              Open tool page <ExternalLink className="h-3 w-3" />
            </Link>
          )}
          <button
            type="button"
            aria-label={`Collapse ${name}`}
            aria-expanded={true}
            title={`Collapse ${name}`}
            onClick={() => onToggle(id)}
            className="absolute right-3 top-3 z-10 rounded-full border bg-card p-1.5 text-muted-foreground shadow-sm hover:bg-muted"
          >
            <ChevronUp className="h-4 w-4" />
          </button>
        </>
      )}
      <div className={collapsed ? "hidden" : undefined}>{children}</div>
    </div>
  );
}

/**
 * Full Studio Sound page (all panels), or a single panel standalone for
 * its /tools/<slug> landing page via `onlyTool` (tool id). Standalone
 * mode provides the same source picker and hides the finder/other panels.
 */
export function StudioSound({ onlyTool }: { onlyTool?: string } = {}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState<"record" | "upload" | "library">("upload");
  const [source, setSource] = useState<Source | null>(null);
  const [settings, setSettings] = useState<EnhanceSettings>(() => presetSettings("podcast"));
  const [result, setResult] = useState<(EnhanceResult & { url: string; blob: Blob }) | null>(null);
  const [processing, setProcessing] = useState(false);
  const [ab, setAb] = useState<"original" | "enhanced">("enhanced");
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [libraryClips, setLibraryClips] = useState<LibraryClip[]>([]);
  const [loadingClip, setLoadingClip] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [collapsedTools, setCollapsedTools] = useState<ReadonlySet<string>>(new Set());
  const [highlightedTool, setHighlightedTool] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const toggleTool = (id: string) =>
    setCollapsedTools((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const jumpToTool = (id: string) => {
    setCollapsedTools((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    // Wait a frame so an un-collapsed panel has its real height.
    requestAnimationFrame(() => {
      document.getElementById(`tool-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    setHighlightedTool(id);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightedTool(null), 2400);
  };
  const originalRef = useRef<HTMLAudioElement>(null);
  const enhancedRef = useRef<HTMLAudioElement>(null);

  const presetLabel =
    settings.preset === "custom" ? "Custom" : ENHANCE_PRESETS[settings.preset].label;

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

  // Re-render the enhancement whenever source or settings change.
  useEffect(() => {
    if (!source) {
      setResult(null);
      return;
    }
    setProcessing(true);
    const timer = setTimeout(() => {
      try {
        const enhanced = enhanceChannels(source.channels, source.sampleRate, settings);
        const blob = channelsToWavBlob(enhanced.channels, source.sampleRate);
        setResult((prev) => {
          if (prev) URL.revokeObjectURL(prev.url);
          return { ...enhanced, blob, url: URL.createObjectURL(blob) };
        });
        setSavedPath(null);
      } catch (e) {
        toast.error(errorMessage(e, "Enhancement failed on this device."));
      } finally {
        setProcessing(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [source, settings]);

  async function acceptBlob(blob: Blob, name: string) {
    const problem = enhanceBlock({ seconds: 1, bytes: blob.size, type: blob.type });
    if (problem && !/length/.test(problem)) {
      toast.error(problem);
      return;
    }
    try {
      const ctx = new AudioContext();
      const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
      await ctx.close();
      const seconds = buffer.duration;
      const block = enhanceBlock({ seconds, bytes: blob.size, type: blob.type });
      if (block) {
        toast.error(block);
        return;
      }
      const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) =>
        buffer.getChannelData(i).slice(),
      );
      setSource((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return {
          name,
          channels,
          sampleRate: buffer.sampleRate,
          seconds,
          url: URL.createObjectURL(blob),
        };
      });
      setAb("enhanced");
    } catch {
      toast.error("Couldn't decode that file's audio — try MP3, WAV, M4A or WebM.");
    }
  }

  // Home hero upload handoff: the recording chosen on the homepage loads
  // here once, in-memory only — it never left the device.
  const homeUploadTaken = useRef(false);
  useEffect(() => {
    if (homeUploadTaken.current) return;
    homeUploadTaken.current = true;
    const file = takeHomeUpload();
    if (file) void acceptBlob(file, file.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function pickLibraryClip(clip: LibraryClip) {
    setLoadingClip(clip.id);
    try {
      const { data, error } = await supabase.storage
        .from("clips")
        .createSignedUrl(clip.storage_path, 600);
      if (error || !data) throw new Error("Couldn't load that clip.");
      const blob = await (await fetch(data.signedUrl)).blob();
      await acceptBlob(blob, (clip.text || clip.voice || "Library clip").slice(0, 60));
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't load that clip."));
    } finally {
      setLoadingClip(null);
    }
  }

  function switchAb(next: "original" | "enhanced") {
    const from = ab === "original" ? originalRef.current : enhancedRef.current;
    const to = next === "original" ? originalRef.current : enhancedRef.current;
    if (from && to && from !== to) {
      to.currentTime = from.currentTime;
      if (!from.paused) void to.play().catch(() => undefined);
      from.pause();
    }
    setAb(next);
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!result || !source) return null;
    if (savedPath) return savedPath;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the enhanced audio."));
        reader.readAsDataURL(result.blob);
      });
      const saved = await saveClip({
        dataUrl,
        voice: enhancedLabel(presetLabel),
        text: `${source.name} — Studio Sound ${presetLabel}, loudness ${result.before.loudnessLufs.toFixed(1)} → ${result.after.loudnessLufs.toFixed(1)} LUFS, peak ${formatDb(result.after.peakDb)}`,
      });
      setSavedPath(saved.path);
      toast.success(`Saved to My Library as ${enhancedLabel(presetLabel)}.`);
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
        {
          title: enhancedLabel(presetLabel),
          path,
          seconds: Math.max(0.5, source.seconds),
          text: source.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  async function sendOnward(to: "/dubbing" | "/voice-changer", label: string) {
    const path = await saveToLibrary();
    if (!path) return;
    toast.success(`Saved — pick it from My Library in ${label}.`);
    void navigate({ to });
  }

  const tweak = (patch: Partial<EnhanceSettings>) =>
    setSettings((s) => ({ ...s, ...patch, preset: "custom" }));

  const panel = (id: string, name: string, node: React.ReactNode) =>
    onlyTool && onlyTool !== id ? null : (
      <ToolPanel
        id={id}
        name={name}
        slug={onlyTool ? undefined : toolById(id)?.slug}
        collapsed={collapsedTools.has(id)}
        highlighted={highlightedTool === id}
        onToggle={toggleTool}
      >
        {node}
      </ToolPanel>
    );

  const sourcePicker = (
    <>
      <div className="mt-4 flex gap-2" role="tablist" aria-label="Source">
        {(
          [
            ["upload", Upload, "Upload"],
            ["record", Mic, "Record"],
            ["library", Library, "My Library"],
          ] as const
        ).map(([id, Icon, label]) => (
          <Button
            key={id}
            variant={tab === id ? "default" : "outline"}
            size="sm"
            onClick={() => setTab(id)}
            role="tab"
            aria-selected={tab === id}
          >
            <Icon className="mr-1 h-4 w-4" /> {label}
          </Button>
        ))}
      </div>

      <div className="mt-4">
        {tab === "upload" && (
          <div>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void acceptBlob(f, f.name);
                e.target.value = "";
              }}
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <Upload className="mr-1 h-4 w-4" /> Choose audio or video
            </Button>
            <p className="mt-2 text-xs text-muted-foreground">
              Up to 15 minutes and 50 MB. Free tools process entirely in your browser; the paid AI
              voice isolation panel sends audio to ElevenLabs when you approve.
            </p>
          </div>
        )}
        {tab === "record" && (
          <RecordStudio
            signedIn={!!user}
            useLabel="Use this recording"
            onUse={(file) => void acceptBlob(file, "My recording")}
          />
        )}
        {tab === "library" &&
          (user ? (
            <ul className="max-h-64 space-y-1 overflow-auto">
              {libraryClips.map((clip) => (
                <li key={clip.id}>
                  <button
                    className="w-full rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted"
                    disabled={loadingClip === clip.id}
                    onClick={() => void pickLibraryClip(clip)}
                  >
                    <span className="font-medium">{clip.voice}</span>{" "}
                    <span className="text-muted-foreground">{(clip.text || "").slice(0, 70)}</span>
                    {loadingClip === clip.id && (
                      <Loader2 className="ml-2 inline h-4 w-4 animate-spin" />
                    )}
                  </button>
                </li>
              ))}
              {!libraryClips.length && (
                <li className="text-sm text-muted-foreground">No clips yet.</li>
              )}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              Sign in to pick from My Library — upload and record work signed out.
            </p>
          ))}
      </div>
    </>
  );

  return (
    <div className="grid gap-5">
      {!onlyTool && (
        <ToolFinder
          onJump={jumpToTool}
          onExpandAll={() => setCollapsedTools(new Set())}
          onCollapseAll={() => setCollapsedTools(new Set(STUDIO_TOOLS.map((t) => t.id)))}
        />
      )}
      {onlyTool && onlyTool !== "enhance" && onlyTool !== "tag-editor" && (
        <section className="rounded-2xl border bg-card p-5">
          <h2 className="font-display text-lg font-bold">Your recording</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload audio or video (its sound is extracted), record, or pick a Library clip.{" "}
            {onlyTool === "voice-isolation" ? (
              <>
                <strong className="text-foreground">
                  This paid AI tool sends your audio to ElevenLabs
                </strong>{" "}
                when you approve a run — 20 credits per started minute, exact cost shown first.
              </>
            ) : (
              <>
                <strong className="text-foreground">
                  Nothing leaves this device until you tap Save
                </strong>{" "}
                — this tool is free and costs no credits.
              </>
            )}
          </p>
          {sourcePicker}
          {source && (
            <div className="mt-4 rounded-xl bg-muted/60 p-3">
              <p className="text-sm font-medium">
                {source.name} · {source.seconds.toFixed(1)}s
              </p>
              <audio controls src={source.url} className="mt-1 w-full" aria-label={`Original recording ${source.name}`} />
            </div>
          )}
        </section>
      )}
      {panel(
        "enhance",
        "Studio Sound enhance",
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="rounded-2xl border bg-card p-5">
            <h2 className="font-display text-lg font-bold">1 · Your recording</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Upload audio or video (its sound is extracted), record, or pick a Library clip.{" "}
              <strong className="text-foreground">
                Nothing leaves this device until you tap Save
              </strong>{" "}
              — enhancement is free and costs no credits.
            </p>
            {sourcePicker}

            {source && result && (
              <div className="mt-4 space-y-3">
                <div className="rounded-xl bg-muted/60 p-3">
                  <p className="text-sm font-medium">
                    Original · {source.name} · {source.seconds.toFixed(1)}s
                  </p>
                  <Waveform channels={source.channels} label="Original waveform" />
                  <audio
                    ref={originalRef}
                    controls
                    src={source.url}
                    className="mt-1 w-full"
                    aria-label="Original recording"
                    onPlay={() => setAb("original")}
                  />
                </div>
                <div className="rounded-xl border p-3">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <Sparkles className="h-4 w-4 text-primary" /> Enhanced · {presetLabel}
                    {processing && <Loader2 className="h-4 w-4 animate-spin" />}
                  </p>
                  <Waveform channels={result.channels} label="Enhanced waveform" />
                  <audio
                    ref={enhancedRef}
                    controls
                    src={result.url}
                    className="mt-1 w-full"
                    aria-label="Enhanced recording"
                    onPlay={() => setAb("enhanced")}
                  />
                  <div className="mt-2 flex gap-2" role="group" aria-label="A/B compare">
                    <Button
                      size="sm"
                      variant={ab === "original" ? "default" : "outline"}
                      onClick={() => switchAb("original")}
                    >
                      A · Original
                    </Button>
                    <Button
                      size="sm"
                      variant={ab === "enhanced" ? "default" : "outline"}
                      onClick={() => switchAb("enhanced")}
                    >
                      B · Enhanced
                    </Button>
                    <span className="self-center text-xs text-muted-foreground">
                      Switching keeps your place.
                    </span>
                  </div>
                </div>
                <table className="w-full text-sm" aria-label="Before and after measurements">
                  <thead>
                    <tr className="text-left text-muted-foreground">
                      <th className="py-1 pr-3 font-medium">Measured</th>
                      <th className="py-1 pr-3 font-medium">Before</th>
                      <th className="py-1 font-medium">After</th>
                    </tr>
                  </thead>
                  <tbody>
                    <StatsRow
                      label="Loudness (integrated)"
                      before={statsCells(result.before).loudness}
                      after={statsCells(result.after).loudness}
                    />
                    <StatsRow
                      label="Peak"
                      before={statsCells(result.before).peak}
                      after={statsCells(result.after).peak}
                    />
                    <StatsRow
                      label="Noise floor (est.)"
                      before={statsCells(result.before).noise}
                      after={statsCells(result.after).noise}
                    />
                  </tbody>
                </table>
                <p className="text-xs text-muted-foreground">
                  Loudness is integrated LUFS (ITU-R BS.1770), the measure Apple Podcasts and
                  Spotify use, measured on this device. Podcast target -16, streaming -14. Peak
                  ceiling -1 dB (sample peak), guaranteed by the limiter.
                </p>
              </div>
            )}
          </section>

          <section className="rounded-2xl border bg-card p-5">
            <h2 className="font-display text-lg font-bold">2 · Studio Sound</h2>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {(Object.keys(ENHANCE_PRESETS) as EnhancePresetId[]).map((id) => (
                <button
                  key={id}
                  onClick={() => setSettings(presetSettings(id))}
                  aria-pressed={settings.preset === id}
                  className={`rounded-xl border p-3 text-left ${
                    settings.preset === id ? "border-primary bg-primary/10" : "hover:bg-muted"
                  }`}
                >
                  <span className="flex items-center gap-1 text-sm font-semibold">
                    <Wand2 className="h-4 w-4" /> {ENHANCE_PRESETS[id].label}
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {ENHANCE_PRESETS[id].blurb}
                  </span>
                </button>
              ))}
            </div>

            <div className="mt-5 space-y-4">
              <label className="block text-sm">
                <span className="flex justify-between font-medium">
                  Noise reduction <span>{Math.round(settings.noiseReduction * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(settings.noiseReduction * 100)}
                  onChange={(e) => tweak({ noiseReduction: Number(e.target.value) / 100 })}
                  className="w-full accent-primary"
                  aria-label="Noise reduction strength"
                />
                <span className="text-xs text-muted-foreground">
                  Downward-expander gate set from your measured noise floor — quiets gaps, leaves
                  speech alone. It can't remove noise underneath speech.
                </span>
              </label>
              <label className="block text-sm">
                <span className="flex justify-between font-medium">
                  Clarity <span>{Math.round(settings.clarity * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(settings.clarity * 100)}
                  onChange={(e) => tweak({ clarity: Number(e.target.value) / 100 })}
                  className="w-full accent-primary"
                  aria-label="Clarity (presence EQ)"
                />
                <span className="text-xs text-muted-foreground">
                  Presence EQ around 4–8 kHz, with de-ess lite taming harsh sibilance.
                </span>
              </label>
              <label className="block text-sm">
                <span className="flex justify-between font-medium">
                  Loudness target <span>{settings.loudnessTarget} LUFS</span>
                </span>
                <input
                  type="range"
                  min={-20}
                  max={-12}
                  step={1}
                  value={settings.loudnessTarget}
                  onChange={(e) => tweak({ loudnessTarget: Number(e.target.value) })}
                  className="w-full accent-primary"
                  aria-label="Loudness target in LUFS"
                />
                <span className="text-xs text-muted-foreground">
                  -16 podcast · -14 streaming. Compression {settings.compression}:1 evens levels
                  first; the -1 dB limiter ceiling always applies.
                </span>
              </label>
            </div>

            <fieldset className="mt-5">
              <legend className="text-sm font-medium">Stages</legend>
              <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                {(
                  [
                    ["highPass", "Rumble cut (80 Hz)"],
                    ["gate", "Noise gate"],
                    ["eq", "Presence EQ"],
                    ["deEss", "De-ess lite"],
                    ["compressor", "Compressor"],
                    ["normalize", "Loudness normalize"],
                    ["limiter", "Limiter (-1 dB)"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2">
                    <Checkbox
                      aria-label={label}
                      checked={!settings.bypass[key]}
                      onCheckedChange={(v) =>
                        setSettings((s) => ({
                          ...s,
                          preset: "custom",
                          bypass: { ...s.bypass, [key]: v !== true },
                        }))
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>

            {result && source ? (
              <div className="mt-5 flex flex-wrap gap-2">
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
                    download(result.url, enhancedFileName(source.name, presetLabel, "wav"))
                  }
                >
                  <Download className="mr-1 h-4 w-4" /> WAV
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const blob = encodeMp3Samples(result.channels, source.sampleRate);
                    const url = URL.createObjectURL(blob);
                    download(url, enhancedFileName(source.name, presetLabel, "mp3"));
                    setTimeout(() => URL.revokeObjectURL(url), 5000);
                  }}
                >
                  <Download className="mr-1 h-4 w-4" /> MP3
                </Button>
                {user && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saving}
                      onClick={() => void sendToTimeline()}
                    >
                      <Layers className="mr-1 h-4 w-4" /> Send to Timeline
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={saving}
                      onClick={() => void sendOnward("/dubbing", "Dubbing studio")}
                    >
                      <Languages className="mr-1 h-4 w-4" /> Dub it
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={saving}
                      onClick={() => void sendOnward("/voice-changer", "Voice changer")}
                    >
                      <Repeat2 className="mr-1 h-4 w-4" /> Change voice
                    </Button>
                  </>
                )}
              </div>
            ) : (
              <p className="mt-5 text-sm text-muted-foreground">
                Add a recording and the enhanced version appears here instantly — A/B it, check the
                measured before/after, then save or download. Free either way, signed in or not.
              </p>
            )}
          </section>
        </div>,
      )}
      {panel("repair-chain", "One-click repair chain", <RepairChain source={source} />)}
      {panel("silence-trim", "Silence trimmer", <SilenceTrim source={source} />)}
      {panel("clip-trim", "Clip trimmer", <ClipTrim source={source} />)}
      {panel("chapter-splitter", "Chapter splitter", <ChapterSplitter source={source} />)}
      {panel("speed-change", "Speed changer", <SpeedChange source={source} />)}
      {panel("pitch-shift", "Pitch shifter", <PitchShift source={source} />)}
      {panel("effects-rack", "Effects rack", <EffectsRack source={source} />)}
      {panel("eq", "5-band EQ", <Equalizer source={source} />)}
      {panel("reverse-loop", "Reverse & loop maker", <ReverseLoop source={source} />)}
      {panel("stereo-tools", "Stereo tools", <StereoTools source={source} />)}
      {panel("vocal-remover", "Vocal remover", <VocalRemover source={source} />)}
      {panel("compressor", "Compressor", <Compressor source={source} />)}
      {panel("deesser", "De-esser & breath control", <Deesser source={source} />)}
      {panel("noise-reduction", "Noise reduction", <NoiseReduction source={source} />)}
      {panel(
        "voice-isolation",
        "AI voice isolation — 20 credits/min",
        <VoiceIsolation source={source} />,
      )}
      {panel("audio-joiner", "Audio joiner", <AudioJoiner source={source} />)}
      {panel("hum-remover", "Hum remover", <HumRemover source={source} />)}
      {panel("spectrogram", "Spectrogram & analysis", <Spectrogram source={source} />)}
      {panel("ringtone", "Ringtone maker", <RingtoneMaker source={source} />)}
      {panel("bpm-key", "BPM & key detection", <BpmKey source={source} />)}
      {panel("audio-converter", "Audio converter", <AudioConverter source={source} />)}
      {panel("lrc-maker", "Karaoke lyrics / LRC maker", <LrcMaker source={source} />)}
      {panel("tag-editor", "Metadata tag editor", <TagEditor />)}
      {panel("loudness-timeline", "Loudness timeline meter", <LoudnessTimeline source={source} />)}
      {panel("declipper", "De-clipper / clip repair", <Declipper source={source} />)}
      {panel("declicker", "Click & pop remover", <Declicker source={source} />)}
      {panel("acx-check", "ACX / Audible audiobook checker", <AcxCheck source={source} />)}
      {panel("batch-normalize", "Batch loudness normalizer", <BatchNormalize source={source} />)}
      {panel("saturation", "Saturation & warmth", <Saturation source={source} />)}
      {panel("multiband", "Multiband compressor", <Multiband source={source} />)}
      {panel("voice-leveller", "Voice leveller", <VoiceLeveller source={source} />)}
      {panel("mp3-chapters", "MP3 chapter markers", <Mp3Chapters source={source} />)}
      {panel("dynamic-eq", "Dynamic EQ", <DynamicEq source={source} />)}
      {panel("noise-gate", "Noise gate / expander", <NoiseGate source={source} />)}
      {panel("stereo-imager", "Stereo imager", <StereoImager source={source} />)}
      {panel("transient-shaper", "Transient shaper", <TransientShaper source={source} />)}
      {panel("dereverb", "Dereverb", <Dereverb source={source} />)}
      {panel("spectral-repair", "Spectral repair", <SpectralRepair source={source} />)}
      {panel("wind-remover", "Wind & rumble remover", <WindRemover source={source} />)}
      {panel("plosive-remover", "Plosive (p-pop) remover", <PlosiveRemover source={source} />)}
      {panel("auto-eq-voice", "Auto EQ for voice", <AutoEqVoice source={source} />)}
      {panel("room-tone-matcher", "Room tone matcher", <RoomToneMatcher source={source} />)}
      {panel("dc-offset-fixer", "DC offset & balance fixer", <DcOffsetFixer source={source} />)}
      {panel("vocal-pitch-tracker", "Vocal pitch tracker", <VocalPitchTracker source={source} />)}
      {panel("mid-side-eq", "Mid/side EQ", <MidSideEq source={source} />)}
      {panel("clip-sync-finder", "Two-clip sync finder", <ClipSyncFinder source={source} />)}
      {panel("loudness-match", "Loudness match", <LoudnessMatch source={source} />)}
      {panel("eq-match", "EQ match", <EqMatch source={source} />)}
      {panel("vocal-doubler", "Vocal doubler (ADT)", <VocalDoubler source={source} />)}
      {panel("harmony-maker", "Harmony maker", <HarmonyMaker source={source} />)}
      {panel("reverse-swell", "Reverse swell maker", <ReverseSwell source={source} />)}
      {panel("freeze-drone", "Freeze drone maker", <FreezeDrone source={source} />)}
      {panel("stutter-glitch", "Stutter & glitch maker", <StutterGlitch source={source} />)}
      {panel("tape-stop", "Tape stop & spin-up", <TapeStop source={source} />)}
      {panel("vinyl-lofi", "Vinyl & lo-fi maker", <VinylLofi source={source} />)}
      {panel("8d-audio", "8D audio maker", <EightDAudio source={source} />)}
      {panel("slowed-reverb", "Slowed + reverb maker", <SlowedReverb source={source} />)}
      {panel("robot-voice", "Robot voice maker", <RobotVoice source={source} />)}
      {panel("deep-voice", "Deep voice maker", <DeepVoice source={source} />)}
      {panel("chipmunk-voice", "Chipmunk voice maker", <ChipmunkVoice source={source} />)}
      {panel("echo-delay", "Echo & delay maker", <EchoDelay source={source} />)}
      {panel("reverb-maker", "Reverb maker", <ReverbMaker source={source} />)}
      {panel("chorus-maker", "Chorus maker", <ChorusMaker source={source} />)}
      {panel("phaser-flanger", "Phaser & flanger maker", <PhaserFlanger source={source} />)}
      {panel("tremolo-autopan", "Tremolo & auto-pan maker", <TremoloAutopan source={source} />)}
      {panel("distortion-maker", "Distortion & overdrive maker", <DistortionMaker source={source} />)}
      {panel("wah-maker", "Wah & auto-wah maker", <WahMaker source={source} />)}
      {panel("ring-modulator", "Ring modulator maker", <RingModulator source={source} />)}
      {panel("frequency-shifter", "Frequency shifter maker", <FrequencyShifter source={source} />)}
      {panel("vibrato-maker", "Vibrato maker", <VibratoMaker source={source} />)}
      {panel("slapback-delay", "Slapback delay maker", <SlapbackDelay source={source} />)}
      {panel("spring-reverb", "Spring reverb maker", <SpringReverb source={source} />)}
      {panel("plate-reverb", "Plate reverb maker", <PlateReverb source={source} />)}
      {panel("gated-reverb", "Gated reverb maker", <GatedReverb source={source} />)}
    </div>
  );
}
