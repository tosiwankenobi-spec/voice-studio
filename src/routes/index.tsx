import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  BookOpen,
  Clapperboard,
  Languages,
  Megaphone,
  Mic2,
  Palette,
  Play,
  Plus,
  ScanFace,
  Search,
  Sparkles,
  Users,
  Layers,
  LayoutTemplate,
  Repeat2,
  Wand2,
  Rocket,
  BookOpen as BookOpenIcon,
} from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { AISignIn } from "@/components/AISignIn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WaveMark } from "@/components/WaveMark";
import { StudioArtwork, type StudioArt } from "@/components/StudioArtwork";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { FirstProjects } from "@/components/FirstProjects";
import { PushNotifications } from "@/components/PushNotifications";
import { firstProjectSearch } from "@/lib/first-project";
import { HomeProof } from "@/components/HomeProof";
import { HomeVeraHero } from "@/components/HomeVeraHero";
import { TRIAL_CREDITS } from "@/lib/costs";
import { formatPlanPrice } from "@/lib/plans";
import { publicSeoHead } from "@/lib/seo";
import { TOOL_COUNTS } from "@/lib/tool-finder";
import { homeWorkItems, searchHomeWork, type HomeWorkItem } from "@/lib/home-search";
import { fetchAllPages } from "@/lib/paginate";

export const Route = createFileRoute("/")({
  validateSearch: firstProjectSearch,
  head: () => publicSeoHead({ structuredData: true }),
  component: HomePage,
});

const STUDIOS: ReadonlyArray<{
  to:
    | "/voice"
    | "/editor"
    | "/ad"
    | "/dialogue"
    | "/video"
    | "/avatar"
    | "/timeline"
    | "/batch"
    | "/voice-changer"
    | "/templates"
    | "/dubbing"
    | "/enhance"
    | "/tools"
    | "/publish";
  title: string;
  description: string;
  icon: typeof AudioLines;
  art: StudioArt;
  eyebrow: string;
}> = [
  {
    to: "/voice",
    title: "Voice",
    description: "Write, shape and direct natural voiceovers, one line at a time.",
    icon: AudioLines,
    art: "voice",
    eyebrow: "Write + narrate",
  },
  {
    to: "/editor",
    title: "Recording Editor",
    description: "Edit recordings like text, clean the sound and patch any word.",
    icon: Mic2,
    art: "editor",
    eyebrow: "Edit + enhance",
  },
  {
    to: "/video",
    title: "Video Studio",
    description: "Turn a script into a polished narrated video, ready to share.",
    icon: Clapperboard,
    art: "video",
    eyebrow: "Script to screen",
  },
  {
    to: "/dialogue",
    title: "Multi-voice",
    description: "Give every speaker a distinct voice for podcasts and dialogue.",
    icon: Users,
    art: "dialogue",
    eyebrow: "Direct conversations",
  },
  {
    to: "/ad",
    title: "Product Ad",
    description: "Transform a product page into a captioned, vertical video ad.",
    icon: Megaphone,
    art: "ad",
    eyebrow: "Sell the story",
  },
  {
    to: "/avatar",
    title: "Talking Avatar",
    description: "Design a face and sync every mouth shape to your narration.",
    icon: ScanFace,
    art: "avatar",
    eyebrow: "Create a presenter",
  },
  {
    to: "/timeline",
    title: "Timeline",
    description:
      "Multicam angles, transitions, karaoke captions, music beds — five-plus tracks, free export.",
    icon: Layers,
    art: "video",
    eyebrow: "Edit + finish",
  },
  {
    to: "/batch",
    title: "Batch Studio",
    description:
      "Paste a manuscript, split it into chapters, approve one exact estimate, download the audiobook.",
    icon: BookOpenIcon,
    art: "voice",
    eyebrow: "Audiobooks + queues",
  },
  {
    to: "/voice-changer",
    title: "Voice Changer",
    description:
      "Record or upload a performance, re-voice it with a premium or copied voice, A/B the result.",
    icon: Repeat2,
    art: "voice",
    eyebrow: "Speech to speech",
  },
  {
    to: "/dubbing",
    title: "Dubbing Studio",
    description:
      "Transcribe, translate and revoice a recording segment by segment — exact estimate per stage.",
    icon: Languages,
    art: "voice",
    eyebrow: "Another language",
  },
  {
    to: "/enhance",
    title: "Studio Sound",
    description:
      "Enhance a rough recording free on your device — noise cleanup, clarity, podcast loudness.",
    icon: Wand2,
    art: "voice",
    eyebrow: "Audio enhance",
  },
  {
    to: "/tools",
    title: "Audio tools",
    description: `${TOOL_COUNTS.index} audio tools with their own pages — ${TOOL_COUNTS.indexFree} free in your browser (noise reduction, de-esser, ACX checker, loudness, vocal remover), plus paid AI voice isolation at 20 credits/min.`,
    icon: Wand2,
    art: "voice",
    eyebrow: `${TOOL_COUNTS.indexFree} free + ${TOOL_COUNTS.paid} paid AI`,
  },
  {
    to: "/publish",
    title: "Publish Kit",
    description:
      "Titles, description, hashtags, AI disclosure, thumbnail and checklist for YouTube, TikTok and Instagram — copy-ready, free.",
    icon: Rocket,
    art: "video",
    eyebrow: "Ready to post",
  },
  {
    to: "/templates",
    title: "Templates",
    description:
      "One-click setups — podcast, audiobook, product ad, narrated Short, dialogue, multicam tutorial.",
    icon: LayoutTemplate,
    art: "video",
    eyebrow: "Start finished",
  },
];

type Recent = {
  id: string;
  title: string;
  studio: string;
  date: string;
  to: "/timeline" | "/voice" | "/library";
  search?: { draft: string } | { script: string };
};
async function loadRecent(): Promise<Recent[]> {
  const [scripts, clips, media, timelines, ads] = await Promise.all([
    supabase
      .from("scripts")
      .select("id,title,updated_at")
      .order("updated_at", { ascending: false })
      .limit(5),
    supabase
      .from("clips")
      .select("id,text,voice,created_at")
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("media")
      .select("id,prompt,kind,created_at")
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("video_drafts")
      .select("id,title,updated_at")
      .eq("look", "__timeline__")
      .order("updated_at", { ascending: false })
      .limit(5),
    supabase
      .from("ad_projects")
      .select("id,product,updated_at")
      .order("updated_at", { ascending: false })
      .limit(5),
  ]);
  for (const result of [scripts, clips, media, ads, timelines])
    if (result.error) throw result.error;
  return [
    ...(timelines.data ?? []).map((x) => ({
      id: `t-${x.id}`,
      title: x.title,
      studio: "Timeline · Resume",
      date: x.updated_at,
      to: "/timeline" as const,
      search: { draft: x.id },
    })),
    ...(scripts.data ?? []).map((x) => ({
      id: `s-${x.id}`,
      title: x.title,
      studio: "Voice",
      date: x.updated_at,
      to: "/voice" as const,
      search: { script: x.id },
    })),
    ...(clips.data ?? []).map((x) => ({
      id: `c-${x.id}`,
      title: x.text.slice(0, 70) || "Voice clip",
      studio: x.voice,
      date: x.created_at,
      to: "/library" as const,
    })),
    ...(media.data ?? []).map((x) => ({
      id: `m-${x.id}`,
      title: x.prompt || `Saved ${x.kind}`,
      studio: x.kind === "video" ? "Video" : "Image",
      date: x.created_at,
      to: "/library" as const,
    })),
    ...(ads.data ?? []).map((x) => ({
      id: `a-${x.id}`,
      title: (x.product as { title?: string })?.title || "Product ad",
      studio: "Product Ad",
      date: x.updated_at,
      to: "/library" as const,
    })),
  ]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 5);
}

/**
 * ALL of the signed-in user's saved work for home search — scripts, clips,
 * media, timeline/template projects and ads, paged past PostgREST's
 * 1,000-row cap. Loaded lazily on first search keystroke, then filtered
 * locally so typing stays instant.
 */
async function loadAllWork(): Promise<HomeWorkItem[]> {
  const [scripts, clips, media, drafts, ads] = await Promise.all([
    fetchAllPages((from, to) =>
      supabase
        .from("scripts")
        .select("id,title,content,updated_at")
        .order("updated_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    fetchAllPages((from, to) =>
      supabase
        .from("clips")
        .select("id,text,voice,created_at")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    fetchAllPages((from, to) =>
      supabase
        .from("media")
        .select("id,prompt,kind,created_at")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    fetchAllPages((from, to) =>
      supabase
        .from("video_drafts")
        .select("id,title,look,updated_at")
        .in("look", ["__timeline__", "__template__"])
        .order("updated_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    fetchAllPages((from, to) =>
      supabase
        .from("ad_projects")
        .select("id,product,updated_at")
        .order("updated_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
  ]);
  return homeWorkItems({
    scripts,
    clips,
    media,
    timelines: drafts.filter((d) => d.look === "__timeline__"),
    templates: drafts.filter((d) => d.look === "__template__"),
    ads,
  });
}

function HeroCanvas() {
  return (
    <div className="relative mx-auto w-full max-w-sm lg:ml-auto" aria-hidden="true">
      <div className="animate-drift rounded-3xl border border-foreground/10 bg-background/70 p-5 shadow-panel backdrop-blur-sm">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-accent" />
            Live project
          </span>
          <span className="rounded-full bg-primary/10 px-2 py-1 font-mono text-[8px] uppercase tracking-wider text-primary">
            Studio quality
          </span>
        </div>
        <div className="mt-7 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary font-display text-lg font-bold text-primary-foreground">
            K
          </span>
          <div>
            <p className="text-sm font-semibold">Kore</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">Warm · Natural · Clear</p>
          </div>
          <Play className="ml-auto h-4 w-4 text-primary" />
        </div>
        <div className="mt-5 rounded-2xl border bg-surface p-4">
          <WaveMark className="h-16 justify-between text-primary" bars={20} />
          <div className="mt-3 h-1 overflow-hidden rounded-full bg-secondary">
            <div className="h-full w-2/3 rounded-full bg-primary" />
          </div>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {["Script", "Voice", "Finish"].map((label, i) => (
            <div key={label} className="rounded-xl border bg-card px-2 py-3 text-center">
              <span
                className={`mx-auto block h-1 w-7 rounded-full ${i === 0 ? "bg-creative" : i === 1 ? "bg-primary" : "bg-accent"}`}
              />
              <p className="mt-2 text-[9px] font-medium text-muted-foreground">{label}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="absolute -bottom-4 -left-5 rounded-2xl border border-accent/20 bg-card px-4 py-3 shadow-panel">
        <p className="font-mono text-[8px] uppercase tracking-widest text-muted-foreground">
          Ready to export
        </p>
        <p className="mt-1 text-xs font-semibold text-accent">Voice · Audio · Video</p>
      </div>
    </div>
  );
}

function HomePage() {
  const { project } = Route.useSearch();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [today, setToday] = useState({ date: "", greeting: "Welcome" });
  const recent = useQuery({ queryKey: ["home-recent"], queryFn: loadRecent, enabled: !!user });
  const searching = search.trim().length > 0;
  const allWork = useQuery({
    queryKey: ["home-search-all", user?.id],
    queryFn: loadAllWork,
    enabled: !!user && searching,
    staleTime: 60_000,
  });
  const workResults = searching ? searchHomeWork(allWork.data ?? [], search) : [];
  useEffect(() => {
    const now = new Date();
    const hour = now.getHours();
    setToday({
      date: new Intl.DateTimeFormat("en", {
        weekday: "long",
        month: "long",
        day: "numeric",
      }).format(now),
      greeting: hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening",
    });
  }, []);
  const name = user?.email?.split("@")[0] ?? "creator";
  const filteredStudios = STUDIOS.filter((s) =>
    `${s.title} ${s.description}`.toLowerCase().includes(search.toLowerCase()),
  );
  const filteredRecent = recent.data ?? [];
  // "Start your first project" is onboarding: signed-out visitors and
  // signed-in users with no saved work yet (or an explicit ?project=
  // deep link). Anyone with projects gets their workspace, not a pitch.
  const showFirstProjects =
    !user || !!project || recent.isError || (recent.isSuccess && recent.data.length === 0);
  return (
    <div className="min-h-screen bg-background font-sans">
      <SiteHeader />
      <main className="mx-auto max-w-[1480px] px-4 pb-20 pt-7 sm:px-5 sm:px-7 lg:px-10 lg:pt-9">
        <header className="flex flex-wrap items-center justify-between gap-5">
          <div>
            <p className="flex items-center gap-2 text-[11px] font-medium text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              {today.date || "Your creative workspace"}
            </p>
            <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.04em] md:text-[38px]">
              {user ? (
                <>
                  {today.greeting}, <span className="capitalize">{name}.</span>
                </>
              ) : (
                "The AI voice studio that shows its work."
              )}
            </h1>
          </div>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <label className="relative block min-w-0 flex-1 sm:w-64">
              <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search your workspace"
                className="h-11 rounded-full border-transparent bg-card pl-10 pr-4 text-xs"
                aria-label="Search projects, voices, clips"
              />
            </label>
            <Button asChild className="rounded-full px-5">
              <Link to="/voice">
                <Plus className="h-4 w-4" />
                New project
              </Link>
            </Button>
          </div>
        </header>

        {searching && (
          <section aria-label="Search results" className="mt-6">
            <h2 className="font-display text-xl font-semibold tracking-[-0.03em]">
              Search results
            </h2>
            {!user ? (
              <div className="studio-panel mt-3 p-5 text-sm text-muted-foreground">
                Sign in to search your saved scripts, clips and projects. Studios matching
                &ldquo;{search.trim()}&rdquo; are filtered below.
              </div>
            ) : allWork.isLoading ? (
              <div className="studio-panel mt-3 p-5 text-sm text-muted-foreground" role="status">
                Searching all your saved work…
              </div>
            ) : allWork.isError ? (
              <div className="studio-panel mt-3 p-5 text-sm text-muted-foreground" role="alert">
                Couldn&rsquo;t load your saved work to search it. Check your connection and try
                again — studios matching your search are filtered below.
              </div>
            ) : workResults.length === 0 ? (
              <div className="studio-panel mt-3 p-5 text-sm text-muted-foreground">
                No saved scripts, clips or projects match &ldquo;{search.trim()}&rdquo;. Studios
                matching it are filtered below.
              </div>
            ) : (
              <>
                <p className="mt-1 text-xs text-muted-foreground">
                  {workResults.length} match{workResults.length === 1 ? "" : "es"} across all
                  your saved scripts, clips and projects.
                </p>
                <div className="studio-panel mt-3 overflow-hidden">
                  {workResults.slice(0, 50).map((item) => (
                    <Link
                      to={item.to}
                      search={item.search ?? {}}
                      key={item.id}
                      className="group flex items-center gap-4 border-b p-4 last:border-0 hover:bg-secondary/60"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                        <Play className="ml-0.5 h-4 w-4 fill-current" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{item.title}</span>
                        <span className="mt-1 block text-[11px] text-muted-foreground">
                          {item.studio} · {new Date(item.date).toLocaleDateString()}
                        </span>
                      </span>
                      <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
                    </Link>
                  ))}
                </div>
                {workResults.length > 50 && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Showing the 50 most recent matches — add another word to narrow it down.
                  </p>
                )}
              </>
            )}
          </section>
        )}

        {showFirstProjects && <FirstProjects initialKind={project} />}
        <section className="hero-surface relative mt-7 overflow-hidden rounded-[28px] border p-6 sm:p-8 lg:p-10">
          <div className="studio-grid pointer-events-none absolute inset-0 opacity-40" />
          <div className="relative grid items-center gap-10 lg:grid-cols-[minmax(0,1.25fr)_minmax(300px,0.75fr)]">
            <div>
              <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
                <Sparkles className="h-3.5 w-3.5" />
                From first thought to final cut
              </p>
              <h2 className="mt-5 max-w-2xl font-display text-[42px] font-semibold leading-[0.98] tracking-[-0.055em] sm:text-5xl xl:text-[58px]">
                Make something
                <br />
                <span className="text-primary">worth hearing.</span>
              </h2>
              <p className="mt-5 max-w-xl text-sm leading-6 text-muted-foreground sm:text-[15px]">
                Write it, direct the voice with emotion tags, edit it on a multitrack timeline, or
                narrate a whole audiobook in one queue. Exact credit cost shown before anything
                generates.
              </p>
              <HomeVeraHero signedIn={!!user} />
              <div className="mt-5 flex flex-wrap items-center gap-3">
                {user ? (
                  <Button asChild>
                    <Link to="/voice">
                      Open the studio
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                ) : (
                  <Button asChild>
                    <Link to="/auth" search={{}}>
                      Start free — {TRIAL_CREDITS} credits, no card
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                )}
                <Button asChild variant="outline">
                  <Link to="/pricing">Creator {formatPlanPrice("creator")}/month + tax</Link>
                </Button>
                <a
                  href="#demo-heading"
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  Try the live demos ↓
                </a>
              </div>
            </div>
            <HeroCanvas />
          </div>
        </section>
        {!user && <AISignIn />}

        <section className="mt-12">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                Your creative toolkit
              </p>
              <h2 className="mt-2 font-display text-2xl font-semibold tracking-[-0.035em]">
                Choose a studio
              </h2>
            </div>
            <p className="hidden text-xs text-muted-foreground md:block">
              Clear credit costs before every generation
            </p>
          </div>
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredStudios.map(({ to, title, description, icon: Icon, art, eyebrow }) => (
              <Link
                key={to}
                to={to}
                className="studio-panel group min-w-0 p-3 transition-all duration-300 hover:-translate-y-1 hover:border-primary/35"
              >
                <StudioArtwork variant={art} />
                <div className="px-2 pb-2 pt-5">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">
                      {eyebrow}
                    </p>
                    <ArrowUpRight className="h-4 w-4 text-muted-foreground transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary" />
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <Icon className="h-[18px] w-[18px] text-primary" strokeWidth={1.8} />
                    <h3 className="font-display text-xl font-semibold tracking-[-0.025em]">
                      {title}
                    </h3>
                  </div>
                  <p className="mt-2 text-[13px] leading-5 text-muted-foreground">{description}</p>
                </div>
              </Link>
            ))}
          </div>
          {filteredStudios.length === 0 && (
            <div className="studio-panel mt-5 p-8 text-center text-sm text-muted-foreground">
              No studios match “{search}”.
            </div>
          )}
        </section>

        <HomeProof signedIn={!!user} />

        <div className="mt-12 grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,0.5fr)]">
          <section className="min-w-0">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                  Pick up where you left off
                </p>
                <h2 className="mt-2 font-display text-2xl font-semibold tracking-[-0.035em]">
                  Continue where you left off
                </h2>
              </div>
              <Link
                to="/projects"
                className="flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
              >
                Open Projects
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            <div className="studio-panel mt-5 overflow-hidden">
              {user &&
                filteredRecent.map((item) => (
                  <Link
                    to={item.to}
                    search={item.search ?? {}}
                    key={item.id}
                    className="group flex items-center gap-4 border-b p-4 last:border-0 hover:bg-secondary/60"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                      <Play className="ml-0.5 h-4 w-4 fill-current" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{item.title}</span>
                      <span className="mt-1 block text-[11px] text-muted-foreground">
                        {item.studio} · {new Date(item.date).toLocaleDateString()}
                      </span>
                    </span>
                    <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
                  </Link>
                ))}
              {(!user || recent.isLoading || filteredRecent.length === 0) && (
                <div className="flex items-center gap-4 p-6">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-muted-foreground">
                    <BookOpen className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold">Your next project starts here.</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {!user
                        ? "Sign in to see your saved work."
                        : recent.isLoading
                          ? "Loading your recent work…"
                          : "Finished projects will appear here."}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </section>
          <aside className="studio-panel p-5">
            <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              Finishing touches
            </p>
            <h2 className="mt-2 font-display text-xl font-semibold">Make it sound like you</h2>
            <div className="mt-5 space-y-2">
              <Link
                to="/pronunciation"
                search={{ term: "" }}
                className="flex items-center gap-3 rounded-xl bg-surface p-3 transition-colors hover:bg-secondary"
              >
                <Languages className="h-4 w-4 text-accent" />
                <span className="flex-1 text-xs font-semibold">Pronunciation dictionary</span>
                <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
              </Link>
              <Link
                to="/brand"
                className="flex items-center gap-3 rounded-xl bg-surface p-3 transition-colors hover:bg-secondary"
              >
                <Palette className="h-4 w-4 text-creative" />
                <span className="flex-1 text-xs font-semibold">Your brand kit</span>
                <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
              </Link>
              <Link
                to="/voices"
                className="flex items-center gap-3 rounded-xl bg-surface p-3 transition-colors hover:bg-secondary"
              >
                <Mic2 className="h-4 w-4 text-primary" />
                <span className="flex-1 text-xs font-semibold">Your saved voices</span>
                <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
              </Link>
            </div>
            <PushNotifications />
          </aside>
        </div>
      </main>
    </div>
  );
}
