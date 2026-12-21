import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { AudiogramMaker } from "@/components/AudiogramMaker";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/audiogram")({
  head: () =>
    publicSeoHead({
      title: "Audiogram Maker — Vocalis by Verolane",
      description:
        "Turn a voice clip into a social video with an animated waveform — 9:16, 1:1 or 16:9, bars, line or circular styles, your Brand Kit colours and logo, free in your browser with no credits.",
      path: "/audiogram",
    }),
  component: AudiogramPage,
});

function AudiogramPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Audiogram <span className="text-primary">maker</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Turn a clip into a shareable video with an animated waveform — podcast quotes, voiceover
          samples, episode teasers. Free, on this device, no credits.
        </p>
        <div className="mt-5">
          <AudiogramMaker />
        </div>
      </main>
    </>
  );
}
