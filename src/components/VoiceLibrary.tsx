import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { AudioLines, Play, Search, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listVoiceLibrary } from "@/lib/studio.functions";
import { elevenSelection, filterVoices, voiceFacets, type LibraryVoice } from "@/lib/voice-library";

export function useVoiceLibrary(signedIn: boolean) {
  const list = useServerFn(listVoiceLibrary);
  return useQuery({
    queryKey: ["voice-library"],
    queryFn: () => list(),
    enabled: signedIn,
    staleTime: 10 * 60 * 1000,
  });
}

export function VoiceLibrary({
  value,
  signedIn,
  disabled,
  onSelect,
  favourites,
  onToggleFavourite,
}: {
  value: string;
  signedIn: boolean;
  disabled?: boolean;
  onSelect: (selection: string, voice: LibraryVoice) => void;
  /** Selection strings starred by the user; star buttons render when set. */
  favourites?: ReadonlySet<string>;
  onToggleFavourite?: (selection: string, voice: LibraryVoice) => void;
}) {
  const lib = useVoiceLibrary(signedIn);
  const [query, setQuery] = useState("");
  const [gender, setGender] = useState("");
  const [accent, setAccent] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [favOnly, setFavOnly] = useState(false);
  const voices = useMemo(() => lib.data?.voices ?? [], [lib.data]);
  const shown = useMemo(() => {
    const base = filterVoices(voices, { query, gender, accent });
    return favOnly && favourites ? base.filter((v) => favourites.has(elevenSelection(v.id))) : base;
  }, [voices, query, gender, accent, favOnly, favourites]);

  if (!signedIn)
    return (
      <p className="text-xs text-muted-foreground">
        Sign in to browse the ElevenLabs voice library.
      </p>
    );
  if (lib.isLoading) return <p className="text-xs text-muted-foreground">Loading voice library…</p>;
  if (!lib.data?.available || !voices.length)
    return (
      <p className="text-xs text-muted-foreground">
        ElevenLabs library unavailable — the 8 stock voices above still work.
      </p>
    );

  return (
    <div className="mt-4">
      <div className="relative">
        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${voices.length} ElevenLabs voices…`}
          className="bg-surface pl-9"
          aria-label="Search voice library"
        />
      </div>
      <div className="mt-2 flex gap-2">
        {(
          [
            ["gender", gender, setGender],
            ["accent", accent, setAccent],
          ] as const
        ).map(([key, val, set]) => (
          <select
            key={key}
            value={val}
            onChange={(e) => set(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-md border bg-surface px-2 text-xs capitalize"
            aria-label={`Filter by ${key}`}
          >
            <option value="">Any {key}</option>
            {voiceFacets(voices, key).map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        ))}
        {favourites && (
          <Button
            size="sm"
            variant={favOnly ? "default" : "outline"}
            className="h-8 shrink-0 rounded-md px-2 text-[11px]"
            aria-pressed={favOnly}
            onClick={() => setFavOnly(!favOnly)}
          >
            <Star className={`h-3.5 w-3.5 ${favOnly ? "fill-current" : ""}`} /> Favourites
          </Button>
        )}
      </div>
      <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto pr-1">
        {shown.slice(0, 60).map((v) => {
          const sel = elevenSelection(v.id);
          const active = value === sel;
          return (
            <div
              key={v.id}
              className={`rounded-xl border p-2.5 ${active ? "border-primary/50 bg-primary/10" : "border-transparent bg-surface"}`}
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelect(sel, v)}
                  className="min-w-0 flex-1 text-left"
                  aria-pressed={active}
                >
                  <span className="block truncate text-xs font-semibold">{v.name}</span>
                  <span className="block truncate text-[10px] capitalize text-muted-foreground">
                    {[v.labels["gender"], v.labels["accent"], v.labels["age"], v.labels["use_case"]]
                      .filter(Boolean)
                      .join(" · ") || v.category}
                  </span>
                </button>
                {onToggleFavourite && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 shrink-0"
                    aria-label={`${favourites?.has(sel) ? "Unfavourite" : "Favourite"} ${v.name}`}
                    aria-pressed={!!favourites?.has(sel)}
                    onClick={() => onToggleFavourite(sel, v)}
                  >
                    <Star
                      className={`h-3.5 w-3.5 ${favourites?.has(sel) ? "fill-primary text-primary" : "text-muted-foreground"}`}
                    />
                  </Button>
                )}
                {v.previewUrl && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 shrink-0"
                    aria-label={`Preview ${v.name}`}
                    onClick={() => setPreviewId(previewId === v.id ? null : v.id)}
                  >
                    <Play className="h-3.5 w-3.5" />
                  </Button>
                )}
                {active && <AudioLines className="h-3.5 w-3.5 shrink-0 text-primary" />}
              </div>
              {previewId === v.id && v.previewUrl && (
                <audio controls autoPlay src={v.previewUrl} className="mt-2 h-8 w-full" aria-label={`Preview of ${v.name}`} />
              )}
            </div>
          );
        })}
        {!shown.length && <p className="p-2 text-xs text-muted-foreground">No voices match.</p>}
      </div>
      {shown.length > 60 && (
        <p className="mt-1 text-[10px] text-muted-foreground">
          Showing 60 of {shown.length} — refine your search.
        </p>
      )}
    </div>
  );
}
