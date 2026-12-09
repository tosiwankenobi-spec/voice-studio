import { Link } from "@tanstack/react-router";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";

export function AISignIn({ draftId }: { draftId?: string | undefined } = {}) {
  return (
    <div className="my-5 grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-3 rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto]">
      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary"><LockKeyhole className="h-4 w-4" /></span>
      <div className="min-w-0"><p className="text-xs font-semibold">You’re exploring in preview mode</p><p className="mt-0.5 text-[11px] text-muted-foreground">Sign in to generate, save and export your work.</p></div>
      <Button asChild size="sm" variant="outline" className="col-span-2 border-primary/25 bg-transparent text-primary hover:bg-primary/10 hover:text-primary sm:col-span-1"><Link to="/auth" search={draftId ? { draft: draftId } : {}}>Sign in to start creating<ArrowRight className="h-3.5 w-3.5" /></Link></Button>
    </div>
  );
}
