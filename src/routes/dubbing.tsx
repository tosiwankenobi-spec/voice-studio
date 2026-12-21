import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { DubbingStudio } from "@/components/DubbingStudio";
import { AISignIn } from "@/components/AISignIn";
import { useAuth } from "@/hooks/useAuth";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/dubbing")({
  head: () =>
    publicSeoHead({
      title: "Dubbing Studio — Vocalis by Verolane",
      description:
        "Dub a recording into another language: transcribe, review the translation segment by segment, then revoice it — exact credit estimate before each stage, captions and Timeline handoff included.",
      path: "/dubbing",
    }),
  component: DubbingPage,
});

function DubbingPage() {
  const { user, ready } = useAuth();
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Dubbing <span className="text-primary">studio</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Transcribe, translate, revoice — you review every segment before it is spoken, and each
          stage shows its exact credit cost before you approve it.
        </p>
        {ready && !user && <AISignIn />}
        <div className="mt-5">
          <DubbingStudio />
        </div>
      </main>
    </>
  );
}
