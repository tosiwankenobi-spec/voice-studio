import { createFileRoute, Link } from "@tanstack/react-router";
import { FolderOpen } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { ProjectsHub } from "@/components/ProjectsHub";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { publicSeoHead } from "@/lib/seo";

export const Route = createFileRoute("/projects")({
  head: () =>
    publicSeoHead({
      title: "Projects — Vocalis by Verolane",
      description:
        "Everything you've made in Vocalis in one place: timeline projects, scripts, voice clips and templates, with credits at a glance and one-tap resume.",
      path: "/projects",
    }),
  component: ProjectsPage,
});

function ProjectsPage() {
  const { user, ready } = useAuth();
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Your <span className="text-primary">projects</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Everything in one place — timelines, scripts, voice clips and templates. Search across all
          of it, resume where you left off, and see your credits at a glance.
        </p>
        <div className="mt-6">
          {ready && !user ? (
            <div className="studio-panel mx-auto max-w-xl p-8 text-center">
              <FolderOpen className="mx-auto h-8 w-8 text-muted-foreground" />
              <h2 className="mt-4 font-display text-xl font-bold">Your work gathers here</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Sign in and this hub shows your real timeline projects, scripts, voice clips and
                templates — searchable, with one-tap resume and your credits remaining. Nothing is
                shown until it's yours.
              </p>
              <Button asChild className="mt-5">
                <Link to="/auth" search={{}}>
                  Sign in to see your projects
                </Link>
              </Button>
            </div>
          ) : user ? (
            <ProjectsHub />
          ) : null}
        </div>
      </main>
    </>
  );
}
