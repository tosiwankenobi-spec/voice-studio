import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Copy, Gauge, Music4, Timer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import {
  BPM_HANDOFF_KEY,
  MAX_ANALYSIS_SECONDS,
  NOTE_NAMES,
  analyseBpmKey,
  bpmKeySummary,
  tapTempo,
} from "@/lib/bpm-key";

/**
 * BPM & key detection panel (Studio Sound page, under the Ringtone
 * maker, sharing its source). Pure analysis in src/lib/bpm-key —
 * free, browser-local, nothing changed/saved/sent, works signed
 * out. Estimates only: best on music with a steady beat and clear
 * harmony; speech readings are unreliable and the panel says so.
 */
export function BpmKey({ source }: { source: SilenceTrimSource | null }) {
  const [taps, setTaps] = useState<number[]>([]);
  const result = useMemo(
    () => (source ? analyseBpmKey(source.channels, source.sampleRate) : null),
    [source],
  );
  const tapped = tapTempo(taps);
  const tempo = result?.tempo ?? null;
  const key = result?.key ?? null;
  const maxChroma = key ? Math.max(...key.chroma, 0.0001) : 1;

  async function copyResults() {
    if (!source || !result) return;
    try {
      await navigator.clipboard.writeText(bpmKeySummary(result, source.name));
      toast.success("BPM & key results copied.");
    } catch {
      toast.error("Couldn't copy — your browser blocked clipboard access.");
    }
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="BPM and key detection">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Gauge className="h-5 w-5 text-primary" /> BPM &amp; key detection
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Estimates the tempo and musical key of the recording above, free in your browser — analysis
        only, nothing is changed, saved or sent anywhere, and it works signed out. These are
        estimates: they work best on music with a steady beat and clear harmony. Speech, rubato and
        heavily syncopated tracks can read wrong, so trust your ears over the number.
      </p>

      {!source || !result ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and detect its BPM and key here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-4">
              <p className="flex items-center gap-1 text-sm font-medium">
                <Timer className="h-4 w-4 text-primary" /> Tempo
              </p>
              {tempo ? (
                <>
                  <p className="mt-1 font-display text-4xl font-bold tabular-nums">
                    {tempo.bpm.toFixed(1)}
                    <span className="ml-1 text-base font-medium text-muted-foreground">BPM</span>
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                    Confidence {Math.round(tempo.confidence * 100)}% · beat every{" "}
                    {tempo.periodSeconds.toFixed(3)}s · first beat ≈{" "}
                    {tempo.firstBeatOffsetSeconds.toFixed(2)}s in
                    {tempo.halfBpm && ` · half-time ${tempo.halfBpm.toFixed(1)}`}
                    {tempo.doubleBpm && ` · double-time ${tempo.doubleBpm.toFixed(1)}`}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Half/double-time are the usual ambiguity — if the beat feels twice or half as
                    fast, use that number instead.
                  </p>
                </>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">
                  No steady beat found in this recording. Speech and ambient audio usually have none
                  to find — tap it out below instead.
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setTaps((t) => [...t.slice(-15), performance.now()])}
                >
                  Tap tempo
                </Button>
                {tapped !== null && (
                  <span className="text-sm tabular-nums">
                    Tapped <strong>{tapped.toFixed(1)} BPM</strong>
                  </span>
                )}
                {taps.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => setTaps([])}>
                    Reset taps
                  </Button>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Tap along with the beat; a pause over 2 seconds starts a fresh run.
              </p>
            </div>

            <div className="rounded-xl border p-4">
              <p className="flex items-center gap-1 text-sm font-medium">
                <Music4 className="h-4 w-4 text-primary" /> Key
              </p>
              {key && key.top.length ? (
                <>
                  <p className="mt-1 font-display text-4xl font-bold">{key.top[0]?.name}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Relative {key.top[0]?.mode === "major" ? "minor" : "major"}:{" "}
                    {key.top[0]?.relative} (same notes, different home).
                  </p>
                  <ul className="mt-2 space-y-1 text-sm tabular-nums">
                    {key.top.map((k, i) => (
                      <li key={k.name} className="flex justify-between">
                        <span>
                          {i + 1}. {k.name}
                        </span>
                        <span className="text-muted-foreground">score {k.score.toFixed(2)}</span>
                      </li>
                    ))}
                  </ul>
                  <div
                    className="mt-3 flex items-end gap-1"
                    role="img"
                    aria-label={`Pitch-class energy: ${NOTE_NAMES.map(
                      (n, i) => `${n} ${Math.round((key.chroma[i] ?? 0) * 100)}%`,
                    ).join(", ")}`}
                  >
                    {key.chroma.map((v, i) => (
                      <div key={NOTE_NAMES[i]} className="flex flex-1 flex-col items-center gap-1">
                        <div
                          className="w-full rounded-sm bg-primary/80"
                          style={{ height: `${Math.max(2, (v / maxChroma) * 40)}px` }}
                        />
                        <span className="text-[10px] text-muted-foreground">{NOTE_NAMES[i]}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">
                  No clear key found — the recording may be speech, noise or too short for a
                  chromagram.
                </p>
              )}
            </div>
          </div>

          <p className="text-sm text-muted-foreground tabular-nums">
            Analysed {result.analysedSeconds.toFixed(1)}s
            {result.truncated && ` (first ${MAX_ANALYSIS_SECONDS}s of the recording)`} on this
            device. No credits, nothing uploaded.
          </p>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void copyResults()}>
              <Copy className="mr-1 h-4 w-4" /> Copy results
            </Button>
            {(tempo || tapped !== null) && (
              <Button
                size="sm"
                variant="outline"
                asChild
                onClick={() => {
                  const bpm = Math.round(tapped ?? tempo?.bpm ?? 120);
                  try {
                    sessionStorage.setItem(BPM_HANDOFF_KEY, String(bpm));
                  } catch {
                    // Private mode etc. — the link still works, metronome keeps its BPM.
                  }
                }}
              >
                <Link to="/tone-generator">
                  Open metronome at {Math.round(tapped ?? tempo?.bpm ?? 120)} BPM
                </Link>
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
