import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { formatClock } from "@/lib/clip-trim";
import { analyzeAudio, formatDb } from "@/lib/enhance";
import { download } from "@/lib/media-client";
import {
  DEFAULT_SPECTROGRAM,
  FFT_SIZES,
  MAX_FREQ_HZ,
  MAX_FLOOR_DB,
  MIN_FLOOR_DB,
  MIN_FREQ_HZ,
  computeSpectrogram,
  dbToUnit,
  formatHz,
  fractionToFreq,
  freqToFraction,
  peakFrequencyAt,
  sanitizeSpectrogram,
  spectralStats,
  spectrogramColor,
  spectrogramFileName,
  spectrogramSummary,
  timeDomainStats,
  type SpectrogramSettings,
} from "@/lib/spectrogram";
import { correlationNote, measureStereo } from "@/lib/stereo-tools";

/**
 * Spectrogram & audio analysis panel (Studio Sound page) — STFT
 * picture plus measured readouts, pure logic in src/lib/spectrogram,
 * free and entirely in the browser. Analysis only: nothing is
 * rendered, saved or sent anywhere; the PNG download is generated
 * on this device. Estimates are labelled — window size trades time
 * detail against frequency detail.
 */

const W = 960;
const H = 440;
const PLOT = { left: 64, right: 16, top: 16, bottom: 40 };
const FREQ_TICKS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000];

export function Spectrogram({ source }: { source: SilenceTrimSource | null }) {
  const [settings, setSettings] = useState<SpectrogramSettings>(DEFAULT_SPECTROGRAM);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeSpectrogram(settings);
  const duration = source?.seconds ?? 0;
  const maxHz = source ? Math.min(MAX_FREQ_HZ, source.sampleRate / 2) : MAX_FREQ_HZ;

  const data = useMemo(
    () => (source ? computeSpectrogram(source.channels, source.sampleRate, clean.fftSize) : null),
    [source, clean.fftSize],
  );
  const spectral = useMemo(() => (data ? spectralStats(data) : null), [data]);
  const timeStats = useMemo(
    () => (source ? timeDomainStats(source.channels, source.sampleRate) : null),
    [source],
  );
  const audioStats = useMemo(
    () => (source ? analyzeAudio(source.channels, source.sampleRate) : null),
    [source],
  );
  const stereo = useMemo(
    () => (source && source.channels.length > 1 ? measureStereo(source.channels) : null),
    [source],
  );
  const peakHere = data ? peakFrequencyAt(data, playhead) : null;

  // Draw the base spectrogram (axes + colours) into an offscreen
  // canvas; the visible canvas adds the playback cursor on top.
  useEffect(() => {
    if (!data || !source) return;
    const base = document.createElement("canvas");
    base.width = W;
    base.height = H;
    const ctx = base.getContext("2d");
    if (!ctx) return;
    const plotW = W - PLOT.left - PLOT.right;
    const plotH = H - PLOT.top - PLOT.bottom;
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(0, 0, W, H);

    const img = ctx.createImageData(plotW, plotH);
    // Precompute the FFT bin for each pixel row (log frequency axis).
    const rowBin = new Int32Array(plotH);
    for (let y = 0; y < plotH; y++) {
      const frac = 1 - y / Math.max(1, plotH - 1);
      const hz = fractionToFreq(frac, MIN_FREQ_HZ, maxHz);
      rowBin[y] = Math.min(data.bins - 1, Math.max(0, Math.round(hz / data.binHz)));
    }
    for (let x = 0; x < plotW; x++) {
      const frame = Math.min(data.frames - 1, Math.floor((x / plotW) * data.frames));
      for (let y = 0; y < plotH; y++) {
        const db = data.db[frame * data.bins + rowBin[y]!]!;
        const [r, g, b] = spectrogramColor(dbToUnit(db, clean.floorDb, clean.ceilingDb));
        const i = (y * plotW + x) * 4;
        img.data[i] = r;
        img.data[i + 1] = g;
        img.data[i + 2] = b;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, PLOT.left, PLOT.top);

    ctx.fillStyle = "#c9d4e0";
    ctx.strokeStyle = "rgba(201,212,224,0.25)";
    ctx.font = "12px sans-serif";
    ctx.textAlign = "right";
    for (const hz of FREQ_TICKS) {
      if (hz > maxHz) continue;
      const y = PLOT.top + (1 - freqToFraction(hz, MIN_FREQ_HZ, maxHz)) * plotH;
      ctx.beginPath();
      ctx.moveTo(PLOT.left, y);
      ctx.lineTo(PLOT.left + plotW, y);
      ctx.stroke();
      ctx.fillText(formatHz(hz), PLOT.left - 6, y + 4);
    }
    ctx.textAlign = "center";
    const ticks = 6;
    for (let i = 0; i <= ticks; i++) {
      const t = (duration * i) / ticks;
      const x = PLOT.left + (i / ticks) * plotW;
      ctx.fillText(formatClock(t), x, H - PLOT.bottom + 18);
    }
    ctx.textAlign = "left";
    ctx.fillText(
      `${source.name} · FFT ${data.fftSize} · ${clean.floorDb}…${clean.ceilingDb} dB`,
      PLOT.left,
      H - 8,
    );
    baseRef.current = base;
  }, [data, source, clean.floorDb, clean.ceilingDb, duration, maxHz]);

  // Composite base + cursor whenever the playhead moves.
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
  }, [playhead, duration, data, clean.floorDb, clean.ceilingDb]);

  // Smooth cursor while playing.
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

  function downloadPng() {
    const base = baseRef.current;
    if (!base || !source) return;
    base.toBlob((blob) => {
      if (!blob) {
        toast.error("Couldn't create the PNG on this device.");
        return;
      }
      const url = URL.createObjectURL(blob);
      download(url, spectrogramFileName(source.name));
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast.success("Spectrogram PNG downloaded.");
    }, "image/png");
  }

  const patch = (p: Partial<SpectrogramSettings>) =>
    setSettings((prev) => sanitizeSpectrogram({ ...prev, ...p }));

  const rows: Array<[string, string]> =
    source && data && spectral && timeStats && audioStats
      ? [
          [
            "Duration",
            `${formatClock(duration)} · ${source.sampleRate} Hz · ${source.channels.length > 1 ? "stereo" : "mono"}`,
          ],
          ["Peak", formatDb(timeStats.peakDb)],
          ["RMS", formatDb(timeStats.rmsDb)],
          [
            "Loudness (integrated)",
            Number.isFinite(audioStats.loudnessLufs)
              ? `${audioStats.loudnessLufs.toFixed(1)} LUFS`
              : "—",
          ],
          ["Crest factor", timeStats.crestDb === null ? "—" : `${timeStats.crestDb.toFixed(1)} dB`],
          [
            "Dynamic range (est.)",
            timeStats.dynamicRangeDb === null
              ? "—"
              : `${timeStats.dynamicRangeDb.toFixed(1)} dB (95th–10th percentile frame level)`,
          ],
          ["Strongest frequency (avg)", formatHz(spectral.peakHz)],
          ["Spectral centroid", formatHz(spectral.centroidHz)],
          ["Bandwidth", formatHz(spectral.bandwidthHz)],
          ["Rolloff (85% of power)", formatHz(spectral.rolloffHz)],
          [
            "Peak frequency at cursor",
            peakHere ? `${formatHz(peakHere.hz)} at ${peakHere.db.toFixed(1)} dB` : "—",
          ],
          ["Zero crossings", `${Math.round(timeStats.zeroCrossingsPerSecond).toLocaleString()}/s`],
          [
            "DC offset",
            `${timeStats.dcOffset >= 0 ? "+" : ""}${timeStats.dcOffset.toFixed(4)}${Math.abs(timeStats.dcOffset) > 0.01 ? " — high, wastes headroom" : ""}`,
          ],
          [
            "Clipping",
            timeStats.clippingCount === 0
              ? "none at full scale"
              : `${timeStats.clippingCount.toLocaleString()} samples (${timeStats.clippingPercent.toFixed(2)}%) at full scale`,
          ],
          ...(stereo
            ? [
                [
                  "Stereo correlation",
                  stereo.correlation === null
                    ? "— (silent)"
                    : `${stereo.correlation.toFixed(2)} — ${correlationNote(stereo.correlation)}`,
                ] as [string, string],
              ]
            : []),
        ]
      : [];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Spectrogram and audio analysis">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Activity className="h-5 w-5 text-primary" /> Spectrogram &amp; audio analysis
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        See where the energy in your recording lives — frequency (log scale, 20 Hz–20 kHz) against
        time, brighter is louder — plus measured readouts. Free, in your browser; analysis only,
        nothing is changed, saved or sent anywhere. Honest limits: these are estimates — a bigger
        FFT size shows finer frequency detail but smears short sounds in time, a smaller one does
        the opposite; long clips trade time detail to fit the picture.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and analyse it here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="FFT size">
            <span className="mr-1 text-sm font-medium">FFT size</span>
            {FFT_SIZES.map((size) => (
              <Button
                key={size}
                size="sm"
                variant={clean.fftSize === size ? "default" : "outline"}
                onClick={() => patch({ fftSize: size })}
                aria-pressed={clean.fftSize === size}
              >
                {size}
              </Button>
            ))}
            <span className="ml-2 text-xs text-muted-foreground">
              {data ? `${data.binHz.toFixed(1)} Hz per bin · ${data.frames} time columns` : ""}
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Colour floor <span className="tabular-nums">{clean.floorDb} dB</span>
              </span>
              <input
                type="range"
                min={MIN_FLOOR_DB}
                max={MAX_FLOOR_DB}
                step={5}
                value={clean.floorDb}
                onChange={(e) => patch({ floorDb: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Colour scale floor in decibels"
              />
              <span className="text-xs text-muted-foreground">
                Raise it to hide quiet background; lower it to reveal faint detail.
              </span>
            </label>
            <label className="block text-sm">
              <span className="flex justify-between font-medium">
                Colour ceiling <span className="tabular-nums">{clean.ceilingDb} dB</span>
              </span>
              <input
                type="range"
                min={-40}
                max={0}
                step={5}
                value={clean.ceilingDb}
                onChange={(e) => patch({ ceilingDb: Number(e.target.value) })}
                className="w-full accent-primary"
                aria-label="Colour scale ceiling in decibels"
              />
              <span className="text-xs text-muted-foreground">
                Lower it to make quiet recordings use the full colour range.
              </span>
            </label>
          </div>

          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            role="img"
            aria-label={`Spectrogram of ${source.name}. Click to play from that point.`}
            className="w-full cursor-pointer rounded-xl border"
            onClick={seekFromClick}
          />
          <p className="text-xs text-muted-foreground">
            Click the picture to play from that point. The yellow line follows playback.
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
              Loudness is integrated LUFS (ITU-R BS.1770). Spectral readouts average the whole clip
              and ignore below 20 Hz; peak-at-cursor follows the yellow line.{" "}
              {data && spectral ? spectrogramSummary(data, spectral) : ""}
            </p>
          </div>

          <Button size="sm" variant="outline" onClick={downloadPng}>
            <Download className="mr-1 h-4 w-4" /> Download spectrogram PNG
          </Button>
        </div>
      )}
    </section>
  );
}
