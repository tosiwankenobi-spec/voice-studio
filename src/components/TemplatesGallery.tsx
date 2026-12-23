import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { BookOpen, Clapperboard, Layers, Sparkles, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import {
  deletePersonalTemplate,
  listPersonalTemplates,
  type PersonalTemplateRow,
} from "@/lib/template-store";
import {
  TEMPLATES,
  buildTemplateSetup,
  personalTemplateSetup,
  templateEstimate,
  templateSetupKey,
  type TemplateDef,
  type TemplateSetup,
} from "@/lib/templates";
import { errorMessage } from "@/lib/timeline";
import { ConfirmDialog } from "@/components/ConfirmDialog";

const STUDIO_ROUTE = { timeline: "/timeline", batch: "/batch", dialogue: "/dialogue" } as const;
const STUDIO_LABEL = { timeline: "Timeline", batch: "Batch Studio", dialogue: "Multi-voice" };
const STUDIO_ICON = { timeline: Layers, batch: BookOpen, dialogue: Users };

export function TemplatesGallery() {
  const { user, ready } = useAuth();
  const navigate = useNavigate();
  const [mine, setMine] = useState<PersonalTemplateRow[] | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PersonalTemplateRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!user) return;
    listPersonalTemplates(user.id)
      .then(setMine)
      .catch(() => setMine([]));
  }, [user]);

  function instantiate(setup: TemplateSetup) {
    if (!user) {
      toast.error("Sign in to start from a template — browsing is free.");
      void navigate({ to: "/auth" });
      return;
    }
    sessionStorage.setItem(templateSetupKey(user.id), JSON.stringify(setup));
    void navigate({ to: STUDIO_ROUTE[setup.kind] });
  }

  function startBuiltIn(def: TemplateDef) {
    const setup = buildTemplateSetup(def.id, () => crypto.randomUUID());
    if (setup) instantiate(setup);
  }

  async function remove(row: PersonalTemplateRow) {
    setDeleting(true);
    try {
      await deletePersonalTemplate(row.id);
      setMine((prev) => (prev ?? []).filter((r) => r.id !== row.id));
      setPendingDelete(null);
      toast.success(`Deleted template “${row.template.name}”.`);
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't delete that template."));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="grid gap-8">
      <section aria-label="Built-in templates">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {TEMPLATES.map((def) => {
            const est = templateEstimate(def);
            const Icon = STUDIO_ICON[def.studio];
            return (
              <article
                key={def.id}
                className="studio-panel flex min-w-0 flex-col p-5 transition-all duration-300 hover:-translate-y-1 hover:border-primary/35"
              >
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary">
                  <Icon className="h-4 w-4" aria-hidden />
                  {STUDIO_LABEL[def.studio]} · {def.aspect}
                </div>
                <h2 className="mt-2 font-display text-xl font-bold tracking-tight">{def.title}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{def.tagline}</p>
                <ul className="mt-3 grid gap-1 text-sm">
                  {def.setup.map((line) => (
                    <li key={line} className="flex gap-2">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-sm">
                  <strong>
                    {est.credits} credit{est.credits === 1 ? "" : "s"}
                  </strong>{" "}
                  to finish the sample ({def.estimateNote}, {est.chars} spoken characters). Your own
                  script: 4 credits per 1,000 stock-voice characters, exact estimate before anything
                  spends.
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {def.timeToFirst}. Setup is free.
                </p>
                <Button className="mt-4 w-full" onClick={() => startBuiltIn(def)}>
                  <Clapperboard className="mr-2 h-4 w-4" aria-hidden />
                  {user ? `Start ${def.title}` : "Sign in to start"}
                </Button>
              </article>
            );
          })}
        </div>
      </section>

      <section aria-label="Your templates" className="studio-panel p-5">
        <h2 className="font-display text-xl font-bold tracking-tight">Your templates</h2>
        {!ready ? null : !user ? (
          <p className="mt-2 text-sm text-muted-foreground">
            <Link to="/auth" className="font-semibold text-primary hover:underline">
              Sign in
            </Link>{" "}
            to save your own Timeline setups as templates — structure only, never your private media
            or scripts unless you say so.
          </p>
        ) : mine === null ? (
          <p className="mt-2 text-sm text-muted-foreground">Loading your templates…</p>
        ) : mine.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            None yet. Open a Timeline project you like and choose <strong>Save as template</strong>{" "}
            — tracks, caption look, aspect, cuts and built-in sounds are kept; your media and words
            stay private by default.
          </p>
        ) : (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {mine.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between gap-3 rounded-xl border bg-muted/40 p-4"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold">{row.template.name}</p>
                  <p className="text-xs text-muted-foreground">
                    Timeline · {row.template.aspect}
                    {row.template.showAngles ? " · angle lanes" : ""} ·{" "}
                    {row.template.project.clips.length} structure slots ·{" "}
                    {row.template.sounds.length} built-in sounds
                    {row.template.includeText ? " · includes your text" : " · no text kept"}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button
                    size="sm"
                    onClick={() => instantiate(personalTemplateSetup(row.template))}
                  >
                    Start
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete template ${row.template.name}`}
                    onClick={() => setPendingDelete(row)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null);
        }}
        title={`Delete template “${pendingDelete?.template.name ?? ""}”?`}
        description="This removes your saved template structure. Projects you already started from it are not affected."
        confirmLabel="Delete template"
        destructive
        busy={deleting}
        onConfirm={() => {
          if (pendingDelete) void remove(pendingDelete);
        }}
      />
    </div>
  );
}
