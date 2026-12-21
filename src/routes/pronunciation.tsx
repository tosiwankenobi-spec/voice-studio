import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { PronunciationDictionary } from "@/components/PronunciationDictionary";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/pronunciation")({
  validateSearch: (s: Record<string, unknown>) => ({
    term: typeof s["term"] === "string" ? s["term"] : "",
  }),
  head: () =>
    publicSeoHead({
      title: "Pronunciation dictionary — Vocalis by Verolane",
      description:
        "Teach Vocalis how your names and brand words sound — Verolane as veh-roh-LANE — and every studio says them right automatically. Scripts keep the original spelling; credits count the substituted spoken text.",
      path: "/pronunciation",
    }),
  component: PronunciationPage,
});

function PronunciationPage() {
  const search = Route.useSearch();
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Pronunciation <span className="text-primary">dictionary</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Teach a name once — Verolane → veh-roh-LANE — and Voice, Multi-voice, Batch, Dubbing and
          Vera all say it right. Only the spoken text changes; your scripts, captions and Library
          keep the original spelling.
        </p>
        <div className="mt-6">
          <PronunciationDictionary initialTerm={search.term} />
        </div>
      </main>
    </>
  );
}
