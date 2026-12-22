import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Download, Layers, Play, Save, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";
import {
  DEFAULT_TONE,
  MAX_BARS,
  MAX_BEATS_PER_BAR,
  MAX_BPM,
  MAX_DURATION_SECONDS,
  MAX_FADE_SECONDS,
  MAX_FREQUENCY_HZ,
  MAX_VOLUME_DB,
  MIN_BARS,
  MIN_BEATS_PER_BAR,
  MIN_BPM,
  MIN_DURATION_SECONDS,
  MIN_FREQUENCY_HZ,
  MIN_VOLUME_DB,
  NOTE_OPTIONS,
  TONE_PRESETS,
  TONE_SAMPLE_RATE,
  metronomeBeats,
  nearestNote,
  renderTone,
  sanitizeTone,
  toneDurationSeconds,
  toneFileName,
  toneLabel,
  toneSafetyWarning,
  toneSummary,
  type ClickSound,
  type NoiseType,
  type ToneMode,
  type ToneSettings,
  type Waveform,
} from "@/lib/tone-generator";
import { BPM_HANDOFF_KEY } from "@/lib/bpm-key";

/**
 * Tone & metronome generator (/tone-generator) — test tones, sweeps,
 * noise colours and click tracks rendered deterministically in the
 * browser (pure DSP in src/lib/tone-generator). Free, no credits,
 * nothing leaves the device until Save; signed-out can render +
 * download. Volume defaults modest and loud/high settings warn.
 */
export function ToneGenerator() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<ToneSettings>(DEFAULT_TONE);
  const [rendered, setRendered] = useState<{
    key: string;
    channels: Float32Array[];
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeTone(settings);
  const duration = toneDurationSeconds(clean);
  const label = toneLabel(clean);
  const warning = toneSafetyWarning(clean);
  const note = nearestNote(clean.frequencyHz);
  const renderKey = JSON.stringify(clean);
  const previewReady = rendered?.key === renderKey;

  // BPM & key detection can hand a detected tempo over: open the
  // metronome at that BPM, consumed once.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(BPM_HANDOFF_KEY);
      if (raw) {
        sessionStorage.removeItem(BPM_HANDOFF_KEY);
        const bpm = Number(raw);
        if (Number.isFinite(bpm)) {
          setSettings((prev) => sanitizeTone({ ...prev, mode: "metronome", bpm }));
        }
      }
    } catch {
      // Storage unavailable — metronome keeps its default BPM.
    }
  }, []);

  useEffect(() => {
    setSavedPath(null);
    setPlaying(false);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  const patch = (p: Partial<ToneSettings>) =>
    setSettings((prev) => sanitizeTone({ ...prev, ...p }));

  function renderNow() {
    if (previewReady && rendered) return rendered;
    const channels = renderTone(clean, TONE_SAMPLE_RATE);
    const blob = encodeWavSamples(channels, TONE_SAMPLE_RATE);
    const next = { key: renderKey, channels, blob, url: URL.createObjectURL(blob) };
    setRendered(next);
    return next;
  }

  async function saveToLibrary(): Promise<string | null> {
    if (savedPath) return savedPath;
    const out = renderNow();
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the rendered audio."));
        reader.readAsDataURL(out.blob);
      });
      const saved = await saveClip({ dataUrl, voice: label, text: toneSummary(clean) });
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
    if (!user) return;
    const path = await saveToLibrary();
    if (!path) return;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([{ title: label, path, seconds: Math.max(0.5, duration), text: label }]),
    );
    void navigate({ to: "/timeline" });
  }

  const slider = (name: string, valueLabel: string, input: React.ReactNode, hint?: string) => (
    <label className="block text-sm">
      <span className="flex justify-between font-medium">
        {name} <span className="tabular-nums">{valueLabel}</span>
      </span>
      {input}
      {hint && <span className="text-muted-foreground">{hint}</span>}
    </label>
  );

  const range = (
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
    ariaLabel: string,
  ) => (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-primary"
      aria-label={ariaLabel}
    />
  );

  const numberInput = (
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
    ariaLabel: string,
  ) => (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-24 rounded-md border bg-background px-2 py-1 text-sm tabular-nums"
      aria-label={ariaLabel}
    />
  );

  const modeButtons: { id: ToneMode; name: string }[] = [
    { id: "tone", name: "Tone" },
    { id: "sweep", name: "Sweep" },
    { id: "noise", name: "Noise" },
    { id: "metronome", name: "Metronome" },
  ];

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Tone and metronome generator">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Generator mode">
        {modeButtons.map((m) => (
          <Button
            key={m.id}
            size="sm"
            variant={clean.mode === m.id ? "default" : "outline"}
            onClick={() => patch({ mode: m.id })}
          >
            {m.name}
          </Button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-1" role="group" aria-label="Presets">
        {TONE_PRESETS.map((p) => (
          <Button
            key={p.id}
            size="sm"
            variant="outline"
            title={p.blurb}
            onClick={() => patch({ ...p.settings })}
          >
            {p.name}
          </Button>
        ))}
      </div>

      {warning && (
        <p className="mt-3 flex items-start gap-2 rounded-xl border border-destructive/50 bg-destructive/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <span>{warning}</span>
        </p>
      )}

      <p className="mt-3 text-sm tabular-nums">
        {label} · runs <strong>{formatClock(duration)}</strong> · {clean.volumeDb} dB ·{" "}
        {clean.channels === 2 ? "stereo" : "mono"}
        {clean.mode === "metronome" &&
          ` · ${metronomeBeats(clean).length} clicks${clean.countIn ? " incl. count-in bar" : ""}`}
      </p>

      <div className="mt-4 space-y-4">
        {(clean.mode === "tone" || clean.mode === "sweep") && (
          <>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Waveform">
              {(["sine", "square", "triangle", "sawtooth"] as Waveform[]).map((w) => (
                <Button
                  key={w}
                  size="sm"
                  variant={clean.waveform === w ? "default" : "outline"}
                  onClick={() => patch({ waveform: w })}
                >
                  {w[0]!.toUpperCase()}
                  {w.slice(1)}
                </Button>
              ))}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                {slider(
                  clean.mode === "sweep" ? "Start frequency" : "Frequency",
                  `${Math.round(clean.frequencyHz)} Hz · nearest note ${note.name}${note.cents !== 0 ? ` (${note.cents > 0 ? "+" : ""}${note.cents} cents)` : ""}`,
                  range(
                    Math.log10(clean.frequencyHz),
                    Math.log10(MIN_FREQUENCY_HZ),
                    Math.log10(MAX_FREQUENCY_HZ),
                    0.001,
                    (v) => patch({ frequencyHz: Math.round(Math.pow(10, v)) }),
                    "Frequency hertz",
                  ),
                  "Log scale, 20 Hz–20 kHz.",
                )}
                <div className="mt-1 flex items-center gap-2">
                  {numberInput(
                    clean.frequencyHz,
                    MIN_FREQUENCY_HZ,
                    MAX_FREQUENCY_HZ,
                    1,
                    (v) => patch({ frequencyHz: v }),
                    "Frequency in hertz",
                  )}
                  <span className="text-sm text-muted-foreground">Hz</span>
                  <select
                    className="rounded-md border bg-background px-2 py-1 text-sm"
                    aria-label="Pick a musical note"
                    value=""
                    onChange={(e) => {
                      const opt = NOTE_OPTIONS.find((o) => o.midi === Number(e.target.value));
                      if (opt) patch({ frequencyHz: Math.round(opt.frequencyHz * 10) / 10 });
                    }}
                  >
                    <option value="">Note…</option>
                    {NOTE_OPTIONS.map((o) => (
                      <option key={o.midi} value={o.midi}>
                        {o.name} · {o.frequencyHz.toFixed(1)} Hz
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {clean.mode === "sweep" && (
                <div>
                  {slider(
                    "End frequency",
                    `${Math.round(clean.endFrequencyHz)} Hz`,
                    range(
                      Math.log10(clean.endFrequencyHz),
                      Math.log10(MIN_FREQUENCY_HZ),
                      Math.log10(MAX_FREQUENCY_HZ),
                      0.001,
                      (v) => patch({ endFrequencyHz: Math.round(Math.pow(10, v)) }),
                      "End frequency hertz",
                    ),
                    "Logarithmic sweep — equal time per octave.",
                  )}
                  <div className="mt-1 flex items-center gap-2">
                    {numberInput(
                      clean.endFrequencyHz,
                      MIN_FREQUENCY_HZ,
                      MAX_FREQUENCY_HZ,
                      1,
                      (v) => patch({ endFrequencyHz: v }),
                      "End frequency in hertz",
                    )}
                    <span className="text-sm text-muted-foreground">Hz</span>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {clean.mode === "noise" && (
          <div className="flex flex-wrap gap-1" role="group" aria-label="Noise colour">
            {(["white", "pink", "brown"] as NoiseType[]).map((n) => (
              <Button
                key={n}
                size="sm"
                variant={clean.noiseType === n ? "default" : "outline"}
                onClick={() => patch({ noiseType: n })}
              >
                {n[0]!.toUpperCase()}
                {n.slice(1)} noise
              </Button>
            ))}
          </div>
        )}

        {clean.mode === "metronome" && (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              {slider(
                "Tempo",
                `${clean.bpm} BPM`,
                range(clean.bpm, MIN_BPM, MAX_BPM, 1, (v) => patch({ bpm: v }), "Beats per minute"),
              )}
              {slider(
                "Beats per bar",
                `${clean.beatsPerBar}/4`,
                range(
                  clean.beatsPerBar,
                  MIN_BEATS_PER_BAR,
                  MAX_BEATS_PER_BAR,
                  1,
                  (v) => patch({ beatsPerBar: v }),
                  "Beats per bar",
                ),
              )}
              {slider(
                "Bars",
                `${clean.bars}`,
                range(clean.bars, MIN_BARS, MAX_BARS, 1, (v) => patch({ bars: v }), "Bars"),
                clean.countIn ? "Plus one count-in bar at the front." : undefined,
              )}
            </div>
            <div
              className="flex flex-wrap items-center gap-1"
              role="group"
              aria-label="Click sound"
            >
              {(["beep", "wood", "tick", "cowbell"] as ClickSound[]).map((c) => (
                <Button
                  key={c}
                  size="sm"
                  variant={clean.clickSound === c ? "default" : "outline"}
                  onClick={() => patch({ clickSound: c })}
                >
                  {c[0]!.toUpperCase()}
                  {c.slice(1)}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap gap-6">
              <label className="flex items-start gap-2 text-sm">
                <Checkbox
                  checked={clean.accentFirstBeat}
                  onCheckedChange={(v) => patch({ accentFirstBeat: v === true })}
                  aria-label="Accent first beat"
                />
                <span className="font-medium">Accent first beat</span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox
                  checked={clean.countIn}
                  onCheckedChange={(v) => patch({ countIn: v === true })}
                  aria-label="Count-in bar"
                />
                <span className="font-medium">Count-in bar</span>
              </label>
            </div>
          </>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          {clean.mode !== "metronome" &&
            slider(
              "Duration",
              `${clean.durationSeconds}s`,
              range(
                clean.durationSeconds,
                MIN_DURATION_SECONDS,
                MAX_DURATION_SECONDS,
                0.5,
                (v) => patch({ durationSeconds: v }),
                "Duration seconds",
              ),
            )}
          {slider(
            "Volume",
            `${clean.volumeDb} dB`,
            range(
              clean.volumeDb,
              MIN_VOLUME_DB,
              MAX_VOLUME_DB,
              1,
              (v) => patch({ volumeDb: v }),
              "Volume decibels",
            ),
            "Renders pass a -1 dB limiter ceiling.",
          )}
          <div className="text-sm">
            <span className="font-medium">Channels</span>
            <div className="mt-1 flex gap-1" role="group" aria-label="Channels">
              {([1, 2] as const).map((c) => (
                <Button
                  key={c}
                  size="sm"
                  variant={clean.channels === c ? "default" : "outline"}
                  onClick={() => patch({ channels: c })}
                >
                  {c === 1 ? "Mono" : "Stereo"}
                </Button>
              ))}
            </div>
          </div>
        </div>

        {clean.mode !== "metronome" && (
          <div className="grid gap-4 sm:grid-cols-2">
            {slider(
              "Fade in",
              `${clean.fadeInSeconds}s`,
              range(
                clean.fadeInSeconds,
                0,
                MAX_FADE_SECONDS,
                0.05,
                (v) => patch({ fadeInSeconds: v }),
                "Fade in seconds",
              ),
            )}
            {slider(
              "Fade out",
              `${clean.fadeOutSeconds}s`,
              range(
                clean.fadeOutSeconds,
                0,
                MAX_FADE_SECONDS,
                0.05,
                (v) => patch({ fadeOutSeconds: v }),
                "Fade out seconds",
              ),
            )}
          </div>
        )}
      </div>

      <div className="mt-4 rounded-xl border p-3">
        <p className="text-sm font-medium">
          Preview · {label} · {formatClock(duration)}
        </p>
        {previewReady && rendered ? (
          <audio
            ref={audioRef}
            controls
            src={rendered.url}
            preload="metadata"
            className="mt-1 w-full"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
          />
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={() => {
              renderNow();
              requestAnimationFrame(() => {
                void audioRef.current?.play().catch(() => undefined);
              });
            }}
          >
            <Play className="mr-1 h-4 w-4" /> Render and play
          </Button>
        )}
        {previewReady && playing && (
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={() => audioRef.current?.pause()}
          >
            <Square className="mr-1 h-4 w-4" /> Stop
          </Button>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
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
          onClick={() => download(renderNow().url, toneFileName(clean, "wav"))}
        >
          <Download className="mr-1 h-4 w-4" /> WAV
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            const out = renderNow();
            const blob = encodeMp3Samples(out.channels, TONE_SAMPLE_RATE);
            const url = URL.createObjectURL(blob);
            download(url, toneFileName(clean, "mp3"));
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
      <p className="mt-3 text-sm text-muted-foreground">
        Free and entirely in your browser — nothing leaves this device until you tap Save, and it
        costs no credits. Signed out you can render and download; saving needs sign-in.
      </p>
    </section>
  );
}
