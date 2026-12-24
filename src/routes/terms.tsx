import { createFileRoute } from "@tanstack/react-router";
import { publicSeoHead } from "@/lib/seo";
import { LegalPage } from "@/components/LegalPage";
import { TERMS_SECTIONS } from "@/lib/legal";

export const Route = createFileRoute("/terms")({
  head: () =>
    publicSeoHead({
      title: "Terms of Use — Vocalis by Verolane",
      description:
        "Terms for using Vocalis by Verolane: accounts, Creator plan and credits, your content and voices, AI output, and cancelling.",
      path: "/terms",
    }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <LegalPage
      title="Terms of"
      accent="use"
      intro="The agreement for using Vocalis — plans and credits, your content, and the rules that keep voices honest."
      sections={TERMS_SECTIONS}
    />
  );
}
