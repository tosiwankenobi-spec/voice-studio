import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  STUDIO_TOOLS,
  TOOL_CATEGORIES,
  orderWithFavourites,
  parseToolIds,
  recordRecent,
  searchTools,
  toggleFavourite,
  toolById,
  type StudioTool,
  type ToolCategory,
} from "@/lib/tool-finder";

const FAV_KEY = "vocalis:tool-finder:favourites";
const RECENT_KEY = "vocalis:tool-finder:recents";

function loadIds(key: string): string[] {
  try {
    return parseToolIds(localStorage.getItem(key));
  } catch {
    return [];
  }
}
function saveIds(key: string, ids: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Private mode etc. — finder still works for the session.
  }
}

/**
 * Sticky index for the Studio Sound page: search by name or everyday
 * words ("hum", "fan noise"), category chips, favourites and recents
 * (this browser only), jump-to-panel with highlight. Press / to search.
 */
export function ToolFinder({
  onJump,
  onExpandAll,
  onCollapseAll,
}: {
  onJump: (id: string) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ToolCategory | "All">("All");
  const [favourites, setFavourites] = useState<string[]>([]);
  const [recents, setRecents] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setFavourites(loadIds(FAV_KEY));
    setRecents(loadIds(RECENT_KEY));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable) {
        return;
      }
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const results = useMemo(
    () => orderWithFavourites(searchTools(query, category), favourites),
    [query, category, favourites],
  );
  const filtering = query.trim() !== "" || category !== "All";

  const jump = (id: string) => {
    const next = recordRecent(recents, id);
    setRecents(next);
    saveIds(RECENT_KEY, next);
    onJump(id);
  };
  const star = (id: string) => {
    const next = toggleFavourite(favourites, id);
    setFavourites(next);
    saveIds(FAV_KEY, next);
  };

  const chip = (tool: StudioTool) => {
    const fav = favourites.includes(tool.id);
    return (
      <span
        key={tool.id}
        className="inline-flex items-center gap-0.5 rounded-full border bg-background py-0.5 pl-2.5 pr-1 text-xs"
      >
        <button
          type="button"
          className="font-medium hover:text-primary"
          title={`${tool.blurb} · ${tool.category}`}
          onClick={() => jump(tool.id)}
        >
          {tool.name}
        </button>
        <button
          type="button"
          aria-label={fav ? `Unfavourite ${tool.name}` : `Favourite ${tool.name}`}
          aria-pressed={fav}
          className="rounded-full p-1 hover:bg-muted"
          onClick={() => star(tool.id)}
        >
          <Star
            className={`h-3.5 w-3.5 ${fav ? "fill-primary text-primary" : "text-muted-foreground"}`}
          />
        </button>
      </span>
    );
  };

  const row = (label: string, ids: string[]) => {
    const tools = ids.map(toolById).filter((t): t is StudioTool => !!t);
    if (!tools.length) return null;
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        {tools.map(chip)}
      </div>
    );
  };

  return (
    <section
      aria-label="Find a Studio Sound tool"
      className="sticky top-16 z-30 rounded-2xl border bg-card/95 p-4 shadow-panel backdrop-blur lg:top-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 font-display text-base font-bold">
          <Search className="h-4 w-4 text-primary" /> Find a tool
        </h2>
        <span className="text-xs text-muted-foreground">
          {STUDIO_TOOLS.length} tools on this page ({STUDIO_TOOLS.length - 1} free + 1 paid AI) ·
          press / to search
        </span>
        <span className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" onClick={onExpandAll}>
            <ChevronDown className="mr-1 h-4 w-4" /> Expand all
          </Button>
          <Button size="sm" variant="ghost" onClick={onCollapseAll}>
            <ChevronUp className="mr-1 h-4 w-4" /> Collapse all
          </Button>
        </span>
      </div>
      <input
        ref={searchRef}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Try hum, fan noise, ringtone, karaoke…"
        aria-label="Search Studio Sound tools"
        className="mt-3 w-full rounded-xl border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
      />
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Tool categories">
        {(["All", ...TOOL_CATEGORIES] as const).map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
              category === c ? "border-primary bg-primary/10" : "hover:bg-muted"
            }`}
          >
            {c}
          </button>
        ))}
      </div>
      <div className="mt-3 space-y-2">
        {!filtering && row("Favourites", favourites)}
        {!filtering && row("Recently used", recents)}
        {results.length ? (
          <div className="flex flex-wrap gap-1.5">{results.map(chip)}</div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No tool matches “{query}”{category !== "All" ? ` in ${category}` : ""}. Try a plainer
            word — hum, pauses, louder, convert.
          </p>
        )}
      </div>
    </section>
  );
}
