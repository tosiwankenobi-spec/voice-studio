import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { VoiceChanger } from "@/components/VoiceChanger";
import { AISignIn } from "@/components/AISignIn";
import { useAuth } from "@/hooks/useAuth";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/voice-changer")({
  head: () =>
    publicSeoHead({
      title: "Voice Changer — Vocalis by Verolane",
      description:
        "Perform it yourself, hear it in another voice: Vocalis voice changer keeps your timing and delivery, converts into premium or copied voices, and shows the exact credit estimate before anything spends.",
      path: "/voice-changer",
    }),
  component: VoiceChangerPage,
});

function VoiceChangerPage() {
  const { user, ready } = useAuth();
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Voice <span className="text-primary">changer</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Act the line yourself — whispers, laughs, pauses and all — then hear the same performance
          in a premium or copied voice. Exact estimate first, approve, convert, A/B the result.
        </p>
        {ready && !user && <AISignIn />}
        <div className="mt-5">
          <VoiceChanger />
        </div>
      </main>
    </>
  );
}
