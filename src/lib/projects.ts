/**
 * Projects hub aggregation — pure logic, no I/O.
 *
 * The hub is a read-only view over data that already exists: timeline
 * projects and personal templates ride `video_drafts` marker rows
 * (`__timeline__` / `__template__`), the pronunciation settings row
 * (`__pronunciation__`) and ordinary video drafts must never surface as
 * projects, scripts/clips are their own tables, and built-in templates
 * come from `templates.ts`. Nothing here invents counts or dates.
 */

export type ProjectKind = "timeline" | "script" | "clip" | "template";

export type ProjectItem = {
  /** Stable unique key: `${kind}:${id}`. */
  key: string;
  kind: ProjectKind;
  id: string;
  title: string;
  /** Secondary line: caption look, char count, voice label, template studio… */
  detail: string;
  /** Searchable body text (script content, clip text, template tagline). */
  body: string;
  /** ISO timestamp of last update/creation; "" for built-in templates. */
  updatedAt: string;
  /** Built-in templates have no account row and can't be renamed/deleted. */
  builtin?: boolean;
};

export const PROJECT_MARKERS = {
  timeline: "__timeline__",
  template: "__template__",
  pronunciation: "__pronunciation__",
  share: "__share__",
  apikeys: "__apikeys__",
  voicefavs: "__voicefavs__",
  scriptversions: "__scriptversions__",
} as const;

/** Marker rows that are internal settings, never projects. */
export function isInternalDraftLook(look: string | null | undefined): boolean {
  return (
    look === PROJECT_MARKERS.pronunciation ||
    look === PROJECT_MARKERS.share ||
    look === PROJECT_MARKERS.apikeys ||
    look === PROJECT_MARKERS.voicefavs ||
    look === PROJECT_MARKERS.scriptversions
  );
}

export type DraftRowLike = {
  id: string;
  title: string;
  look: string | null;
  updated_at: string;
  /** Parsed timeline facts, when the caller read the scenes payload. */
  captionLookLabel?: string | undefined;
  clipCount?: number | undefined;
  durationSeconds?: number | undefined;
};

/**
 * Split video_drafts rows into hub items. Only `__timeline__` rows become
 * timeline projects and only `__template__` rows become personal
 * templates; pronunciation settings and plain video drafts are excluded.
 */
export function draftItems(rows: DraftRowLike[]): ProjectItem[] {
  const items: ProjectItem[] = [];
  for (const row of rows) {
    if (row.look === PROJECT_MARKERS.timeline) {
      const bits = [
        row.captionLookLabel ? `${row.captionLookLabel} captions` : "",
        row.clipCount != null ? `${row.clipCount} clip${row.clipCount === 1 ? "" : "s"}` : "",
        row.durationSeconds != null && row.durationSeconds > 0
          ? formatDuration(row.durationSeconds)
          : "",
      ].filter(Boolean);
      items.push({
        key: `timeline:${row.id}`,
        kind: "timeline",
        id: row.id,
        title: row.title.trim() || "Untitled timeline",
        detail: bits.join(" · ") || "Timeline project",
        body: "",
        updatedAt: row.updated_at,
      });
    } else if (row.look === PROJECT_MARKERS.template) {
      items.push({
        key: `template:${row.id}`,
        kind: "template",
        id: row.id,
        title: row.title.trim() || "My template",
        detail: "Your template",
        body: "",
        updatedAt: row.updated_at,
      });
    }
    // __pronunciation__/__share__ settings and ordinary video drafts: not projects.
  }
  return items;
}

export type ScriptRowLike = {
  id: string;
  title: string;
  content: string;
  updated_at: string;
};

export function scriptItems(rows: ScriptRowLike[]): ProjectItem[] {
  return rows.map((row) => ({
    key: `script:${row.id}`,
    kind: "script" as const,
    id: row.id,
    title: row.title.trim() || "Untitled script",
    detail: `${row.content.length.toLocaleString()} characters`,
    body: row.content,
    updatedAt: row.updated_at,
  }));
}

export type ClipRowLike = {
  id: string;
  voice: string;
  text: string;
  created_at: string;
};

export function clipItems(rows: ClipRowLike[]): ProjectItem[] {
  return rows.map((row) => ({
    key: `clip:${row.id}`,
    kind: "clip" as const,
    id: row.id,
    // The voice column carries the human label ("Dubbed · French · Kore
    // (AI-generated)", "Enhanced · Podcast", chapter titles…).
    title: row.voice.trim() || "Voice clip",
    detail: row.text.trim().slice(0, 90),
    body: row.text,
    updatedAt: row.created_at,
  }));
}

export type BuiltinTemplateLike = {
  id: string;
  title: string;
  tagline: string;
  studioLabel: string;
  aspect: string;
  sampleCredits: number;
};

export function builtinTemplateItems(defs: BuiltinTemplateLike[]): ProjectItem[] {
  return defs.map((def) => ({
    key: `template:builtin:${def.id}`,
    kind: "template" as const,
    id: def.id,
    title: def.title,
    detail: `${def.studioLabel} · ${def.aspect} · sample ≈ ${def.sampleCredits} credit${def.sampleCredits === 1 ? "" : "s"}`,
    body: def.tagline,
    updatedAt: "",
    builtin: true,
  }));
}

export type ProjectFilter = "all" | ProjectKind;
export type ProjectSort = "recent" | "name";

export const PROJECT_FILTERS: { id: ProjectFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "timeline", label: "Timelines" },
  { id: "script", label: "Scripts" },
  { id: "clip", label: "Clips" },
  { id: "template", label: "Templates" },
];

export function matchesProjectSearch(item: ProjectItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return q
    .split(/\s+/)
    .every((word) => `${item.title} ${item.detail} ${item.body}`.toLowerCase().includes(word));
}

export function filterProjects(
  items: ProjectItem[],
  filter: ProjectFilter,
  query: string,
): ProjectItem[] {
  return items.filter(
    (item) => (filter === "all" || item.kind === filter) && matchesProjectSearch(item, query),
  );
}

export function sortProjects(items: ProjectItem[], sort: ProjectSort): ProjectItem[] {
  const copy = [...items];
  if (sort === "name") {
    copy.sort(
      (a, b) =>
        a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  } else {
    // Recent first; dateless built-in templates sink to the end.
    copy.sort(
      (a, b) =>
        (b.updatedAt || "").localeCompare(a.updatedAt || "") ||
        a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
    );
  }
  return copy;
}

/** Recent-activity feed: dated items only, newest first. */
export function recentActivity(items: ProjectItem[], limit = 8): ProjectItem[] {
  return sortProjects(
    items.filter((item) => item.updatedAt),
    "recent",
  ).slice(0, limit);
}

export type ProjectStats = {
  timelines: number;
  scripts: number;
  clips: number;
  templates: number;
  /** Account-owned items (built-in templates excluded). */
  total: number;
};

export function projectStats(items: ProjectItem[]): ProjectStats {
  const stats: ProjectStats = { timelines: 0, scripts: 0, clips: 0, templates: 0, total: 0 };
  for (const item of items) {
    if (item.kind === "timeline") stats.timelines += 1;
    else if (item.kind === "script") stats.scripts += 1;
    else if (item.kind === "clip") stats.clips += 1;
    else stats.templates += 1;
    if (!item.builtin) stats.total += 1;
  }
  return stats;
}

/**
 * Where an item's primary action goes. Templates instantiate in place
 * (session handoff), clips play in place — both return null here.
 */
export function projectTarget(
  item: ProjectItem,
):
  | { to: "/timeline"; search: { draft: string } }
  | { to: "/voice"; search: { script: string } }
  | null {
  if (item.kind === "timeline") return { to: "/timeline", search: { draft: item.id } };
  if (item.kind === "script") return { to: "/voice", search: { script: item.id } };
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validate a ?draft= deep-link value before it reaches the studio. */
export function validDraftId(value: unknown): string | undefined {
  return typeof value === "string" && UUID_RE.test(value) ? value : undefined;
}

export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** "just now" / "5m ago" / "3h ago" / "2d ago" / a date for older items. */
export function relativeTime(iso: string, now = Date.now()): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const diff = Math.max(0, now - then);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}
