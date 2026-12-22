import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Gauge } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { formatClock } from "@/lib/clip-trim";
import { download } from "@/lib/media-client";
import {
  LOUDNESS_TARGETS,
  TIMELINE_CEILING_LUFS,
  TIMELINE_FLOOR_LUFS,
  analyzeLoudnessTimeline,
  loudnessCsv,
  loudnessFileName,
  loudnessSummary,
  targetVerdict,
} from "@/lib/loudness-timeline";

/**
 * Loudness timeline & true-peak meter (Studio Sound page) —
 * momentary/short-term LUFS over time plus integrated, LRA estimate
 * and an estimated true peak, pure logic in
 * src/lib/loudness-timeline, free and entirely in the browser.
 * Analysis only. Honest limit: true peak is estimated by 4x cubic
 * oversampling, not a certified BS.1770 true-peak meter.
 */

const W = 960;
const H = 380;
const PLOT = { left: 56, right: 16, top: 16, bottom: 40 };
const LUFS_TICKS = [0, -6, -12, -14, -16, -23, -30, -40, -50, -60];

export function LoudnessTimeline({ source }: { source: SilenceTrimSource | null }) {
  const [targetId, setTargetId] = useState("podcast");
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const duration = source?.seconds ?? 0;
  const data = useMemo(
    () => (source ? analyzeLoudnessTimeline(source.channels, source.sampleRate) : null),
    [source],
  );
  const target = LOUDNESS_TARGETS.find((t) => t.id === targetId) ?? LOUDNESS_TARGETS[1]!;
  const verdict = data ? targetVerdict(data, target) : null;

  const yFor = (lufs: number) => {
    const plotH = H - PLOT.top - PLOT.bottom;
    const clamped = Math.min(TIMELINE_CEILING_LUFS, Math.max(TIMELINE_FLOOR_LUFS, lufs));
    return (
      PLOT.top +
      ((TIMELINE_CEILING_LUFS - clamped) / (TIMELINE_CEILING_LUFS - TIMELINE_FLOOR_LUFS)) * plotH
    );
  };

  useEffect(() => {
    if (!data || !source) return;
    const base = document.createElement("canvas");
    base.width = W;
    base.height = H;
    const ctx = base.getContext("2d");
    if (!ctx) return;
    const plotW = W - PLOT.left - PLOT.right;
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(0, 0, W, H);
    ctx.font = "12px sans-serif";

    // Grid + LUFS axis.
    for (const tick of LUFS_TICKS) {
      const y = yFor(tick);
      ctx.strokeStyle = "rgba(201,212,224,0.15)";
      ctx.beginPath();
      ctx.moveTo(PLOT.left, y);
      ctx.lineTo(PLOT.left + plotW, y);
      ctx.stroke();
      ctx.fillStyle = "#c9d4e0";
      ctx.textAlign = "right";
      ctx.fillText(String(tick), PLOT.left - 6, y + 4);
    }
    // Platform target lines.
    for (const t of LOUDNESS_TARGETS) {
      const y = yFor(t.lufs);
      ctx.strokeStyle = t.id === targetId ? "#facc15" : "rgba(250,204,21,0.35)";
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(PLOT.left, y);
      ctx.lineTo(PLOT.left + plotW, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = t.id === targetId ? "#facc15" : "rgba(250,204,21,0.6)";
      ctx.textAlign = "left";
      ctx.fillText(`${t.label} ${t.lufs}`, PLOT.left + 6, y - 4);
    }
    // Integrated line.
    if (Number.isFinite(data.integrated)) {
      const y = yFor(data.integrated);
      ctx.strokeStyle = "#7dd3fc";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(PLOT.left, y);
      ctx.lineTo(PLOT.left + plotW, y);
      ctx.stroke();
      ctx.fillStyle = "#7dd3fc";
      ctx.textAlign = "right";
      ctx.fillText(`integrated ${data.integrated.toFixed(1)}`, PLOT.left + plotW - 4, y - 4);
    }
    const xFor = (time: number) =>
      PLOT.left + (duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0) * plotW;
    const drawSeries = (
      pick: (p: { momentary: number; shortTerm: number }) => number,
      style: string,
      width: number,
    ) => {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.beginPath();
      let pen = false;
      for (const p of data!.points) {
        const v = pick(p);
        if (!Number.isFinite(v)) {
          pen = false;
          continue;
        }
        const x = xFor(p.time);
        const y = yFor(v);
        if (!pen) {
          ctx.moveTo(x, y);
          pen = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    drawSeries((p) => p.momentary, "rgba(240,244,248,0.35)", 1);
    drawSeries((p) => p.shortTerm, "#f0f4f8", 2);

    ctx.fillStyle = "#c9d4e0";
    ctx.textAlign = "center";
    for (let i = 0; i <= 6; i++) {
      const t = (duration * i) / 6;
      ctx.fillText(formatClock(t), PLOT.left + (i / 6) * plotW, H - PLOT.bottom + 18);
    }
    ctx.textAlign = "left";
    ctx.fillText(
      `${source.name} · short-term (3s, bright) · momentary (400ms, faint) · LUFS`,
      PLOT.left,
      H - 8,
    );
    baseRef.current = base;
    // yFor is pure geometry over constants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, source, duration, targetId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const base = baseRef.current;
    if (!canvas || !base) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(base, 0, 0);
    if (duration > 0) {
      const plotW = W - PLOT.left - PLOT.right;
      const x = PLOT.left + Math.min(1, Math.max(0, playhead / duration)) * plotW;
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, PLOT.top);
      ctx.lineTo(x, H - PLOT.bottom);
      ctx.stroke();
    }
  }, [playhead, duration, data, targetId]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (audioRef.current) setPlayhead(audioRef.current.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  useEffect(() => {
    setPlayhead(0);
    setPlaying(false);
  }, [source?.url]);

  function seekFromClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    const audio = audioRef.current;
    if (!canvas || !audio || duration <= 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    const plotW = W - PLOT.left - PLOT.right;
    const frac = Math.min(1, Math.max(0, (x - PLOT.left) / plotW));
    audio.currentTime = frac * duration;
    setPlayhead(audio.currentTime);
    void audio.play().catch(() => undefined);
  }

  function downloadCsv() {
    if (!data || !source) return;
    const blob = new Blob([loudnessCsv(data)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    download(url, loudnessFileName(source.name, "csv"));
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast.success("Loudness CSV downloaded.");
  }

  function downloadPng() {
    const base = baseRef.current;
    if (!base || !source) return;
    base.toBlob((blob) => {
      if (!blob) {
        toast.error("Couldn't create the PNG on this device.");
        return;
      }
      const url = URL.createObjectURL(blob);
      download(url, loudnessFileName(source.name, "png"));
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast.success("Loudness graph PNG downloaded.");
    }, "image/png");
  }

  const fmtLufs = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} LUFS` : "—");
  const fmtDb = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} dB` : "—");
  const rows: Array<[string, string]> = data
    ? [
        ["Integrated loudness", fmtLufs(data.integrated)],
        ["Short-term max (3s)", fmtLufs(data.shortTermMax)],
        ["Momentary max (400ms)", fmtLufs(data.momentaryMax)],
        [
          "Loudness range (est.)",
          data.lra === null ? "—" : `${data.lra.toFixed(1)} LU (95th–10th percentile, gated)`,
        ],
        ["Sample peak", fmtDb(data.samplePeakDb)],
        ["True peak (est.)", `${fmtDb(data.truePeakDb).replace(" dB", " dBTP")} (4x oversampling)`],
        ["Crest factor", data.crestDb === null ? "—" : `${data.crestDb.toFixed(1)} dB`],
      ]
    : [];

  return (
    <section
      className="rounded-2xl border bg-card p-5"
      aria-label="Loudness timeline and true-peak meter"
    >
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Gauge className="h-5 w-5 text-primary" /> Loudness timeline &amp; true-peak meter
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        How loud your recording is moment to moment — short-term (3 second) and momentary (400ms)
        LUFS over time, integrated loudness, loudness range, and true peak — against YouTube,
        podcast and broadcast targets. Free, in your browser; analysis only, nothing is changed,
        saved or sent anywhere. Honest limit: true peak is estimated by 4x oversampling
        interpolation, not a certified BS.1770 true-peak meter, so treat readings near the ceiling
        as approximate.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and measure its loudness here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Target">
            <span className="mr-1 text-sm font-medium">Target</span>
            {LOUDNESS_TARGETS.map((t) => (
              <Button
                key={t.id}
                size="sm"
                variant={targetId === t.id ? "default" : "outline"}
                onClick={() => setTargetId(t.id)}
                aria-pressed={targetId === t.id}
              >
                {t.label} {t.lufs} LUFS
              </Button>
            ))}
          </div>

          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            role="img"
            aria-label={`Loudness timeline of ${source.name}. Click to play from that point.`}
            className="w-full cursor-pointer rounded-xl border"
            onClick={seekFromClick}
          />
          <p className="text-xs text-muted-foreground">
            Click the graph to play from that point. The yellow line follows playback; dashed lines
            are platform targets, blue is integrated loudness.
          </p>
          <audio
            ref={audioRef}
            controls
            src={source.url}
            className="w-full"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onTimeUpdate={(e) => setPlayhead(e.currentTarget.currentTime)}
          />

          {verdict && (
            <p
              className={`rounded-xl border p-3 text-sm font-medium ${
                verdict.status === "pass"
                  ? "border-emerald-500/50 text-emerald-600 dark:text-emerald-400"
                  : verdict.status === "peak"
                    ? "border-destructive/50 text-destructive"
                    : "border-amber-500/50 text-amber-600 dark:text-amber-400"
              }`}
              role="status"
            >
              {verdict.status === "pass" ? "✓ " : verdict.status === "peak" ? "✗ " : "• "}
              {verdict.message}
            </p>
          )}

          <div className="rounded-xl border p-3 text-sm">
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 tabular-nums sm:grid-cols-2">
              {rows.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-right font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">
              Integrated loudness is gated BS.1770 LUFS. {data ? loudnessSummary(data) : ""}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={downloadCsv}>
              <Download className="mr-1 h-4 w-4" /> Loudness CSV
            </Button>
            <Button size="sm" variant="outline" onClick={downloadPng}>
              <Download className="mr-1 h-4 w-4" /> Graph PNG
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
