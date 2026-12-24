import { createFileRoute } from "@tanstack/react-router";
import { publicSeoHead } from "@/lib/seo";
import { LegalPage } from "@/components/LegalPage";
import { PRIVACY_SECTIONS } from "@/lib/legal";

export const Route = createFileRoute("/privacy")({
  head: () =>
    publicSeoHead({
      title: "Privacy Policy — Vocalis by Verolane",
      description:
        "What Vocalis by Verolane collects, who processes it (Stripe, ElevenLabs, Google Gemini, fal.ai, Anthropic, Lovable/Supabase), and how to delete your information.",
      path: "/privacy",
    }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy"
      accent="policy"
      intro="What Vocalis collects, why, who processes it for us, and how to get it deleted — in plain language."
      sections={PRIVACY_SECTIONS}
    />
  );
}
