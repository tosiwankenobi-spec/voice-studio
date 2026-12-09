import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FIRST_PROJECTS, activeProjectStep, type FirstProjectKind } from "@/lib/first-project";

export function FirstProjectGuide({ kind, completed, next, action, actionLabel, dismiss }: {
  kind: FirstProjectKind; completed: [boolean, boolean, boolean]; next: string;
  action: () => void; actionLabel: string; dismiss: () => void;
}) {
  const index = activeProjectStep(completed);
  return <section aria-label="First project guide" className="my-6 border-y border-primary/30 bg-primary/5 px-4 py-5">
    <div className="flex items-center justify-between gap-3"><h2 className="font-display text-lg font-semibold">{FIRST_PROJECTS[kind].title}</h2><Button size="icon" variant="ghost" aria-label="Dismiss project guide" onClick={dismiss}><X className="h-4 w-4" /></Button></div>
    <ol className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">{FIRST_PROJECTS[kind].steps.map((step, i) => <li key={step} aria-current={index === i ? "step" : undefined} className={`flex items-center gap-2 text-sm ${index === i ? "font-semibold text-primary" : "text-muted-foreground"}`}><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border">{completed[i] ? <Check className="h-4 w-4" aria-label="Complete" /> : i + 1}</span>{step}</li>)}</ol>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p role="status" className="max-w-2xl text-sm text-muted-foreground">{index === 3 ? "Your finished project is saved in My Library." : next}</p>{index === 3 ? <Button asChild variant="outline"><Link to="/library">Open My Library<ArrowRight className="h-4 w-4" /></Link></Button> : <Button variant="outline" onClick={action}>{actionLabel}<ArrowRight className="h-4 w-4" /></Button>}</div>
  </section>;
}