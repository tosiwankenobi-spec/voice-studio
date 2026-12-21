import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { TimelineStudio } from "@/components/TimelineStudio";
import { AISignIn } from "@/components/AISignIn";
import { useAuth } from "@/hooks/useAuth";
import { publicSeoHead } from "@/lib/seo";
import { validDraftId } from "@/lib/projects";

export const Route = createFileRoute("/timeline")({
  validateSearch: (s: Record<string, unknown>): { draft?: string } => {
    const draft = validDraftId(s["draft"]);
    return draft ? { draft } : {};
  },
  head: () =>
    publicSeoHead({
      title: "Timeline Studio — Vocalis by Verolane",
      description:
        "Multitrack timeline editing in Vocalis: layer video, voice, music, effects and captions, then export MP4, MP3 and caption files free.",
      path: "/timeline",
    }),
  component: TimelinePage,
});

function TimelinePage() {
  const { user, ready } = useAuth();
  const search = Route.useSearch();
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">Timeline Studio</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Layer video, voice, music, effects and captions on separate tracks — trim, split, duck the
          music under your voice, and export. Editing and export are free.
        </p>
        {ready && !user && <AISignIn />}
        <div className="mt-5">
          <TimelineStudio initialDraftId={search.draft} />
        </div>
      </main>
    </>
  );
}
