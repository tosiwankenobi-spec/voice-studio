import { useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AudioLines,
  Clapperboard,
  FileText,
  FolderOpen,
  LayoutTemplate,
  Loader2,
  Pencil,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DeliverMedia } from "@/components/DeliverMedia";
import { ShareClip } from "@/components/ShareClip";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useMonthUsage } from "@/hooks/useMonthUsage";
import { creditsLeft } from "@/lib/costs";
import { CAPTION_LOOKS } from "@/lib/caption-style";
import { parseTimelineDraftScenes } from "@/lib/timeline-media";
import { projectDuration } from "@/lib/timeline";
import { deletePersonalTemplate } from "@/lib/template-store";
import {
  TEMPLATES,
  buildTemplateSetup,
  parsePersonalTemplate,
  personalTemplateSetup,
  templateEstimate,
  templateSetupKey,
  type TemplateSetup,
} from "@/lib/templates";
import {
  PROJECT_FILTERS,
  builtinTemplateItems,
  clipItems,
  draftItems,
  filterProjects,
  projectStats,
  projectTarget,
  recentActivity,
  relativeTime,
  scriptItems,
  sortProjects,
  type ProjectFilter,
  type ProjectItem,
  type ProjectKind,
  type ProjectSort,
} from "@/lib/projects";

const STUDIO_ROUTE = { timeline: "/timeline", batch: "/batch", dialogue: "/dialogue" } as const;
const STUDIO_LABEL = { timeline: "Timeline", batch: "Batch Studio", dialogue: "Multi-voice" };

type HubData = {
  items: ProjectItem[];
  clipFiles: Map<string, { path: string; url: string }>;
  templateSetups: Map<string, TemplateSetup>;
  dictionaryCount: number | null;
  failedSources: string[];
};

async function loadHub(userId: string): Promise<HubData> {
  const [drafts, scripts, clips, dictionary] = await Promise.allSettled([
    supabase
      .from("video_drafts")
      .select("id,title,look,updated_at,scenes")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false }),
    supabase
      .from("scripts")
      .select("id,title,content,updated_at")
      .order("updated_at", { ascending: false }),
    supabase
      .from("clips")
      .select("id,voice,text,storage_path,created_at")
      .order("created_at", { ascending: false }),
    supabase.from("pronunciations").select("id", { count: "exact", head: true }),
  ]);

  const failedSources: string[] = [];
  const items: ProjectItem[] = [];
  const clipFiles = new Map<string, { path: string; url: string }>();
  const templateSetups = new Map<string, TemplateSetup>();

  if (drafts.status === "fulfilled" && !drafts.value.error) {
    const rows = drafts.value.data ?? [];
    items.push(
      ...draftItems(
        rows.map((row) => {
          if (row.look !== "__timeline__") return row;
          const project = parseTimelineDraftScenes(row.scenes);
          return {
            ...row,
            captionLookLabel: project
              ? CAPTION_LOOKS.find((l) => l.id === project.captionLook.look)?.label
              : undefined,
            clipCount: project?.clips.length,
            durationSeconds: project ? projectDuration(project) : undefined,
          };
        }),
      ),
    );
    for (const row of rows) {
      if (row.look !== "__template__") continue;
      const template = parsePersonalTemplate(
        Array.isArray(row.scenes) ? row.scenes[0] : row.scenes,
      );
      if (template) templateSetups.set(`template:${row.id}`, personalTemplateSetup(template));
    }
  } else failedSources.push("timeline projects and templates");

  if (scripts.status === "fulfilled" && !scripts.value.error) {
    items.push(...scriptItems(scripts.value.data ?? []));
  } else failedSources.push("scripts");

  if (clips.status === "fulfilled" && !clips.value.error) {
    const rows = clips.value.data ?? [];
    items.push(...clipItems(rows));
    const paths = rows.map((r) => r.storage_path);
    const signed = paths.length
      ? await supabase.storage.from("clips").createSignedUrls(paths, 3600)
      : { data: [] };
    const urls = new Map((signed.data ?? []).map((x) => [x.path, x.signedUrl]));
    for (const row of rows) {
      clipFiles.set(`clip:${row.id}`, {
        path: row.storage_path,
        url: urls.get(row.storage_path) ?? "",
      });
    }
  } else failedSources.push("voice clips");

  let dictionaryCount: number | null = null;
  if (dictionary.status === "fulfilled" && !dictionary.value.error) {
    dictionaryCount = dictionary.value.count ?? 0;
  } else failedSources.push("pronunciation dictionary");

  items.push(
    ...builtinTemplateItems(
      TEMPLATES.map((def) => ({
        id: def.id,
        title: def.title,
        tagline: def.tagline,
        studioLabel: STUDIO_LABEL[def.studio],
        aspect: def.aspect,
        sampleCredits: templateEstimate(def).credits,
      })),
    ),
  );
  for (const def of TEMPLATES) {
    const setup = buildTemplateSetup(def.id, () => crypto.randomUUID());
    if (setup) templateSetups.set(`template:builtin:${def.id}`, setup);
  }

  return { items, clipFiles, templateSetups, dictionaryCount, failedSources };
}

const KIND_META: Record<
  ProjectKind,
  { label: string; icon: typeof Clapperboard; empty: string; action: { label: string; to: string } }
> = {
  timeline: {
    label: "Timeline projects",
    icon: Clapperboard,
    empty:
      "No timeline projects yet. Layer video, voice, music and captions, then save — it lands here.",
    action: { label: "New timeline", to: "/timeline" },
  },
  script: {
    label: "Scripts",
    icon: FileText,
    empty: "No saved scripts yet. Write one in the Voice studio and save it.",
    action: { label: "Write a script", to: "/voice" },
  },
  clip: {
    label: "Voice clips",
    icon: AudioLines,
    empty: "No voice clips yet. Generate a take, a dub or a batch chapter and it appears here.",
    action: { label: "Batch an audiobook", to: "/batch" },
  },
  template: {
    label: "Templates",
    icon: LayoutTemplate,
    empty: "Start from a built-in template — setup is free, generation waits for your approval.",
    action: { label: "Browse templates", to: "/templates" },
  },
};

export function ProjectsHub() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const usage = useMonthUsage();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ProjectFilter>("all");
  const [sort, setSort] = useState<ProjectSort>("recent");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [pendingDelete, setPendingDelete] = useState<ProjectItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const hub = useQuery({
    queryKey: ["projects-hub", user?.id],
    queryFn: () => loadHub(user!.id),
    enabled: !!user,
  });

  const items = useMemo(() => hub.data?.items ?? [], [hub.data]);
  const stats = useMemo(() => projectStats(items), [items]);
  const visible = useMemo(
    () => sortProjects(filterProjects(items, filter, query), sort),
    [items, filter, query, sort],
  );
  const recent = useMemo(() => recentActivity(items, 6), [items]);
  const browsing = filter === "all" && !query.trim();
  const credits = usage.summary != null ? creditsLeft(usage.summary.total, usage.allowance) : null;

  function startTemplate(item: ProjectItem) {
    if (!user) return;
    const setup = hub.data?.templateSetups.get(item.key);
    if (!setup) {
      toast.error("That template couldn't be read. Try the Templates page.");
      return;
    }
    sessionStorage.setItem(templateSetupKey(user.id), JSON.stringify(setup));
    void navigate({ to: STUDIO_ROUTE[setup.kind] });
  }

  async function saveRename(item: ProjectItem) {
    const title = renameText.trim().slice(0, 80);
    if (!title || !user) return;
    const table = item.kind === "script" ? "scripts" : "video_drafts";
    const { error } = await supabase
      .from(table)
      .update({ title })
      .eq("id", item.id)
      .eq("user_id", user.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    setRenaming(null);
    toast.success(`Renamed to “${title}”.`);
    void qc.invalidateQueries({ queryKey: ["projects-hub", user.id] });
  }

  async function remove(item: ProjectItem) {
    if (!user) return;
    setDeleting(true);
    try {
      if (item.kind === "script") {
        const { error } = await supabase.from("scripts").delete().eq("id", item.id);
        if (error) throw error;
      } else if (item.kind === "clip") {
        const file = hub.data?.clipFiles.get(item.key);
        if (file) await supabase.storage.from("clips").remove([file.path]);
        const { error } = await supabase.from("clips").delete().eq("id", item.id);
        if (error) throw error;
      } else if (item.kind === "template" && !item.builtin) {
        await deletePersonalTemplate(item.id);
      }
      setPendingDelete(null);
      toast.success(`Deleted “${item.title}”.`);
      void qc.invalidateQueries({ queryKey: ["projects-hub", user.id] });
      void qc.invalidateQueries({ queryKey: ["library"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't delete that. Try again.");
    } finally {
      setDeleting(false);
    }
  }

  if (hub.isLoading) {
    return (
      <p className="mt-10 flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin text-primary" /> Gathering your projects…
      </p>
    );
  }

  const statCards = [
    {
      label: "Credits left",
      value: credits != null ? credits.toLocaleString() : "—",
      hint: usage.summary ? `of ${usage.allowance.toLocaleString()}` : "loading…",
      to: "/usage" as const,
    },
    {
      label: "Timeline projects",
      value: String(stats.timelines),
      hint: "saved drafts",
      to: "/timeline" as const,
    },
    {
      label: "Scripts",
      value: String(stats.scripts),
      hint: "in Voice studio",
      to: "/voice" as const,
    },
    {
      label: "Voice clips",
      value: String(stats.clips),
      hint: "in My Library",
      to: "/library" as const,
    },
    {
      label: "Dictionary entries",
      value: hub.data?.dictionaryCount != null ? String(hub.data.dictionaryCount) : "—",
      hint: "pronunciations taught",
      to: "/pronunciation" as const,
    },
  ];

  return (
    <div>
      <section
        aria-label="Your Vocalis at a glance"
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5"
      >
        {statCards.map((card) => (
          <Link
            key={card.label}
            to={card.to}
            {...(card.to === "/pronunciation" ? { search: { term: "" } } : {})}
            className="studio-panel min-w-0 p-4 transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/35"
          >
            <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
              {card.label}
            </p>
            <p className="mt-1 font-display text-3xl font-bold">{card.value}</p>
            <p className="text-xs text-muted-foreground">{card.hint}</p>
          </Link>
        ))}
      </section>

      {hub.data && hub.data.failedSources.length > 0 && (
        <p className="mt-4 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm">
          Couldn't load {hub.data.failedSources.join(", ")} just now — everything else is here.{" "}
          <button
            type="button"
            className="font-semibold text-primary hover:underline"
            onClick={() => void hub.refetch()}
          >
            Try again
          </button>
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <label className="relative min-w-0 flex-1 sm:max-w-sm">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Search projects"
            placeholder="Search titles and text — try “French”"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter projects">
          {PROJECT_FILTERS.map((f) => (
            <Button
              key={f.id}
              size="sm"
              variant={filter === f.id ? "default" : "outline"}
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </Button>
          ))}
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setSort(sort === "recent" ? "name" : "recent")}
          aria-label={`Sorted by ${sort === "recent" ? "most recent" : "name"} — tap to change`}
        >
          Sort: {sort === "recent" ? "Recent" : "Name"}
        </Button>
      </div>

      {browsing && recent.length > 0 && (
        <section aria-label="Recent activity" className="mt-8">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold">
            <Sparkles className="h-4 w-4 text-primary" /> Recent activity
          </h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {recent.map((item) => (
              <ItemCard key={item.key} item={item} compact {...cardProps(item)} />
            ))}
          </div>
        </section>
      )}

      {visible.length === 0 && (
        <div className="py-14 text-center">
          <FolderOpen className="mx-auto h-8 w-8 text-muted-foreground" />
          <h2 className="mt-4 font-display text-xl">
            {query ? "No matching projects" : "Nothing here yet"}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            {query
              ? "Try another search, or clear the filter."
              : "Your timelines, scripts, clips and templates will gather here."}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {query ? (
              <Button variant="outline" onClick={() => setQuery("")}>
                Clear search
              </Button>
            ) : (
              <>
                <Button asChild>
                  <Link to="/timeline">
                    <Plus className="h-4 w-4" />
                    New timeline
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link to="/voice">Write a script</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link to="/batch">Batch an audiobook</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link to="/templates">Use a template</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {(Object.keys(KIND_META) as ProjectKind[])
        .filter((kind) => filter === "all" || filter === kind)
        .map((kind) => {
          const group = visible.filter((i) => i.kind === kind);
          if (!group.length && query) return null;
          const meta = KIND_META[kind];
          const Icon = meta.icon;
          return (
            <section key={kind} aria-label={meta.label} className="mt-10">
              <h2 className="flex items-center gap-2 font-display text-lg font-bold">
                <Icon className="h-4 w-4 text-primary" /> {meta.label}
                <span className="text-sm font-normal text-muted-foreground">({group.length})</span>
              </h2>
              {group.length === 0 ? (
                <div className="studio-panel mt-3 flex flex-wrap items-center justify-between gap-3 p-5">
                  <p className="max-w-xl text-sm text-muted-foreground">{meta.empty}</p>
                  <Button asChild size="sm" variant="outline">
                    <Link to={meta.action.to}>{meta.action.label}</Link>
                  </Button>
                </div>
              ) : (
                <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {group.map((item) => (
                    <ItemCard key={item.key} item={item} {...cardProps(item)} />
                  ))}
                </div>
              )}
            </section>
          );
        })}

      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={`Delete “${pendingDelete?.title ?? ""}”?`}
        description="This removes it from your account. This can't be undone."
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={() => pendingDelete && void remove(pendingDelete)}
      />
    </div>
  );

  function cardProps(item: ProjectItem) {
    return {
      clipFile: hub.data?.clipFiles.get(item.key),
      renaming: renaming === item.key,
      renameText,
      onRenameStart: () => {
        setRenaming(item.key);
        setRenameText(item.title);
      },
      onRenameText: setRenameText,
      onRenameSave: () => void saveRename(item),
      onRenameCancel: () => setRenaming(null),
      onDelete: () => setPendingDelete(item),
      onStartTemplate: () => startTemplate(item),
    };
  }
}

function ItemCard({
  item,
  compact = false,
  clipFile,
  renaming,
  renameText,
  onRenameStart,
  onRenameText,
  onRenameSave,
  onRenameCancel,
  onDelete,
  onStartTemplate,
}: {
  item: ProjectItem;
  compact?: boolean;
  clipFile?: { path: string; url: string } | undefined;
  renaming: boolean;
  renameText: string;
  onRenameStart: () => void;
  onRenameText: (value: string) => void;
  onRenameSave: () => void;
  onRenameCancel: () => void;
  onDelete: () => void;
  onStartTemplate: () => void;
}) {
  const meta = KIND_META[item.kind];
  const Icon = meta.icon;
  const target = projectTarget(item);
  const canRename = item.kind === "timeline" || item.kind === "script";
  const canDelete = item.kind !== "timeline" && !item.builtin;
  const actionLabel =
    item.kind === "timeline"
      ? "Resume"
      : item.kind === "script"
        ? "Open in Voice"
        : item.kind === "template"
          ? "Start"
          : null;

  return (
    <article className="studio-panel flex min-w-0 flex-col p-4 transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/35">
      <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-widest text-primary">
        <Icon className="h-3.5 w-3.5" aria-hidden />
        {meta.label.replace(/s$/, "")}
        {item.builtin && <span className="text-muted-foreground">· built-in</span>}
        {item.updatedAt && (
          <span className="ml-auto font-normal normal-case tracking-normal text-muted-foreground">
            {relativeTime(item.updatedAt)}
          </span>
        )}
      </div>
      {renaming ? (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onRenameSave();
          }}
        >
          <Input
            aria-label="New name"
            value={renameText}
            maxLength={80}
            autoFocus
            onChange={(e) => onRenameText(e.target.value)}
          />
          <Button type="submit" size="sm" disabled={!renameText.trim()}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onRenameCancel}>
            Cancel
          </Button>
        </form>
      ) : (
        <h3 className="mt-1.5 break-words font-display text-base font-bold leading-snug">
          {item.title}
        </h3>
      )}
      {item.detail && (
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{item.detail}</p>
      )}
      {!compact && item.kind === "clip" && clipFile?.url && (
        <audio
          controls
          src={clipFile.url}
          className="mt-3 w-full"
          aria-label={`Play ${item.title}`}
        />
      )}
      <div className="mt-auto flex items-center gap-1.5 pt-3">
        {target && actionLabel && (
          <Button asChild size="sm">
            <Link to={target.to} search={target.search}>
              <Play className="h-3.5 w-3.5" /> {actionLabel}
            </Link>
          </Button>
        )}
        {item.kind === "template" && (
          <Button size="sm" onClick={onStartTemplate}>
            <Play className="h-3.5 w-3.5" /> Start
          </Button>
        )}
        {item.kind === "clip" && <ShareClip clipId={item.id} clipLabel={item.title} />}
        {(item.kind === "timeline" || item.kind === "clip") && (
          <Button asChild size="sm" variant="outline">
            <Link to="/publish">Publish kit</Link>
          </Button>
        )}
        {item.kind === "clip" && clipFile && (
          <DeliverMedia path={clipFile.path} title={item.title} />
        )}
        <span className="ml-auto flex gap-1">
          {canRename && !renaming && (
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Rename ${item.title}`}
              onClick={onRenameStart}
            >
              <Pencil className="h-4 w-4" />
            </Button>
          )}
          {canDelete && (
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Delete ${item.title}`}
              onClick={onDelete}
            >
              <Trash2 className="h-4 w-4 hover:text-destructive" />
            </Button>
          )}
        </span>
      </div>
    </article>
  );
}
