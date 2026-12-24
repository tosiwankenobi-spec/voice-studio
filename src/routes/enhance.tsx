import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { StudioSound } from "@/components/StudioSound";
import { publicSeoHead } from "@/lib/seo";
import { TOOL_COUNTS } from "@/lib/tool-finder";

export const Route = createFileRoute("/enhance")({
  head: () =>
    publicSeoHead({
      title: "Studio Sound — Vocalis by Verolane",
      description:
        `${TOOL_COUNTS.studio} Studio Sound tools sharing one recording: ${TOOL_COUNTS.studioFree} free in your browser plus paid AI voice isolation (20 credits/min). Noise gate, presence EQ, de-ess, compression and loudness normalize with measured before/after stats.`,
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
          {TOOL_COUNTS.studio} audio tools sharing one recording — {TOOL_COUNTS.studioFree} free on this device with no credits, plus paid
          AI voice isolation (20 credits/min, sent to ElevenLabs). Repair, cleanup, editing,
          effects, analysis and export. Find one with the tool index below, or open any tool on its
          own shareable page from the{" "}
          <Link to="/tools" className="font-medium text-foreground underline">
            audio tools index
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
