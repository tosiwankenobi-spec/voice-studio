import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CheckCircle2, Search } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { publicSeoHead, vocalisCanonical } from "@/lib/seo";
import {
  EXTRA_FREE_TOOLS,
  STUDIO_TOOLS,
  TOOL_CATEGORIES,
  TOOL_COUNTS,
  searchTools,
  type ToolCategory,
} from "@/lib/tool-finder";

const TITLE = `Audio Tools — ${TOOL_COUNTS.index} Browser Tools, ${TOOL_COUNTS.indexFree} Free | Vocalis`;
const DESCRIPTION =
  `${TOOL_COUNTS.index} audio tools: ${TOOL_COUNTS.indexFree} free in your browser (noise reduction, de-esser, ACX checker, loudness, vocal remover, converter) plus paid AI voice isolation at 20 credits/min. Free tools need no sign-up and files stay on your device.`;

export const Route = createFileRoute("/tools/")({
  head: () =>
    publicSeoHead({
      title: TITLE,
      description: DESCRIPTION,
      path: "/tools",
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: "Audio tools — Vocalis by Verolane",
          itemListElement: [
            ...STUDIO_TOOLS.map((tool, i) => ({
              "@type": "ListItem",
              position: i + 1,
              name: tool.name,
              url: vocalisCanonical(`/tools/${tool.slug}`),
            })),
            ...EXTRA_FREE_TOOLS.map((tool, i) => ({
              "@type": "ListItem",
              position: STUDIO_TOOLS.length + i + 1,
              name: tool.name,
              url: vocalisCanonical(tool.path),
            })),
          ],
        },
      ],
    }),
  component: ToolsIndexPage,
});

function ToolsIndexPage() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ToolCategory | "All">("All");
  const results = useMemo(() => searchTools(query, category), [query, category]);
  const extras = EXTRA_FREE_TOOLS.filter(
    (tool) =>
      (category === "All" || category === tool.category) &&
      (query.trim() === "" ||
        `${tool.name} ${tool.blurb}`.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const total = TOOL_COUNTS.index;

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Audio <span className="text-primary">tools</span>
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">
          {total} tools for cleaning, editing, analysing and exporting audio — {TOOL_COUNTS.indexFree} free in
          your browser on your device, plus paid AI voice isolation (20 credits/min, sent to
          ElevenLabs). Search by name or by problem (&ldquo;fan noise&rdquo;, &ldquo;boomy
          lows&rdquo;, &ldquo;quiet guest&rdquo;). Each tool has its own page you can bookmark or
          share; they also live together on the{" "}
          <Link to="/enhance" className="font-medium text-foreground underline">
            Studio Sound page
          </Link>{" "}
          sharing one recording.
        </p>
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm font-medium">
          {[
            `${TOOL_COUNTS.indexFree} free — no credits`,
            "Free tools: no sign-up, files stay on your device",
            `${TOOL_COUNTS.paid} paid AI tool, labelled with its price`,
          ].map((item) => (
            <li key={item} className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-primary" /> {item}
            </li>
          ))}
        </ul>

        <div className="mt-6 flex flex-col gap-3">
          <label className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tools or problems…"
              aria-label="Search audio tools"
              className="w-full rounded-xl border bg-card py-2.5 pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-primary"
            />
          </label>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Tool categories">
            {(["All", ...TOOL_CATEGORIES] as const).map((cat) => (
              <button
                key={cat}
                onClick={() => setCategory(cat)}
                aria-pressed={category === cat}
                className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
                  category === cat ? "border-primary bg-primary/10" : "bg-card hover:bg-muted"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {results.length === 0 && extras.length === 0 ? (
          <p className="mt-8 text-sm text-muted-foreground">
            No tool matches that search yet. Try everyday words like &ldquo;hum&rdquo;,
            &ldquo;pauses&rdquo; or &ldquo;ringtone&rdquo;, or clear the category filter.
          </p>
        ) : (
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {results.map((tool) => (
              <Link
                key={tool.id}
                to="/tools/$slug"
                params={{ slug: tool.slug }}
                className="rounded-2xl border bg-card p-4 transition-colors hover:bg-muted"
              >
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {tool.category}
                </span>
                <span className="mt-1 block font-display font-bold">
                  {tool.name}
                  {tool.paid && (
                    <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                      Paid
                    </span>
                  )}
                </span>
                <span className="mt-1 block text-sm text-muted-foreground">{tool.blurb}</span>
              </Link>
            ))}
            {extras.map((tool) => (
              <Link
                key={tool.path}
                to={tool.path}
                className="rounded-2xl border bg-card p-4 transition-colors hover:bg-muted"
              >
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {tool.category}
                </span>
                <span className="mt-1 block font-display font-bold">{tool.name}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{tool.blurb}</span>
              </Link>
            ))}
          </div>
        )}
      </main>
    </>
  );
}
