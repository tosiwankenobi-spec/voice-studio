import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Save, SlidersHorizontal, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import {
  EQ_BANDS,
  eqCurvePoints,
  eqFreqX,
  eqSummary,
  formatBandFreq,
  formatGainDb,
} from "@/lib/eq";
import {
  EQ_MATCH_DEFAULT_STRENGTH,
  analyseEqMatch,
  eqMatchFileName,
  eqMatchLabel,
  eqMatchSummary,
  renderEqMatch,
} from "@/lib/eq-match";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * EQ match panel (Studio Sound page) — the shared source is
 * reference clip A; clip B is uploaded and decoded locally. Both
 * long-term spectra are measured in the 5-band EQ's bands and B is
 * EQ'd toward A's average tone (src/lib/eq-match; rendering reuses
 * src/lib/eq). Honest limits: average tone only, not mic/room/voice
 * identity; different content skews it. Free, in the browser;
 * signed-out can match and download.
 */

type ClipB = {
  name: string;
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
};

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const CURVE_W = 640;
const CURVE_H = 140;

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

export function EqMatch({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [clipB, setClipB] = useState<ClipB | null>(null);
  const [strength, setStrength] = useState(EQ_MATCH_DEFAULT_STRENGTH);
  const [busy, setBusy] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const analysis = useMemo(
    () =>
      source && clipB
        ? analyseEqMatch(source.channels, source.sampleRate, clipB.channels, clipB.sampleRate, strength)
        : null,
    [source, clipB, strength],
  );

  const matched = useMemo(() => {
    if (!clipB || !analysis?.ok) return null;
    const channels = renderEqMatch(clipB.channels, clipB.sampleRate, analysis.gains);
    const blob = encodeWavSamples(channels, clipB.sampleRate);
    return { channels, blob, url: URL.createObjectURL(blob) };
  }, [clipB, analysis]);
  const originalBUrl = useMemo(
    () => (clipB ? URL.createObjectURL(encodeWavSamples(clipB.channels, clipB.sampleRate)) : null),
    [clipB],
  );

  useEffect(() => {
    setSavedPath(null);
  }, [source?.url, clipB, strength]);
  useEffect(
    () => () => {
      if (matched) URL.revokeObjectURL(matched.url);
    },
    [matched],
  );
  useEffect(
    () => () => {
      if (originalBUrl) URL.revokeObjectURL(originalBUrl);
    },
    [originalBUrl],
  );

  const curve = useMemo(
    () => (analysis?.ok ? eqCurvePoints(analysis.gains, clipB?.sampleRate ?? 44100, CURVE_W, CURVE_H) : []),
    [analysis, clipB?.sampleRate],
  );
  const curvePath = curve
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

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

  async function saveToLibrary(): Promise<string | null> {
    if (!matched || !clipB || !analysis?.ok) return null;
    if (savedPath) return savedPath;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the matched audio."));
        reader.readAsDataURL(matched.blob);
      });
      const saved = await saveClip({
        dataUrl,
        voice: eqMatchLabel(strength),
        text: `${clipB.name} EQ matched to ${source?.name ?? "reference"} (${eqSummary(analysis.gains)}), ${formatClock(clipB.seconds)}`,
      });
      setSavedPath(saved.path);
      toast.success(`Saved to My Library as ${eqMatchLabel(strength)}.`);
      return saved.path;
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't save to My Library."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendToTimeline() {
    if (!user || !clipB) return;
    const path = await saveToLibrary();
    if (!path) return;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([
        {
          title: eqMatchLabel(strength),
          path,
          seconds: Math.max(0.5, clipB.seconds),
          text: clipB.name,
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="EQ match">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <SlidersHorizontal className="h-5 w-5 text-primary" /> EQ match
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Two recordings of the same voice that don&apos;t sound like the same setup — a guest on a
        laptop mic against your studio track, a pickup line recorded weeks later. The recording
        above is reference clip A; add clip B here and its average tone is measured against
        A&apos;s in five bands, then EQ&apos;d toward it, overall level roughly preserved.
        Honest limits: this matches average tone, not the mic, room or voice itself, and
        different content in the two clips skews the measurement — similar material, ideally the
        same voice, works best. Judge by ear. Free, in your browser — clip B is decoded on this
        device and nothing leaves it until you tap Save.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add the reference recording (clip A) above, then add clip B here to match its tone.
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
                A: {source.name} · {formatClock(source.seconds)} · B: {clipB.name} ·{" "}
                {formatClock(clipB.seconds)}
              </span>
            )}
          </div>

          {clipB && analysis && !analysis.ok && (
            <p className="text-sm text-muted-foreground">{analysis.reason}</p>
          )}

          {clipB && analysis?.ok && (
            <div className="space-y-4">
              <p className="text-sm">{eqMatchSummary(analysis)}</p>
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {analysis.diagnosis.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>

              <label className="block max-w-md text-sm">
                <span className="flex justify-between font-medium">
                  Match strength <span className="tabular-nums">{Math.round(strength * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(strength * 100)}
                  onChange={(e) => setStrength(Number(e.target.value) / 100)}
                  className="w-full accent-primary"
                  aria-label="EQ match strength percent"
                />
                <span className="text-muted-foreground">
                  70% is a good starting point — full strength can sound forced when the clips
                  differ a lot. Corrections cap at ±8 dB per band.
                </span>
              </label>

              <div className="rounded-xl border p-3">
                <svg
                  viewBox={`0 0 ${CURVE_W} ${CURVE_H}`}
                  className="w-full"
                  role="img"
                  aria-label={`EQ match correction curve: ${eqSummary(analysis.gains)}`}
                >
                  {[-12, -6, 6, 12].map((db) => (
                    <line
                      key={db}
                      x1={0}
                      x2={CURVE_W}
                      y1={CURVE_H / 2 - (db / 15) * (CURVE_H / 2)}
                      y2={CURVE_H / 2 - (db / 15) * (CURVE_H / 2)}
                      className="stroke-border"
                      strokeDasharray="3 4"
                    />
                  ))}
                  <line
                    x1={0}
                    x2={CURVE_W}
                    y1={CURVE_H / 2}
                    y2={CURVE_H / 2}
                    className="stroke-muted-foreground/50"
                  />
                  {EQ_BANDS.map((band) => (
                    <line
                      key={band.id}
                      x1={eqFreqX(band.freq) * CURVE_W}
                      x2={eqFreqX(band.freq) * CURVE_W}
                      y1={6}
                      y2={CURVE_H - 6}
                      className="stroke-border"
                      strokeDasharray="2 5"
                    />
                  ))}
                  <path d={curvePath} fill="none" strokeWidth={2.5} className="stroke-primary" />
                </svg>
                <div className="mt-1 flex justify-between text-xs text-muted-foreground">
                  <span>20 Hz</span>
                  <span>100</span>
                  <span>300</span>
                  <span>1 kHz</span>
                  <span>3.5 kHz</span>
                  <span>10 kHz</span>
                  <span>20 kHz</span>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  Correction applied to clip B: {eqSummary(analysis.gains)} — boosts land under a
                  -1 dB ceiling so they squash rather than clip.
                </p>
              </div>

              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-xl border p-3">
                  <p className="text-sm font-medium">Reference A · {source.name}</p>
                  <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
                </div>
                {originalBUrl && (
                  <div className="rounded-xl border p-3">
                    <p className="text-sm font-medium">B · original</p>
                    <audio controls src={originalBUrl} preload="metadata" className="mt-1 w-full" />
                  </div>
                )}
                {matched && (
                  <div className="rounded-xl border p-3">
                    <p className="text-sm font-medium">B · {eqMatchLabel(strength)}</p>
                    <audio controls src={matched.url} className="mt-1 w-full" />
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
                {matched &&
                  (["wav", "mp3"] as const).map((ext) => (
                    <Button
                      key={ext}
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const blob =
                          ext === "wav"
                            ? matched.blob
                            : encodeMp3Samples(matched.channels, clipB.sampleRate);
                        const url = URL.createObjectURL(blob);
                        download(url, eqMatchFileName(clipB.name, ext));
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
            </div>
          )}
        </div>
      )}
    </section>
  );
}
