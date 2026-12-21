import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { TemplatesGallery } from "@/components/TemplatesGallery";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/templates")({
  head: () =>
    publicSeoHead({
      title: "Project Templates — Vocalis by Verolane",
      description:
        "One-click Vocalis studio setups: podcast episode, audiobook chapter, 9:16 product ad, narrated Short with karaoke captions, dialogue scene and multicam tutorial — exact credit estimate before anything spends, setup free.",
      path: "/templates",
    }),
  component: TemplatesPage,
});

function TemplatesPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Project <span className="text-primary">templates</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Start from a finished setup instead of a blank studio. One click builds the real thing —
          tracks arranged, caption style set, music bed placed, placeholder words clearly marked
          replace-me. Setup costs nothing; generation still shows its exact estimate and waits for
          your approval.
        </p>
        <div className="mt-5">
          <TemplatesGallery />
        </div>
      </main>
    </>
  );
}
