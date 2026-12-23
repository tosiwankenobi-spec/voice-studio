import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { DeveloperApi } from "@/components/DeveloperApi";
import { privateSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/developer")({
  head: () =>
    privateSeoHead(
      "Developer API keys — Vocalis by Verolane",
      "Create and revoke Vocalis API keys. Keys spend your credits and are shown once.",
    ),
  component: DeveloperPage,
});

function DeveloperPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Developer <span className="text-primary">API</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Generate Vocalis speech from your own app or script. Same voices, same exact credit
          pricing as the studios — 4 credits per 1,000 spoken characters, shown in the response
          header of every call.
        </p>
        <div className="mt-6">
          <DeveloperApi />
        </div>
      </main>
    </>
  );
}
