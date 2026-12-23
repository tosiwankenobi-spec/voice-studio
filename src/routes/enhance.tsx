import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { StudioSound } from "@/components/StudioSound";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/enhance")({
  head: () =>
    publicSeoHead({
      title: "Studio Sound — Vocalis by Verolane",
      description:
        "Enhance a recording free in your browser: noise gate, presence EQ, de-ess, compression and loudness normalize to podcast or streaming targets, with measured before/after stats. Nothing leaves your device until you save.",
      path: "/enhance",
    }),
  component: EnhancePage,
});

function EnhancePage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Studio <span className="text-primary">Sound</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          49 free audio tools sharing one recording — repair, cleanup, editing, effects, analysis
          and export, all on this device with no credits. Find one with the tool index below, or
          open any tool on its own shareable page from the{" "}
          <Link to="/tools" className="font-medium text-foreground underline">
            free tools index
          </Link>
          .
        </p>
        <div className="mt-5">
          <StudioSound />
        </div>
      </main>
    </>
  );
}
