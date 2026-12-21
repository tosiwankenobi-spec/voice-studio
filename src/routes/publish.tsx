import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { PublishKit } from "@/components/PublishKit";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/publish")({
  head: () =>
    publicSeoHead({
      title: "Publish Kit — Vocalis by Verolane",
      description:
        "Everything ready to post on YouTube, TikTok or Instagram: title options, description, hashtags, honest AI disclosure, thumbnail maker and a per-platform checklist. The kit prepares — you post.",
      path: "/publish",
    }),
  component: PublishPage,
});

function PublishPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Publish <span className="text-primary">Kit</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Titles, description, hashtags, disclosure, thumbnail and checklist for YouTube, TikTok and
          Instagram — copy-ready in one package, free.
        </p>
        <div className="mt-5">
          <PublishKit />
        </div>
      </main>
    </>
  );
}
