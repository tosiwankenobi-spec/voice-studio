import { useMemo, useState } from "react";
import { Activity, Download } from "lucide-react";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { download } from "@/lib/media-client";
import {
  analysePitch,
  hzToMidi,
  noteForHz,
  pitchCsv,
  pitchCsvFileName,
  PITCH_RANGES,
  type PitchRangePreset,
} from "@/lib/pitch-tracker";

/**
 * Vocal pitch tracker panel (Studio Sound page) — autocorrelation
 * pitch contour for a monophonic recording (src/lib/pitch-tracker).
 * Analysis only: nothing is rendered or saved; the CSV export is
 * the takeaway. Free, in the browser, signed-out included.
 */

const W = 640;
const H = 220;
const PAD_L = 44;
const PAD_R = 8;
const PAD_T = 10;
const PAD_B = 22;

export function VocalPitchTracker({ source }: { source: SilenceTrimSource | null }) {
  const [preset, setPreset] = useState<PitchRangePreset>("voice");
  const [smoothing, setSmoothing] = useState(true);

  const range = PITCH_RANGES[preset];
  const result = useMemo(
    () =>
      source
        ? analysePitch(source.channels, source.sampleRate, {
            minHz: range.minHz,
            maxHz: range.maxHz,
            smoothing,
          })
        : null,
    [source, range.minHz, range.maxHz, smoothing],
  );

  const contour = useMemo(() => {
    if (!result || !result.frames.length) return null;
    const minMidi = hzToMidi(range.minHz);
    const maxMidi = hzToMidi(range.maxHz);
    const duration = Math.max(0.1, result.analysedSeconds);
    const x = (t: number) => PAD_L + (t / duration) * (W - PAD_L - PAD_R);
    const y = (hz: number) =>
      PAD_T + (1 - (hzToMidi(hz) - minMidi) / (maxMidi - minMidi)) * (H - PAD_T - PAD_B);
    // Note gridlines: every C, labelled; faint line each octave C.
    const grid: { midi: number; label: string }[] = [];
    for (let m = Math.ceil(minMidi); m <= Math.floor(maxMidi); m++) {
      if (m % 12 === 0) grid.push({ midi: m, label: noteForHz(440 * Math.pow(2, (m - 69) / 12)).name });
    }
    const segments: string[] = [];
    let current: string[] = [];
    for (const f of result.frames) {
      if (f.hz === null) {
        if (current.length > 1) segments.push(current.join(" "));
        current = [];
      } else {
        current.push(`${x(f.time).toFixed(1)},${y(f.hz).toFixed(1)}`);
      }
    }
    if (current.length > 1) segments.push(current.join(" "));
    const dots = result.frames
      .filter((f) => f.hz !== null)
      .map((f) => ({ cx: x(f.time), cy: y(f.hz!), key: f.time }));
    return { grid, segments, dots, y };
  }, [result, range.minHz, range.maxHz]);

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Vocal pitch tracker">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Activity className="h-5 w-5 text-primary" /> Vocal pitch tracker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Draws the pitch contour of a single voice — singing, humming, or spoken pitch — with the
        median note, reliable range, and most-common notes. Analysis only: nothing is changed or
        saved, and the CSV export gives you time, frequency, note, cents and confidence per frame.
        Honest limits: monophonic only — polyphonic music, backing tracks and harmony will confuse
        it, and octave errors are possible on breathy or very harmonic voices, so treat jumps of
        exactly an octave with suspicion. Free, in your browser; your recording never leaves this
        device.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          Range
          <select
            className="rounded-md border bg-background px-2 py-1"
            value={preset}
            onChange={(e) => setPreset(e.target.value as PitchRangePreset)}
            aria-label="Pitch range"
          >
            {(Object.keys(PITCH_RANGES) as PitchRangePreset[]).map((k) => (
              <option key={k} value={k}>
                {PITCH_RANGES[k].label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <Checkbox
            checked={smoothing}
            onCheckedChange={(v) => setSmoothing(v === true)}
            aria-label="Smooth contour"
          />
          Smooth contour (median filter, tames single-frame octave blips)
        </label>
      </div>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and its pitch contour will be analysed here.
        </p>
      ) : result && result.median ? (
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl border p-3 text-sm">
              <p className="font-medium">Median note</p>
              <p className="text-muted-foreground">
                {result.median.name} · {result.median.hz.toFixed(1)} Hz
                {result.median.cents !== 0
                  ? ` (${result.median.cents > 0 ? "+" : ""}${result.median.cents} cents)`
                  : ""}
              </p>
            </div>
            <div className="rounded-xl border p-3 text-sm">
              <p className="font-medium">Reliable range</p>
              <p className="text-muted-foreground">
                {result.lowest!.name} – {result.highest!.name} (5th–95th percentile)
              </p>
            </div>
            <div className="rounded-xl border p-3 text-sm">
              <p className="font-medium">Voiced</p>
              <p className="text-muted-foreground">
                {result.voicedPercent.toFixed(0)}% of frames
                {result.truncated ? ` · first ${result.analysedSeconds.toFixed(0)}s analysed` : ""}
              </p>
            </div>
            <div className="rounded-xl border p-3 text-sm">
              <p className="font-medium">Most-common notes</p>
              <p className="text-muted-foreground">
                {result.topNotes.map((n) => `${n.name} ${n.percent.toFixed(0)}%`).join(" · ")}
              </p>
            </div>
          </div>

          {contour && (
            <div className="rounded-xl border p-3">
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="w-full"
                role="img"
                aria-label={`Pitch contour graph; median note ${result.median.name}, range ${result.lowest!.name} to ${result.highest!.name}`}
              >
                {contour.grid.map((g) => {
                  const gy = contour.y(440 * Math.pow(2, (g.midi - 69) / 12));
                  return (
                    <g key={g.midi}>
                      <line
                        x1={PAD_L}
                        x2={W - PAD_R}
                        y1={gy}
                        y2={gy}
                        className="stroke-muted-foreground/40"
                        strokeDasharray="4 3"
                      />
                      <text x={4} y={gy + 4} className="fill-muted-foreground" fontSize="11">
                        {g.label}
                      </text>
                    </g>
                  );
                })}
                {contour.segments.map((pts, i) => (
                  <polyline
                    key={i}
                    points={pts}
                    fill="none"
                    className="stroke-primary"
                    strokeWidth={2}
                  />
                ))}
                {contour.dots.map((d) => (
                  <circle key={d.key} cx={d.cx} cy={d.cy} r={1.6} className="fill-primary" />
                ))}
                <text x={PAD_L} y={H - 4} className="fill-muted-foreground" fontSize="11">
                  0s
                </text>
                <text
                  x={W - PAD_R}
                  y={H - 4}
                  textAnchor="end"
                  className="fill-muted-foreground"
                  fontSize="11"
                >
                  {result.analysedSeconds.toFixed(1)}s
                </text>
              </svg>
              <p className="mt-1 text-xs text-muted-foreground">
                Pitch over time, log scale with C-note gridlines. Gaps are unvoiced or unreliable
                frames — silence, consonants, or spots the tracker couldn't trust.
              </p>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const blob = new Blob([pitchCsv(result)], { type: "text/csv" });
                const url = URL.createObjectURL(blob);
                download(url, pitchCsvFileName(source.name));
                setTimeout(() => URL.revokeObjectURL(url), 5000);
              }}
            >
              <Download className="mr-1 h-4 w-4" /> Pitch CSV
            </Button>
          </div>
        </div>
      ) : result ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No reliable pitch found — the recording may be silent, mostly noise, polyphonic, or
          outside the {range.label.toLowerCase()} range. Try a cleaner single-voice take or a
          wider range.
        </p>
      ) : null}
    </section>
  );
}
