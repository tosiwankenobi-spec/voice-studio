import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { ArrowRight, CheckCircle2, Sparkles } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { StudioSound } from "@/components/StudioSound";
import { Button } from "@/components/ui/button";
import { publicSeoHead } from "@/lib/seo";
import { STUDIO_TOOLS, TOOL_COUNTS } from "@/lib/tool-finder";
import {
  TOOL_PAGES,
  relatedTools,
  toolBySlug,
  toolPageFaqs,
  toolPageJsonLd,
  toolPagePath,
  toolPageSteps,
} from "@/lib/tool-pages";

export const Route = createFileRoute("/tools/$slug")({
  loader: ({ params }) => {
    if (!toolBySlug(params.slug)) throw notFound();
    return null;
  },
  head: ({ params }) => {
    const tool = toolBySlug(params.slug);
    const page = tool ? TOOL_PAGES[tool.id] : undefined;
    if (!tool || !page) {
      return publicSeoHead({
        title: "Audio tools — Vocalis by Verolane",
        description:
          `Audio tools from Vocalis by Verolane: ${TOOL_COUNTS.indexFree} free browser-local tools plus paid AI voice isolation (20 credits/min).`,
        path: "/tools",
      });
    }
    return publicSeoHead({
      title: page.title,
      description: page.description,
      path: toolPagePath(tool),
      jsonLd: toolPageJsonLd(tool),
    });
  },
  component: ToolPage,
});

function ToolPage() {
  const { slug } = Route.useParams();
  const tool = toolBySlug(slug);
  const page = tool ? TOOL_PAGES[tool.id] : undefined;
  if (!tool || !page) return null;
  const related = relatedTools(tool);
  const faqs = toolPageFaqs(tool);
  const steps = toolPageSteps(tool);

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
          <Link to="/tools" className="hover:text-foreground">
            Audio tools
          </Link>{" "}
          <span aria-hidden="true">/</span> <span>{tool.category}</span>{" "}
          <span aria-hidden="true">/</span>{" "}
          <span aria-current="page" className="font-medium text-foreground">
            {tool.name}
          </span>
        </nav>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight">{page.heading}</h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">{page.intro}</p>
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm font-medium">
          {(tool.paid
            ? [
                "Paid — 20 credits/min, exact cost first",
                "Sign-in required to run",
                "Audio sent to ElevenLabs for processing",
              ]
            : ["Free — no credits", "No sign-up to use or download", "Files stay on your device"]
          ).map((item) => (
            <li key={item} className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-primary" /> {item}
            </li>
          ))}
        </ul>

        <div className="mt-6">
          <StudioSound onlyTool={tool.id} />
        </div>

        <section className="mt-10 max-w-3xl">
          <h2 className="font-display text-xl font-bold">How to use the {tool.name}</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>

        <section className="mt-10 max-w-3xl">
          <h2 className="font-display text-xl font-bold">Questions</h2>
          <div className="mt-3 space-y-4">
            {faqs.map((faq) => (
              <div key={faq.q}>
                <h3 className="text-sm font-semibold">{faq.q}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{faq.a}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-10">
          <h2 className="font-display text-xl font-bold">Related tools</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {related.map((rel) => (
              <Link
                key={rel.id}
                to="/tools/$slug"
                params={{ slug: rel.slug }}
                className="rounded-2xl border bg-card p-4 transition-colors hover:bg-muted"
              >
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {rel.category}
                </span>
                <span className="mt-1 block font-display font-bold">{rel.name}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{rel.blurb}</span>
              </Link>
            ))}
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            All {STUDIO_TOOLS.length} Studio Sound tools also live together on the{" "}
            <Link to="/enhance" className="font-medium text-foreground underline">
              Studio Sound page
            </Link>
            , sharing one recording — or browse the{" "}
            <Link to="/tools" className="font-medium text-foreground underline">
              full audio-tools index
            </Link>
            . Something broken on this page?{" "}
            <Link
              to="/support"
              search={{ from: tool.slug }}
              className="font-medium text-foreground underline"
            >
              Contact support
            </Link>
            .
          </p>
        </section>

        <section className="mt-10 rounded-2xl border bg-card p-6">
          <h2 className="flex items-center gap-2 font-display text-xl font-bold">
            <Sparkles className="h-5 w-5 text-primary" /> Need a voice, not just cleanup?
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Vocalis is an AI voice studio: directed voiceovers with emotion tags, dialogue scenes,
            batch audiobooks and a multitrack timeline — with the exact credit cost shown before you
            generate. Start with a free trial, no card.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild>
              <Link to="/voice">
                Open the Voice studio <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/pricing">Plans &amp; pricing</Link>
            </Button>
          </div>
        </section>
      </main>
    </>
  );
}
