import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Download, ImagePlus, Library, Loader2, Mic, Save, Upload, Video } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RecordStudio } from "@/components/RecordStudio";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {
  AUDIOGRAM_FORMATS,
  AUDIOGRAM_MAX_SECONDS,
  AUDIOGRAM_STYLES,
  audiogramBlock,
  audiogramFileName,
  audiogramFormat,
  audiogramLabel,
  audiogramLayout,
  barGeometry,
  bucketsForStyle,
  circularBars,
  cleanHex,
  linePoints,
  peaksFromChannels,
  playedCount,
  progressAt,
  wrapTitle,
  type AudiogramFormat,
  type AudiogramStyle,
} from "@/lib/audiogram";
import { contrastText, loadBrand, type BrandFont } from "@/lib/brand";
import { saveVideo } from "@/lib/library";
import { download } from "@/lib/media-client";
import { errorMessage } from "@/lib/timeline";
import { pickVideoMime } from "@/lib/video-export";

/**
 * Audiogram maker — clip in, social video with an animated waveform out.
 * Peaks are precomputed from the decoded audio (src/lib/audiogram), so the
 * preview and the export draw the identical waveform. Export records the
 * canvas + audio in real time in this tab (same MediaRecorder approach and
 * mime picker as Timeline export), capped at 3 minutes, free, no credits.
 * Nothing leaves the device until Save.
 */

type Source = {
  name: string;
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
  bytes: number;
  url: string;
};
type LibraryClip = { id: string; voice: string; text: string; storage_path: string };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function AudiogramMaker() {
  const { user } = useAuth();
  const [tab, setTab] = useState<"upload" | "record" | "library">("upload");
  const [source, setSource] = useState<Source | null>(null);
  const [format, setFormat] = useState<AudiogramFormat>("9:16");
  const [style, setStyle] = useState<AudiogramStyle>("bars");
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [accent, setAccent] = useState("#facc15");
  const [bg, setBg] = useState("#0d1117");
  const [font, setFont] = useState<BrandFont>("Plus Jakarta Sans");
  const [brandNote, setBrandNote] = useState<string | null>(null);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [cover, setCover] = useState<HTMLImageElement | null>(null);
  const [aiLabel, setAiLabel] = useState(true);
  const [showProgress, setShowProgress] = useState(true);
  const [libraryClips, setLibraryClips] = useState<LibraryClip[]>([]);
  const [loadingClip, setLoadingClip] = useState<string | null>(null);
  const [exporting, setExporting] = useState<number | null>(null);
  const [result, setResult] = useState<{ blob: Blob; url: string; ext: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cancelRef = useRef(false);

  const fmt = audiogramFormat(format);
  const block = source ? audiogramBlock({ seconds: source.seconds, bytes: source.bytes }) : null;
  const peaks = useMemo(
    () => (source ? peaksFromChannels(source.channels, bucketsForStyle(style)) : []),
    [source, style],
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
    void loadBrand()
      .then(async ({ kit, logoUrl, saved }) => {
        if (!live || !saved) return;
        setAccent(cleanHex(kit.primary, "#facc15"));
        setBg(cleanHex(kit.secondary, "#0d1117"));
        setFont(kit.font);
        setBrandNote("Colours, font and logo from your saved Brand Kit — override below any time.");
        if (logoUrl) {
          const img = await loadImage(logoUrl);
          if (live && img) setLogo(img);
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [user]);

  async function acceptBlob(blob: Blob, name: string) {
    try {
      const ctx = new AudioContext();
      const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
      await ctx.close();
      const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) =>
        buffer.getChannelData(i).slice(),
      );
      setSource((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return {
          name,
          channels,
          sampleRate: buffer.sampleRate,
          seconds: buffer.duration,
          bytes: blob.size,
          url: URL.createObjectURL(blob),
        };
      });
      setTitle((t) => t || name.replace(/\.[a-z0-9]+$/i, "").slice(0, 80));
      setResult((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return null;
      });
    } catch {
      toast.error("Couldn't decode that file's audio — try MP3, WAV, M4A or WebM.");
    }
  }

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

  /** One draw routine for preview and export — identical frames. */
  function drawFrame(ctx: CanvasRenderingContext2D, w: number, h: number, atSeconds: number) {
    const layout = audiogramLayout(w, h);
    const base = Math.min(w, h);
    const text = contrastText(bg);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    if (cover) {
      const scale = Math.max(w / cover.naturalWidth, h / cover.naturalHeight);
      const cw = cover.naturalWidth * scale;
      const ch = cover.naturalHeight * scale;
      ctx.drawImage(cover, (w - cw) / 2, (h - ch) / 2, cw, ch);
      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.fillRect(0, 0, w, h);
    }
    // Title + subtitle
    const titleSize = Math.round(base * 0.062);
    const maxChars = format === "16:9" ? 30 : format === "1:1" ? 20 : 18;
    const lines = wrapTitle(title || "Your title", maxChars, 3);
    ctx.fillStyle = cover ? "#ffffff" : text;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = `700 ${titleSize}px "${font}", sans-serif`;
    lines.forEach((line, i) =>
      ctx.fillText(line, w / 2, layout.title.y + i * titleSize * 1.15, layout.title.w),
    );
    if (subtitle.trim()) {
      const subSize = Math.round(base * 0.034);
      ctx.globalAlpha = 0.8;
      ctx.font = `500 ${subSize}px "${font}", sans-serif`;
      wrapTitle(subtitle, maxChars + 10, 2).forEach((line, i) =>
        ctx.fillText(
          line,
          w / 2,
          layout.title.y + lines.length * titleSize * 1.15 + subSize * 0.6 + i * subSize * 1.25,
          layout.title.w,
        ),
      );
      ctx.globalAlpha = 1;
    }
    // Waveform
    const duration = source?.seconds ?? 0;
    const progress = progressAt(atSeconds, duration);
    const played = playedCount(peaks.length, progress);
    ctx.fillStyle = accent;
    if (style === "bars") {
      barGeometry(peaks, layout.wave).forEach((bar, i) => {
        ctx.globalAlpha = i < played ? 1 : 0.32;
        ctx.beginPath();
        ctx.roundRect(bar.x, bar.y, bar.w, bar.h, bar.w / 2);
        ctx.fill();
      });
    } else if (style === "line") {
      const pts = linePoints(peaks, layout.wave);
      const mid = layout.wave.y + layout.wave.h / 2;
      const drawArea = (upto: number, alpha: number) => {
        if (upto < 2) return;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(pts[0]!.x, mid);
        pts.slice(0, upto).forEach((p) => ctx.lineTo(p.x, p.y));
        for (let i = upto - 1; i >= 0; i--) ctx.lineTo(pts[i]!.x, mid + (mid - pts[i]!.y));
        ctx.closePath();
        ctx.fill();
      };
      drawArea(pts.length, 0.32);
      drawArea(Math.max(2, played), 1);
    } else {
      const side = Math.min(layout.wave.w, layout.wave.h);
      const ring = {
        x: layout.wave.x + (layout.wave.w - side) / 2,
        y: layout.wave.y + (layout.wave.h - side) / 2,
        w: side,
        h: side,
      };
      ctx.lineWidth = Math.max(3, base * 0.008);
      ctx.lineCap = "round";
      circularBars(peaks, ring).forEach((bar, i) => {
        ctx.globalAlpha = i < played ? 1 : 0.32;
        ctx.strokeStyle = accent;
        ctx.beginPath();
        ctx.moveTo(bar.x1, bar.y1);
        ctx.lineTo(bar.x2, bar.y2);
        ctx.stroke();
      });
      const centre = logo ?? cover;
      if (centre) {
        const r = side * 0.27;
        ctx.save();
        ctx.beginPath();
        ctx.arc(w / 2, ring.y + side / 2, r, 0, Math.PI * 2);
        ctx.clip();
        const scale = Math.max((r * 2) / centre.naturalWidth, (r * 2) / centre.naturalHeight);
        ctx.drawImage(
          centre,
          w / 2 - (centre.naturalWidth * scale) / 2,
          ring.y + side / 2 - (centre.naturalHeight * scale) / 2,
          centre.naturalWidth * scale,
          centre.naturalHeight * scale,
        );
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    // Logo corner (bars/line; circular puts it in the ring centre)
    if (logo && style !== "circular") {
      const lw = base * 0.14;
      const lh = (logo.naturalHeight / logo.naturalWidth) * lw;
      ctx.drawImage(logo, w - layout.pad - lw, layout.pad, lw, Math.min(lh, base * 0.14));
    }
    // Progress + time
    if (showProgress) {
      const p = layout.progress;
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = cover ? "#ffffff" : text;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, p.w, p.h, p.h / 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, Math.max(p.h, p.w * progress), p.h, p.h / 2);
      ctx.fill();
      const timeSize = Math.round(base * 0.028);
      ctx.fillStyle = cover ? "#ffffff" : text;
      ctx.font = `500 ${timeSize}px "${font}", sans-serif`;
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillText(`${clock(atSeconds)} / ${clock(duration)}`, p.x + p.w, p.y - timeSize * 0.4);
    }
    if (aiLabel) {
      const size = Math.round(base * 0.026);
      ctx.font = `600 ${size}px "${font}", sans-serif`;
      const label = "AI-generated voice";
      const tw = ctx.measureText(label).width + size * 1.2;
      const x = layout.pad;
      const y = layout.progress.y - size * 2.1;
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.beginPath();
      ctx.roundRect(x, y, tw, size * 1.7, size * 0.85);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x + tw / 2, y + size * 0.88);
    }
  }

  // Live preview: redraw from the audio element's clock.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx && !document.hidden)
        drawFrame(ctx, canvas.width, canvas.height, audioRef.current?.currentTime ?? 0);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // drawFrame reads current state; re-subscribe when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    source,
    peaks,
    format,
    style,
    title,
    subtitle,
    accent,
    bg,
    font,
    cover,
    logo,
    aiLabel,
    showProgress,
  ]);

  async function exportVideo() {
    if (!source || block || exporting !== null) return;
    cancelRef.current = false;
    setExporting(0);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = fmt.w;
      canvas.height = fmt.h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas isn't available in this browser.");
      const audioCtx = new AudioContext();
      const buffer = audioCtx.createBuffer(
        source.channels.length,
        source.channels[0]?.length ?? 1,
        source.sampleRate,
      );
      source.channels.forEach((ch, i) => buffer.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
      const dest = audioCtx.createMediaStreamDestination();
      const player = audioCtx.createBufferSource();
      player.buffer = buffer;
      player.connect(dest);
      const stream = new MediaStream([
        ...canvas.captureStream(30).getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);
      const mime = pickVideoMime();
      const recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: 8_000_000,
        audioBitsPerSecond: 160_000,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const done = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mime.split(";")[0] ?? "video/webm" }));
      });
      drawFrame(ctx, fmt.w, fmt.h, 0);
      recorder.start(250);
      const startedAt = audioCtx.currentTime + 0.1;
      player.start(startedAt);
      await new Promise<void>((resolve) => {
        const tick = () => {
          const at = audioCtx.currentTime - startedAt;
          drawFrame(ctx, fmt.w, fmt.h, Math.min(at, source.seconds));
          setExporting(Math.min(1, Math.max(0, at / source.seconds)));
          if (cancelRef.current || at >= source.seconds + 0.15) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      try {
        player.stop();
      } catch {
        /* already ended */
      }
      recorder.stop();
      const blob = await done;
      await audioCtx.close();
      if (cancelRef.current) {
        toast.info("Export cancelled — nothing was saved.");
        return;
      }
      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      setResult((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return { blob, url: URL.createObjectURL(blob), ext };
      });
      toast.success(`Audiogram ready (${ext.toUpperCase()}, ${clock(source.seconds)}).`);
    } catch (e) {
      toast.error(errorMessage(e, "Export failed on this device."));
    } finally {
      setExporting(null);
    }
  }

  async function saveToLibrary() {
    if (!result) return;
    setSaving(true);
    try {
      await saveVideo(result.blob, `${audiogramLabel(title)} · ${format} ${style}`);
      toast.success("Saved to My Library.");
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't save to My Library."));
    } finally {
      setSaving(false);
    }
  }

  const previewW = 420;
  const previewH = Math.round((previewW * fmt.h) / fmt.w);
  const inputCls =
    "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/40";

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="rounded-2xl border bg-card p-5">
        <h2 className="font-display text-lg font-bold">1 · Your clip</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Upload audio, record, or pick a Library clip (up to {AUDIOGRAM_MAX_SECONDS / 60} minutes).{" "}
          <strong className="text-foreground">Nothing leaves this device until you tap Save</strong>{" "}
          — making the video is free and costs no credits.
        </p>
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
                <Upload className="mr-1 h-4 w-4" /> Choose audio
              </Button>
              <p className="mt-2 text-xs text-muted-foreground">
                Up to {AUDIOGRAM_MAX_SECONDS / 60} minutes and 50 MB. Processed entirely in your
                browser.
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
                      <span className="text-muted-foreground">
                        {(clip.text || "").slice(0, 70)}
                      </span>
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

        {source && (
          <div className="mt-4 space-y-2">
            <p className="text-sm font-medium">
              {source.name} · {clock(source.seconds)}
            </p>
            <audio ref={audioRef} controls src={source.url} className="w-full" />
            {block && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
                {block}{" "}
                <Link to="/enhance" className="font-semibold underline">
                  Open Studio Sound
                </Link>
              </p>
            )}
          </div>
        )}

        <h2 className="mt-6 font-display text-lg font-bold">2 · Look</h2>
        {brandNote && <p className="mt-1 text-xs text-muted-foreground">{brandNote}</p>}
        <div className="mt-3 grid gap-3">
          <label className="text-sm">
            <span className="mb-1 block font-medium">Title</span>
            <input
              className={inputCls}
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Episode or clip title"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium">Subtitle (optional)</span>
            <input
              className={inputCls}
              value={subtitle}
              maxLength={120}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="Show name, guest, or hook"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              <span className="mb-1 block font-medium">Format</span>
              <select
                className={inputCls}
                value={format}
                onChange={(e) => setFormat(e.target.value as AudiogramFormat)}
              >
                {AUDIOGRAM_FORMATS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Waveform style</span>
              <select
                className={inputCls}
                value={style}
                onChange={(e) => setStyle(e.target.value as AudiogramStyle)}
              >
                {AUDIOGRAM_STYLES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Accent colour</span>
              <input
                type="color"
                className="h-10 w-full rounded-lg border bg-background p-1"
                value={cleanHex(accent, "#facc15")}
                onChange={(e) => setAccent(e.target.value)}
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Background colour</span>
              <input
                type="color"
                className="h-10 w-full rounded-lg border bg-background p-1"
                value={cleanHex(bg, "#0d1117")}
                onChange={(e) => setBg(e.target.value)}
              />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            {AUDIOGRAM_STYLES.find((s) => s.value === style)?.blurb}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={coverRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                void loadImage(URL.createObjectURL(f)).then((img) => {
                  if (img) setCover(img);
                  else toast.error("Couldn't load that cover image.");
                });
              }}
            />
            <Button variant="outline" size="sm" onClick={() => coverRef.current?.click()}>
              <ImagePlus className="mr-1 h-4 w-4" />{" "}
              {cover ? "Change cover image" : "Add cover image"}
            </Button>
            {cover && (
              <Button variant="ghost" size="sm" onClick={() => setCover(null)}>
                Remove cover
              </Button>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox aria-label="Show AI-generated voice label" checked={aiLabel} onCheckedChange={(v) => setAiLabel(v === true)} />
            Show “AI-generated voice” label
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox aria-label="Show progress bar and time" checked={showProgress} onCheckedChange={(v) => setShowProgress(v === true)} />
            Show progress bar and time
          </label>
        </div>
      </section>

      <section className="rounded-2xl border bg-card p-5">
        <h2 className="font-display text-lg font-bold">3 · Preview & export</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Press play on your clip — the preview waveform fills exactly as the exported video will.
          Export records in real time, so keep this tab open and in front while it runs.
        </p>
        <div className="mt-4 flex justify-center rounded-xl bg-muted/50 p-4">
          <canvas
            ref={canvasRef}
            width={previewW}
            height={previewH}
            role="img"
            aria-label={`Audiogram preview, ${format}, ${style} waveform`}
            className="max-h-[560px] w-auto max-w-full rounded-lg shadow"
            style={{ aspectRatio: `${fmt.w} / ${fmt.h}` }}
          />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            onClick={() => void exportVideo()}
            disabled={!source || !!block || exporting !== null}
          >
            {exporting !== null ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Video className="mr-1 h-4 w-4" />
            )}
            {exporting !== null
              ? `Exporting… ${Math.round(exporting * 100)}%`
              : `Export ${format} video`}
          </Button>
          {exporting !== null && (
            <Button variant="outline" onClick={() => (cancelRef.current = true)}>
              Cancel export
            </Button>
          )}
        </div>
        {!source && (
          <p className="mt-2 text-xs text-muted-foreground">
            Pick a clip first — the preview above shows your title and colours.
          </p>
        )}
        {result && (
          <div className="mt-4 space-y-3 rounded-xl border p-3">
            <p className="text-sm font-medium">
              Your audiogram · {result.ext.toUpperCase()} · {format}
            </p>
            <video controls src={result.url} className="max-h-80 w-full rounded-lg" />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={() => download(result.url, audiogramFileName(title, format, result.ext))}
              >
                <Download className="mr-1 h-4 w-4" /> Download video
              </Button>
              {user ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void saveToLibrary()}
                >
                  {saving ? (
                    <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-1 h-4 w-4" />
                  )}
                  Save to My Library
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">
                  <Link to="/auth" className="font-semibold underline">
                    Sign in
                  </Link>{" "}
                  to save it to My Library — downloading works signed out.
                </p>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
