import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Copy, Loader2, MessageSquare, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { formatTimestamp, reviewPath } from "@/lib/review";

/** Owner view: make a private review link for one video and read, resolve or delete reviewer comments. */
export function ClientReview({ mediaId, title }: { mediaId: string; title: string }) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const key = ["review-link", mediaId];
  const link = useQuery({
    queryKey: key,
    enabled: open,
    refetchInterval: open ? 15_000 : false,
    queryFn: async () => {
      const { data, error } = await supabase.from("review_links").select("id, token, active, title").eq("media_id", mediaId).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const c = await supabase.from("review_comments").select("id, author_name, at_seconds, body, resolved").eq("review_id", data.id).order("at_seconds");
      if (c.error) throw c.error;
      return { ...data, comments: c.data };
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : "Something went wrong. Try again.");
  const create = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("review_links").insert({ media_id: mediaId, title: title.slice(0, 80) || "Video review" });
      if (error) throw new Error("Couldn't create the review link. Try again.");
    },
    onSuccess: refresh, onError: fail,
  });
  const update = useMutation({
    mutationFn: async (fn: () => PromiseLike<{ error: unknown }>) => { const { error } = await fn(); if (error) throw new Error("Couldn't save that change. Try again."); },
    onSuccess: refresh, onError: fail,
  });
  const url = link.data && typeof window !== "undefined" ? `${window.location.origin}${reviewPath(link.data.token)}` : "";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="icon" variant="ghost" aria-label="Client review" title="Client review"><MessageSquare className="h-4 w-4" /></Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Client review</DialogTitle>
          <DialogDescription>Anyone with the link can watch this video and leave comments at exact moments. They can't edit or download your work from Vocalis.</DialogDescription>
        </DialogHeader>
        {link.isLoading ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        : !link.data ? (
          <Button onClick={() => create.mutate()} disabled={create.isPending}>
            {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />} Create review link
          </Button>
        ) : (
          <div className="grid min-w-0 gap-3">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <input readOnly value={url} aria-label="Review link" className="h-9 min-w-0 rounded-md border bg-background px-2 text-xs" />
              <Button size="sm" variant="outline" disabled={!link.data.active} onClick={() => { void navigator.clipboard.writeText(url).then(() => toast.success("Review link copied.")); }}><Copy className="h-4 w-4" /> Copy</Button>
            </div>
            <label className="flex items-center justify-between gap-2 text-sm">
              <span>{link.data.active ? "Link is on" : "Link is off — reviewers can't open it"}</span>
              <Switch aria-label="Review link on" checked={link.data.active} onCheckedChange={(v) => { const id = link.data!.id; update.mutate(() => supabase.from("review_links").update({ active: v }).eq("id", id)); }} />
            </label>
            <h3 className="font-display font-bold">Comments ({link.data.comments.length})</h3>
            {link.data.comments.length === 0 && <p className="text-sm text-muted-foreground">No comments yet. Send the link to your client.</p>}
            <ul className="grid gap-2">
              {link.data.comments.map((c) => (
                <li key={c.id} className={`rounded-xl bg-muted p-3 text-sm ${c.resolved ? "opacity-60" : ""}`}>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                    <span className="min-w-0 truncate text-xs"><span className="font-mono font-semibold text-primary">{formatTimestamp(Number(c.at_seconds))}</span> · <span className="font-semibold">{c.author_name}</span></span>
                    <span className="flex shrink-0 gap-1">
                      <Button size="icon" variant="ghost" aria-label={c.resolved ? "Reopen comment" : "Resolve comment"} title={c.resolved ? "Reopen" : "Mark resolved"} onClick={() => update.mutate(() => supabase.from("review_comments").update({ resolved: !c.resolved }).eq("id", c.id))}><Check className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" aria-label="Delete comment" title="Delete comment" onClick={() => update.mutate(() => supabase.from("review_comments").delete().eq("id", c.id))}><Trash2 className="h-4 w-4" /></Button>
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words">{c.body}</p>
                </li>
              ))}
            </ul>
            <Button variant="ghost" size="sm" disabled={link.isFetching} onClick={() => void link.refetch()}>{link.isFetching && <Loader2 className="h-4 w-4 animate-spin" />}Refresh comments</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
