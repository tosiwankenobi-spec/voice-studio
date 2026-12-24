/**
 * Home workspace search — pure logic, no I/O.
 *
 * The home search box used to filter only the 5 recent items already on
 * screen, so older scripts/clips/projects were unfindable from home.
 * Now the route loads ALL of the signed-in user's saved work (paged past
 * the 1,000-row cap) once they start typing, and this module matches
 * every query word against title, studio label and body text.
 */

export type HomeWorkItem = {
  id: string;
  title: string;
  studio: string;
  /** Searchable body: script content, clip text, media prompt… */
  body: string;
  date: string;
  to: "/timeline" | "/voice" | "/library" | "/projects";
  search?: { draft: string } | { script: string };
};

export type HomeWorkRows = {
  scripts: { id: string; title: string; content: string; updated_at: string }[];
  clips: { id: string; text: string; voice: string; created_at: string }[];
  media: { id: string; prompt: string; kind: string; created_at: string }[];
  timelines: { id: string; title: string; updated_at: string }[];
  templates: { id: string; title: string; updated_at: string }[];
  ads: { id: string; product: unknown; updated_at: string }[];
};

/** Flatten every saved-work table into one searchable list, newest first. */
export function homeWorkItems(rows: HomeWorkRows): HomeWorkItem[] {
  return [
    ...rows.timelines.map((x) => ({
      id: `t-${x.id}`,
      title: x.title.trim() || "Untitled timeline",
      studio: "Timeline project",
      body: "",
      date: x.updated_at,
      to: "/timeline" as const,
      search: { draft: x.id },
    })),
    ...rows.scripts.map((x) => ({
      id: `s-${x.id}`,
      title: x.title.trim() || "Untitled script",
      studio: "Script · Voice",
      body: x.content,
      date: x.updated_at,
      to: "/voice" as const,
      search: { script: x.id },
    })),
    ...rows.clips.map((x) => ({
      id: `c-${x.id}`,
      title: x.text.slice(0, 70) || "Voice clip",
      studio: x.voice || "Voice clip",
      body: x.text,
      date: x.created_at,
      to: "/library" as const,
    })),
    ...rows.media.map((x) => ({
      id: `m-${x.id}`,
      title: x.prompt || `Saved ${x.kind}`,
      studio: x.kind === "video" ? "Video" : "Image",
      body: x.prompt,
      date: x.created_at,
      to: "/library" as const,
    })),
    ...rows.templates.map((x) => ({
      id: `p-${x.id}`,
      title: x.title.trim() || "My template",
      studio: "Template · Projects",
      body: "",
      date: x.updated_at,
      to: "/projects" as const,
    })),
    ...rows.ads.map((x) => {
      const title = (x.product as { title?: string } | null)?.title || "Product ad";
      return {
        id: `a-${x.id}`,
        title,
        studio: "Product Ad",
        body: title,
        date: x.updated_at,
        to: "/library" as const,
      };
    }),
  ].sort((a, b) => b.date.localeCompare(a.date));
}

/** Every query word must appear in title, studio or body (case-insensitive). */
export function searchHomeWork(items: readonly HomeWorkItem[], query: string): HomeWorkItem[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return items.filter((item) => {
    const haystack = `${item.title} ${item.studio} ${item.body}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
