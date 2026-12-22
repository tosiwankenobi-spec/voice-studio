import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { ToneGenerator } from "@/components/ToneGenerator";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/tone-generator")({
  head: () =>
    publicSeoHead({
      title: "Tone & Metronome Generator — Vocalis by Verolane",
      description:
        "Generate test tones, frequency sweeps, white/pink/brown noise and metronome click tracks — exact duration, fades, WAV/MP3 download, free in your browser with no credits.",
      path: "/tone-generator",
    }),
  component: ToneGeneratorPage,
});

function ToneGeneratorPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Tone &amp; metronome <span className="text-primary">generator</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Test tones, sweeps, noise colours and click tracks with exact duration — tuning
          references, speaker checks, practice tracks. Free, on this device, no credits.
        </p>
        <div className="mt-5">
          <ToneGenerator />
        </div>
      </main>
    </>
  );
}
