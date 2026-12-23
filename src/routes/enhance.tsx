import { createFileRoute } from "@tanstack/react-router";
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
          Make a rough recording sound finished — a one-click repair chain (podcast rescue, voice
          note, vinyl, gentle polish), noise cleanup, clarity, even levels, proper loudness, a
          silence trimmer for long pauses, a clip trimmer with fades, a chapter splitter for long
          recordings, a speed changer, a pitch shifter, an effects rack (reverb, echo, old radio), a
          5-band EQ, a reverse & loop maker, stereo tools, a vocal remover / centre extractor, a
          compressor, a de-esser with breath control, spectral noise reduction, an audio joiner, a
          hum remover, a spectrogram with audio analysis, a ringtone maker, BPM & key detection, a
          batch audio converter, a karaoke lyrics / LRC maker and a metadata tag editor, a loudness
          timeline with true-peak meter, a de-clipper for clipped peaks, a click & pop remover and
          an ACX / Audible audiobook compliance checker and a batch loudness normalizer for bringing
          many files to one target a saturation & warmth exciter for tape/tube harmonic colour and a
          multiband compressor for per-band dynamics and a voice leveller that rides speech levels
          to a loudness target and an MP3 chapter-marker embedder for podcast/audiobook chapters
          inside one file and a dynamic EQ whose boom/mud/harshness bands move only when that
          frequency gets loud and a noise gate / downward expander with hold, hysteresis and
          lookahead for quieting the gaps between phrases and a stereo imager with multiband width,
          mono bass and a mono-compatibility meter and a transient shaper for softening plosives or
          sharpening attacks — find any of them with the sticky tool index at the top. All on this
          device, free, no credits.
        </p>
        <div className="mt-5">
          <StudioSound />
        </div>
      </main>
    </>
  );
}
