import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Clapperboard, Mic2, Megaphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { StudioArtwork } from "@/components/StudioArtwork";
import { useAuth } from "@/hooks/useAuth";
import { FIRST_PROJECTS, firstProjectKey, firstProjectSchema, type FirstProjectKind } from "@/lib/first-project";

export function FirstProjects({ initialKind }: { initialKind?: FirstProjectKind | undefined }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [kind, setKind] = useState<FirstProjectKind | null>(null);
  const [script, setScript] = useState("");
  const [format, setFormat] = useState<"16:9" | "9:16">("16:9");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [store, setStore] = useState("");
  const [seconds, setSeconds] = useState<15 | 30 | 60>(30);
  useEffect(() => { if (initialKind) setKind(initialKind); }, [initialKind]);
  function start() {
    if (!kind || !user) return;
    const parsed = firstProjectSchema.safeParse({ id: crypto.randomUUID(), kind, script, format, title, description, store, seconds });
    if (!parsed.success) { toast.error(parsed.error.issues[0]?.message ?? "Check your project details."); return; }
    try { sessionStorage.setItem(firstProjectKey(user.id), JSON.stringify(parsed.data)); }
    catch { toast.error("Your browser couldn't prepare this project. Allow website storage and try again."); return; }
    void navigate({ to: FIRST_PROJECTS[kind].destination });
    setKind(null);
  }
  const cards = [
    { kind: "video" as const, icon: Clapperboard, art: "video" as const, description: "Script → scenes → finished video", label: "Start a video" },
    { kind: "podcast" as const, icon: Mic2, art: "editor" as const, description: "Recording → clean sound → ready to share", label: "Start podcast cleanup" },
    { kind: "ad" as const, icon: Megaphone, art: "ad" as const, description: "Product → story → business ad", label: "Start a business ad" },
  ];
  return <section className="mt-8 border-b pb-8" aria-labelledby="first-project-heading">
    <h2 id="first-project-heading" className="font-display text-2xl font-semibold">Start your first project</h2>
    <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
      {cards.map(({ kind: value, icon: Icon, art, description: detail, label }) => <article key={value} className="min-w-0 overflow-hidden rounded-lg border bg-card p-3">
        <StudioArtwork variant={art} />
        <h3 className="mt-4 flex items-center gap-2 font-display text-lg font-semibold"><Icon className="h-4 w-4 shrink-0 text-primary" />{FIRST_PROJECTS[value].title}</h3>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">{detail}</p>
        <Button className="mt-4 w-full" variant="outline" onClick={() => setKind(value)}>{label}<ArrowRight className="h-4 w-4" /></Button>
      </article>)}
    </div>
    <Dialog open={kind !== null} onOpenChange={(open) => { if (!open) setKind(null); }}>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-lg">
        <DialogHeader><DialogTitle>{kind ? FIRST_PROJECTS[kind].title : "First project"}</DialogTitle><DialogDescription>{kind === "video" ? "Start with your narration. Choose the look and voice next." : kind === "ad" ? "Tell your product's story. Add photos and review the ad next." : "Bring your episode. Clean it up, listen back, then save a finished copy."}</DialogDescription></DialogHeader>
        <ol className="grid grid-cols-1 gap-2 border-y py-3 text-xs sm:grid-cols-3">{kind && FIRST_PROJECTS[kind].steps.map((step, i) => <li key={step} className="flex items-center gap-2"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-secondary text-primary">{i + 1}</span>{step}</li>)}</ol>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); start(); }}>
          {user && kind === "video" && <>
            <label className="block text-sm font-medium">Your narration<Textarea className="mt-2" value={script} onChange={(e) => setScript(e.target.value)} maxLength={60000} rows={6} placeholder="Write the words you want your audience to hear…" required /></label>
            <fieldset><legend className="mb-2 text-sm font-medium">Where will you share it?</legend><div className="flex flex-wrap gap-2">{([{ value: "16:9", label: "YouTube · landscape" }, { value: "9:16", label: "Shorts / Reels · vertical" }] as const).map((f) => <Button key={f.value} type="button" variant={format === f.value ? "default" : "outline"} aria-pressed={format === f.value} onClick={() => setFormat(f.value)}>{f.label}</Button>)}</div></fieldset>
          </>}
          {user && kind === "ad" && <>
            <label className="block text-sm font-medium">Product name<Input className="mt-2" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required /></label>
            <label className="block text-sm font-medium">What makes it special?<Textarea className="mt-2" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1500} rows={4} required /></label>
            <label className="block text-sm font-medium">Business name (optional)<Input className="mt-2" value={store} onChange={(e) => setStore(e.target.value)} maxLength={80} /></label>
            <fieldset><legend className="mb-2 text-sm font-medium">Ad length</legend><div className="flex flex-wrap gap-2">{([15, 30, 60] as const).map((n) => <Button key={n} type="button" aria-pressed={seconds === n} variant={seconds === n ? "default" : "outline"} onClick={() => setSeconds(n)}>{n} seconds</Button>)}</div></fieldset>
          </>}
          {kind === "podcast" && <p className="text-sm text-muted-foreground">Audio or video, up to 25 MB. Audio cleanup runs without extra AI credits; uploading includes transcription.</p>}
          {kind !== "podcast" && <p className="text-xs text-muted-foreground">No credits spent during setup. New accounts get a one-time free trial of 150 credits for a first project; review the cost before creating.</p>}
          {user ? <Button type="submit" className="w-full">{kind === "podcast" ? "Continue to upload" : kind === "ad" ? "Continue to product photos" : "Continue to Video Studio"}<ArrowRight className="h-4 w-4" /></Button> : <Button asChild className="w-full"><Link to="/auth" search={kind ? { project: kind } : {}}>Sign in to start creating<ArrowRight className="h-4 w-4" /></Link></Button>}
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}