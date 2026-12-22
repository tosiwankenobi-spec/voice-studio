import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { Teleprompter } from "@/components/Teleprompter";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/teleprompter")({
  head: () =>
    publicSeoHead({
      title: "Teleprompter — Vocalis by Verolane",
      description:
        "Free browser teleprompter: paste a script, set your reading speed in words per minute, mirror for beam-splitter rigs, fullscreen, and record the take — no credits.",
      path: "/teleprompter",
    }),
  component: TeleprompterPage,
});

function TeleprompterPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Tele<span className="text-primary">prompter</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Your script scrolls at exactly your reading pace — mirror modes for beam-splitter rigs,
          focus band, countdown, fullscreen, and mic recording while you read. Free, no credits.
        </p>
        <div className="mt-5">
          <Teleprompter />
        </div>
      </main>
    </>
  );
}
