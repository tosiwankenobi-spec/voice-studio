import { useState } from "react";
import { toast } from "sonner";
import { Sparkles, Scissors, Loader2, Undo2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  detectFillers,
  FILLER_CATEGORIES,
  LOUDNESS_TARGETS,
  type FillerOptions,
  type PauseCut,
} from "@/lib/cleanup";
import { formatRecordTime } from "@/lib/recording";
import type { Word } from "@/lib/audio";
export type CleanupOptions = {
  fillers: number[];
  pauses: boolean;
  threshold: number;
  target: number;
  noise: "off" | "light" | "strong";
  loudness: number | null;
};
export function AudioCleanup({
  words,
  pauses,
  apply,
  preview,
  undo,
  canUndo,
}: {
  words: Word[];
  pauses: (threshold: number, target: number) => PauseCut[];
  apply: (options: CleanupOptions) => Promise<void>;
  preview: (original: boolean, options: CleanupOptions) => Promise<void>;
  undo: () => void;
  canUndo: boolean;
}) {
  const [threshold, setThreshold] = useState(0.7),
    [target, setTarget] = useState(0.35),
    [noise, setNoise] = useState<"off" | "light" | "strong">("light"),
    [loudness, setLoudness] = useState("Podcast");
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set()),
    [busy, setBusy] = useState(false),
    [ab, setAb] = useState(false),
    [categories, setCategories] = useState<FillerOptions>({});
  const fillers = detectFillers(words, categories),
    selected = fillers.filter((f) => !unchecked.has(f.id)).flatMap((f) => f.indices);
  const cuts = pauses(threshold, target),
    saved = cuts.reduce((sum, c) => sum + c.saved, 0);
  const options = {
    fillers: selected,
    pauses: true,
    threshold,
    target,
    noise,
    loudness: LOUDNESS_TARGETS[loudness as keyof typeof LOUDNESS_TARGETS] ?? null,
  };
  async function run(opts: CleanupOptions) {
    setBusy(true);
    try {
      await apply(opts);
      toast.success("Audio cleaned up");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Cleanup failed.");
    } finally {
      setBusy(false);
    }
  }
  async function listen(original: boolean) {
    setBusy(true);
    try {
      await preview(original, options);
      setAb(original);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Preview failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mt-6 border-t pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold">AI filler cleanup</h2>
        <Button variant="ghost" size="sm" disabled={!canUndo || busy} onClick={undo}>
          <Undo2 className="h-4 w-4" />
          Undo cleanup
        </Button>
      </div>
      {!words.length && (
        <p className="mt-3 rounded-xl bg-muted p-3 text-sm text-muted-foreground">
          Filler cleanup needs word timings from transcription. Upload or record in the Editor first
          — transcription is about 1 credit per 60 seconds (word timing 1–2 credits per 60 seconds).
          Cleanup itself is free and undoable.
        </p>
      )}
      <div className="mt-5 grid gap-6 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold">Shorten long pauses</h3>
          <div className="mt-3 flex justify-between text-sm text-muted-foreground">
            <span>Gaps longer than</span>
            <span>{threshold.toFixed(2)} s</span>
          </div>
          <Slider
            aria-label="Pause threshold"
            className="my-4"
            min={0.4}
            max={2}
            step={0.05}
            value={[threshold]}
            onValueChange={(v) => setThreshold(v[0] ?? 0.7)}
          />
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Shorten to</span>
            <input
              aria-label="Target pause seconds"
              type="number"
              min={0.05}
              max={threshold}
              step={0.05}
              className="w-24 rounded-md border bg-muted px-2 py-1"
              value={target}
              onChange={(e) =>
                setTarget(Math.max(0.05, Math.min(threshold, Number(e.target.value) || 0.35)))
              }
            />
          </div>
          <p className="mt-3 text-sm text-primary">
            {cuts.length} long pauses · {saved.toFixed(2)} s saved
          </p>
          {cuts.length > 0 && (
            <p className="mt-1 max-h-20 overflow-y-auto text-xs text-muted-foreground">
              At {cuts.map((c) => formatRecordTime(c.start)).join(", ")}
            </p>
          )}
          <Button
            className="mt-3"
            variant="outline"
            size="sm"
            disabled={busy || !cuts.length}
            onClick={() => run({ ...options, fillers: [], noise: "off", loudness: null })}
          >
            <Scissors className="h-4 w-4" />
            Shorten pauses
          </Button>
        </div>
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Fillers & retakes · {fillers.length}</h3>
            {fillers.length > 0 && (
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setUnchecked(new Set())}>
                  Select all
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setUnchecked(new Set(fillers.map((f) => f.id)))}
                >
                  None
                </Button>
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {FILLER_CATEGORIES.map((c) => (
              <label key={c.id} className="flex items-center gap-1 text-xs text-muted-foreground">
                <Checkbox
                  aria-label={`Clean up ${c.label}`}
                  checked={categories[c.id] !== false}
                  onCheckedChange={(v) =>
                    setCategories((prev) => ({ ...prev, [c.id]: v === true }))
                  }
                />
                {c.label}
              </label>
            ))}
          </div>
          <div className="mt-3 max-h-40 space-y-2 overflow-y-auto">
            {fillers.map((f) => (
              <label key={f.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  aria-label={`Remove ${f.label} at ${formatRecordTime(f.start)}`}
                  checked={!unchecked.has(f.id)}
                  onCheckedChange={(checked) =>
                    setUnchecked((prev) => {
                      const next = new Set(prev);
                      if (checked) next.delete(f.id);
                      else next.add(f.id);
                      return next;
                    })
                  }
                />
                <span className="font-mono text-xs text-muted-foreground">
                  {formatRecordTime(f.start)}
                </span>
                <span>{f.label}</span>
                <span className="text-xs text-muted-foreground">{f.reason}</span>
              </label>
            ))}
            {!fillers.length && (
              <p className="text-sm text-muted-foreground">
                No fillers or retakes found with these settings.
              </p>
            )}
          </div>
          <Button
            className="mt-3"
            variant="outline"
            size="sm"
            disabled={busy || !selected.length}
            onClick={() => run({ ...options, pauses: false, noise: "off", loudness: null })}
          >
            <Scissors className="h-4 w-4" />
            Remove checked fillers & retakes
          </Button>
        </div>
        <div>
          <h3 className="mb-3 text-sm font-semibold">Noise reduction</h3>
          <div className="flex gap-2">
            {(["off", "light", "strong"] as const).map((value) => (
              <Button
                key={value}
                size="sm"
                variant={noise === value ? "default" : "outline"}
                onClick={() => setNoise(value)}
              >
                {value[0]?.toUpperCase()}
                {value.slice(1)}
              </Button>
            ))}
          </div>
          <Button
            className="mt-3"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => run({ ...options, fillers: [], pauses: false, loudness: null })}
          >
            Apply noise reduction
          </Button>
        </div>
        <div>
          <h3 className="mb-3 text-sm font-semibold">Loudness target</h3>
          <Select value={loudness} onValueChange={setLoudness}>
            <SelectTrigger aria-label="Loudness target">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">Off</SelectItem>
              {Object.entries(LOUDNESS_TARGETS).map(([name, target]) => (
                <SelectItem key={name} value={name}>
                  {name} ({target} LUFS)
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            className="mt-3"
            size="sm"
            variant="outline"
            disabled={busy || loudness === "off"}
            onClick={() => run({ ...options, fillers: [], pauses: false, noise: "off" })}
          >
            Normalize loudness
          </Button>
        </div>
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        <Button
          disabled={busy}
          onClick={() =>
            run({
              fillers: detectFillers(words, categories).flatMap((f) => f.indices),
              pauses: true,
              threshold: 0.7,
              target: 0.35,
              noise: "light",
              loudness: -16,
            })
          }
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          Clean up everything
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => listen(!ab)}>
          <Play className="h-4 w-4" />
          {ab ? "B: Hear cleaned" : "A: Hear original"}
        </Button>
        {busy && (
          <span role="status" className="self-center text-sm text-muted-foreground">
            Processing audio…
          </span>
        )}
      </div>
    </section>
  );
}
