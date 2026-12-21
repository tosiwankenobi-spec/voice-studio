import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { BatchStudio } from "@/components/BatchStudio";
import { AISignIn } from "@/components/AISignIn";
import { useAuth } from "@/hooks/useAuth";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/batch")({
  head: () =>
    publicSeoHead({
      title: "Batch Studio & Audiobooks — Vocalis by Verolane",
      description:
        "Queue a whole audiobook or stack of scripts in Vocalis: split chapters automatically, see the exact credit estimate first, generate in order, and download a numbered zip or one MP3 with chapters.",
      path: "/batch",
    }),
  component: BatchPage,
});

function BatchPage() {
  const { user, ready } = useAuth();
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Batch Studio <span className="text-primary">&amp; audiobooks</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Paste a book or a stack of scripts, split it into chapters, approve the exact credit
          estimate, and generate the whole queue in order — then download a numbered zip or one MP3
          with a chapters file.
        </p>
        {ready && !user && <AISignIn />}
        <div className="mt-5">
          <BatchStudio />
        </div>
      </main>
    </>
  );
}
