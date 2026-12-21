import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Pause, Play, Plus, Save, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { download } from "@/lib/media-client";
import { saveSound } from "@/lib/library";
import {
  SOUND_CATEGORIES,
  renderSoundWav,
  searchSounds,
  soundFileName,
  type BuiltInSound,
  type SoundCategory,
} from "@/lib/sounds";

/**
 * Built-in sounds & music beds: procedurally rendered in the browser,
 * free, no credits and no AI generation claims. Preview, download, save
 * to My Library, or (in Timeline) add at the playhead.
 */
export function SoundsPanel({
  signedIn,
  projectSeconds,
  onAdd,
}: {
  signedIn: boolean;
  /** Timeline project length, for "fit project" music beds. */
  projectSeconds?: number;
  onAdd?: (sound: BuiltInSound, blob: Blob, seconds: number) => Promise<void> | void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<SoundCategory | "All">("All");
  const [bedLength, setBedLength] = useState<"fit" | "15" | "30" | "60">("fit");
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlCache = useRef(new Map<string, string>());

  const sounds = useMemo(() => searchSounds(query, category), [query, category]);

  useEffect(
    () => () => {
      audioRef.current?.pause();
      for (const url of urlCache.current.values()) URL.revokeObjectURL(url);
    },
    [],
  );

  const secondsFor = (sound: BuiltInSound) => {
    if (!sound.loopable) return sound.seconds;
    if (bedLength === "fit")
      return Math.max(4, Math.min(300, Math.ceil(projectSeconds || sound.seconds)));
    return Number(bedLength);
  };

  function blobFor(sound: BuiltInSound, seconds: number) {
    return renderSoundWav(sound.id, sound.loopable ? seconds : undefined);
  }

  function preview(sound: BuiltInSound) {
    if (playingId === sound.id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    let url = urlCache.current.get(sound.id);
    if (!url) {
      url = URL.createObjectURL(renderSoundWav(sound.id));
      urlCache.current.set(sound.id, url);
    }
    const el = new Audio(url);
    el.onended = () => setPlayingId(null);
    audioRef.current = el;
    setPlayingId(sound.id);
    void el.play().catch(() => {
      setPlayingId(null);
      toast.error("Couldn't play that preview.");
    });
  }

  async function act(sound: BuiltInSound, action: "add" | "save" | "download") {
    const seconds = secondsFor(sound);
    setBusyId(`${sound.id}:${action}`);
    try {
      // Let the busy state paint before the (fast) synchronous render.
      await new Promise((r) => setTimeout(r, 10));
      const blob = blobFor(sound, seconds);
      if (action === "download") {
        const url = URL.createObjectURL(blob);
        download(url, soundFileName(sound, seconds));
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } else if (action === "save") {
        if (!signedIn) {
          toast.error("Sign in to save sounds to My Library.");
          return;
        }
        await saveSound(blob, `${sound.name} (built-in sound, free)`);
        toast.success(`${sound.name} saved to My Library.`);
      } else if (onAdd) {
        await onAdd(sound, blob, seconds);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work — try again.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <section aria-label="Built-in sounds and music beds" className="rounded-2xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-sm font-semibold">Sounds &amp; music beds</h2>
        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
          BUILT-IN · FREE · NO CREDITS
        </span>
        <p className="w-full text-[11px] text-muted-foreground">
          Built-in sounds rendered in your browser — royalty-free to use in your projects. Music
          beds loop seamlessly and sit on the Music track, ducking under voice; effects sit on their
          own Effects track at the playhead, layered over the bed.
        </p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="relative min-w-44 flex-1">
          <Search className="pointer-events-none absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            aria-label="Search sounds"
            placeholder="Search whoosh, piano, rain…"
            className="pl-7"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Sound category">
          {(["All", ...SOUND_CATEGORIES] as const).map((c) => (
            <Button
              key={c}
              size="sm"
              variant={category === c ? "default" : "outline"}
              className="h-7 px-2 text-[11px]"
              onClick={() => setCategory(c)}
            >
              {c}
            </Button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 text-[11px]">
          Bed length
          <select
            aria-label="Music bed length"
            className="h-7 rounded-md border bg-background px-1.5 text-[11px]"
            value={bedLength}
            onChange={(e) => setBedLength(e.target.value as typeof bedLength)}
          >
            <option value="fit">Fit project</option>
            <option value="15">15s</option>
            <option value="30">30s</option>
            <option value="60">60s</option>
          </select>
        </label>
      </div>
      {sounds.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No built-in sounds match that search.</p>
      ) : (
        <ul className="mt-3 grid max-h-80 gap-1.5 overflow-y-auto sm:grid-cols-2">
          {sounds.map((sound) => (
            <li key={sound.id} className="rounded-lg border px-2 py-1.5">
              <div className="flex items-center gap-2">
                <Button
                  size="icon"
                  variant="outline"
                  className="h-7 w-7 shrink-0"
                  aria-label={`${playingId === sound.id ? "Stop" : "Preview"} ${sound.name}`}
                  onClick={() => preview(sound)}
                >
                  {playingId === sound.id ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                </Button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {sound.name}{" "}
                    <span className="text-[10px] font-normal text-muted-foreground">
                      {sound.category} ·{" "}
                      {sound.loopable ? `${sound.seconds}s loop` : `${sound.seconds}s`}
                    </span>
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">{sound.description}</p>
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1 pl-9">
                {onAdd && (
                  <Button
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    disabled={!!busyId}
                    onClick={() => void act(sound, "add")}
                  >
                    {busyId === `${sound.id}:add` ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Plus className="h-3 w-3" />
                    )}
                    Add at playhead
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px]"
                  disabled={!!busyId}
                  onClick={() => void act(sound, "save")}
                >
                  {busyId === `${sound.id}:save` ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Save className="h-3 w-3" />
                  )}
                  Save to Library
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px]"
                  disabled={!!busyId}
                  onClick={() => void act(sound, "download")}
                >
                  <Download className="h-3 w-3" /> WAV
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
