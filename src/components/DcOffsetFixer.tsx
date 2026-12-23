import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Save, Scale } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  analyseDcOffset,
  dcFixFileName,
  dcFixLabel,
  formatDc,
  renderDcFix,
  type DcFixOptions,
} from "@/lib/dc-offset";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * DC offset & balance fixer panel (Studio Sound page) — measures
 * per-channel DC offset, peak/RMS, L/R balance and polarity
 * correlation (src/lib/dc-offset), renders the correction by
 * subtracting the offset and attenuating the louder channel.
 * Polarity flip is opt-in only. Free, in the browser, original
 * never overwritten; signed-out can render and download.
 */

const WAVE_W = 640;
const WAVE_H = 120;
const BUCKETS = 160;

export function DcOffsetFixer({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [options, setOptions] = useState<DcFixOptions>({
    removeDc: true,
    balance: true,
    flipRight: false,
  });
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const analysis = useMemo(
    () => (source ? analyseDcOffset(source.channels) : null),
    [source],
  );
  const label = analysis ? dcFixLabel(analysis, options) : "DC fixed · balanced";
  const duration = source?.seconds ?? 0;
  const renderKey = source
    ? `${source.url}|${options.removeDc}|${options.balance}|${options.flipRight}`
    : "";
  const previewReady = rendered?.key === renderKey;

  // Waveform min/max buckets for the first channel, so the DC
  // shift shows against the centre line.
  const wave = useMemo(() => {
    const ch = source?.channels[0];
    if (!ch?.length) return null;
    const per = Math.max(1, Math.floor(ch.length / BUCKETS));
    const cols: { min: number; max: number }[] = [];
    for (let b = 0; b < BUCKETS; b++) {
      let min = Infinity;
      let max = -Infinity;
      const start = b * per;
      const end = Math.min(ch.length, start + per);
      for (let i = start; i < end; i += Math.max(1, Math.floor(per / 64))) {
        min = Math.min(min, ch[i]!);
        max = Math.max(max, ch[i]!);
      }
      if (min === Infinity) {
        min = 0;
        max = 0;
      }
      cols.push({ min, max });
    }
    return cols;
  }, [source]);

  useEffect(() => {
    setOptions({ removeDc: true, balance: true, flipRight: false });
    setSavedPath(null);
  }, [source?.url]);
  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const channels = renderDcFix(source.channels, source.sampleRate, options);
    const blob = encodeWavSamples(channels, source.sampleRate);
    const next = { key: renderKey, channels, blob, url: URL.createObjectURL(blob) };
    setRendered(next);
    return next;
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!source) return null;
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
        text: `${source.name} — DC offset & balance (${label}), ${formatClock(duration)}`,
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
        { title: label, path, seconds: Math.max(0.5, duration), text: source.name },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const y = (v: number) => WAVE_H / 2 - Math.max(-1, Math.min(1, v)) * (WAVE_H / 2 - 4);
  const dcLine = analysis?.channels[0]?.dc ?? 0;

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="DC offset and balance fixer">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Scale className="h-5 w-5 text-primary" /> DC offset &amp; balance fixer
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Checks whether your waveform sits centred on zero, whether left and right match in level,
        and whether one channel is polarity-inverted — then fixes what it finds. DC offset (from
        cheap interfaces and some transfers) wastes headroom and makes edits click; removing it is
        exact. Balance correction only turns the louder channel down, never boosts into clipping.
        Honest limits: it can't fix mic placement, and inverted polarity can be intentional in
        music, so flipping is your explicit choice below. Free, in your browser, original never
        overwritten. Nothing leaves this device until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and the DC offset and balance check will run here.
        </p>
      ) : analysis && !analysis.ok ? (
        <p className="mt-4 text-sm text-muted-foreground">{analysis.reason}</p>
      ) : analysis ? (
        <div className="mt-4 space-y-4">
          <p className="text-sm">
            <strong>Diagnosis:</strong> {analysis.diagnosis.join(" · ")}
          </p>

          {wave && (
            <div className="rounded-xl border p-3">
              <svg
                viewBox={`0 0 ${WAVE_W} ${WAVE_H}`}
                className="w-full"
                role="img"
                aria-label={`Waveform of the first channel; measured DC offset ${formatDc(dcLine)} shown against the centre line`}
              >
                {wave.map((c, i) => (
                  <line
                    key={i}
                    x1={(i / BUCKETS) * WAVE_W}
                    x2={(i / BUCKETS) * WAVE_W}
                    y1={y(c.max)}
                    y2={y(c.min)}
                    className="stroke-primary/70"
                    strokeWidth={WAVE_W / BUCKETS - 1}
                  />
                ))}
                <line
                  x1={0}
                  x2={WAVE_W}
                  y1={WAVE_H / 2}
                  y2={WAVE_H / 2}
                  className="stroke-muted-foreground"
                  strokeDasharray="4 3"
                />
                {Math.abs(dcLine) > 0.001 && (
                  <line
                    x1={0}
                    x2={WAVE_W}
                    y1={y(dcLine)}
                    y2={y(dcLine)}
                    className="stroke-destructive"
                    strokeWidth={1.5}
                  />
                )}
              </svg>
              <p className="mt-1 text-xs text-muted-foreground">
                First channel waveform. Dashed line is true zero
                {Math.abs(dcLine) > 0.001
                  ? "; the red line is where your waveform is actually centred."
                  : " — your waveform is centred on it."}
              </p>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            {analysis.channels.map((ch, i) => (
              <div key={i} className="rounded-xl border p-3 text-sm">
                <p className="font-medium">
                  {analysis.stereo ? (i === 0 ? "Left channel" : "Right channel") : "Mono channel"}
                </p>
                <p className="text-muted-foreground">
                  DC offset {formatDc(ch.dc)} · Peak {ch.peakDb.toFixed(1)} dBFS · RMS{" "}
                  {ch.rmsDb.toFixed(1)} dBFS
                </p>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {analysis.stereo ? (
              <>
                Balance:{" "}
                {analysis.balanceDb === null
                  ? "not measurable"
                  : `${Math.abs(analysis.balanceDb).toFixed(1)} dB ${
                      analysis.balanceDb > 0 ? "left-heavy" : analysis.balanceDb < 0 ? "right-heavy" : "even"
                    }`}{" "}
                · Polarity correlation:{" "}
                {analysis.correlation === null ? "not measurable" : analysis.correlation.toFixed(2)}{" "}
                (near +1 is normal, strongly negative suggests an inverted channel)
              </>
            ) : (
              "Mono recording — balance and polarity don't apply; DC offset only."
            )}
          </p>

          <div className="space-y-2 text-sm">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={options.removeDc}
                onCheckedChange={(v) => setOptions((o) => ({ ...o, removeDc: v === true }))}
                aria-label="Remove DC offset"
              />
              Remove DC offset{analysis.hasDc ? "" : " (none found — no change)"}
            </label>
            {analysis.stereo && (
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={options.balance}
                  onCheckedChange={(v) => setOptions((o) => ({ ...o, balance: v === true }))}
                  aria-label="Correct left right balance"
                />
                Correct balance by turning the louder channel down
                {analysis.balanceOff ? "" : " (already fine — no change)"}
              </label>
            )}
            {analysis.stereo && (
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={options.flipRight}
                  onCheckedChange={(v) => setOptions((o) => ({ ...o, flipRight: v === true }))}
                  aria-label="Flip right channel polarity"
                />
                Flip right-channel polarity
                {analysis.polaritySuspect
                  ? " (correlation suggests it's inverted)"
                  : " (only if you know it's inverted — it can be intentional in music)"}
              </label>
            )}
          </div>
          {analysis.healthy && !options.flipRight && (
            <p className="text-sm text-muted-foreground">
              This recording is already healthy — rendering produces an identical copy, so there's
              nothing to fix here.
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label} · {formatClock(duration)}
              </p>
              {previewReady && rendered ? (
                <audio ref={previewRef} controls src={rendered.url} className="mt-1 w-full" />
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
                  <Play className="mr-1 h-4 w-4" /> Render B and play
                </Button>
              )}
            </div>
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
                if (out) download(out.url, dcFixFileName(source.name, "wav"));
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
                const blob = encodeMp3Samples(out.channels, source.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, dcFixFileName(source.name, "mp3"));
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
      ) : null}
    </section>
  );
}
