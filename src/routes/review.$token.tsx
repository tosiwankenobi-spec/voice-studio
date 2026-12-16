import { useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getReview, postReviewComment } from "@/lib/review.functions";
import { clampMoment, formatTimestamp, reviewTokenSchema } from "@/lib/review";

export const Route = createFileRoute("/review/$token")({
  head: () => ({
    meta: [
      { title: "Client review — Vocalis by Verolane" },
      { name: "description", content: "Watch a private video and leave comments at exact moments." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Client review — Vocalis by Verolane" },
      { property: "og:description", content: "Watch a private video and leave comments at exact moments." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ReviewPage,
});

function ReviewPage() {
  const { token } = Route.useParams();
  const valid = reviewTokenSchema.safeParse(token).success;
  const load = useServerFn(getReview);
  const post = useServerFn(postReviewComment);
  const qc = useQueryClient();
  const video = useRef<HTMLVideoElement>(null);
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [at, setAt] = useState(0);
  const review = useQuery({ queryKey: ["review", token], enabled: valid, queryFn: () => load({ data: { token } }), retry: false });
  const send = useMutation({
    mutationFn: () => post({ data: { token, name, body, at } }),
    onSuccess: () => { setBody(""); toast.success("Comment added."); void qc.invalidateQueries({ queryKey: ["review", token] }); },
    onError: (e) => toast.error(e instanceof Error && !e.message.startsWith("[") ? e.message : "Couldn't save your comment. Try again."),
  });
  const seek = (s: number) => { if (video.current) { video.current.currentTime = s; void video.current.play().catch(() => {}); } };

  return (
    <main className="min-h-screen bg-background bg-glow px-4 py-8">
      <div className="mx-auto max-w-5xl">
        <p className="font-display text-sm font-bold text-primary">Vocalis · Client review</p>
        {!valid || review.isError ? (
          <div className="mt-6 rounded-2xl border bg-card p-6">
            <h1 className="font-display text-2xl font-bold">This review link isn't available</h1>
            <p className="mt-2 text-sm text-muted-foreground">Ask the person who sent it for a new link.</p>
          </div>
        ) : !review.data ? (
          <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Opening the video…</p>
        ) : (
          <>
            <h1 className="mt-2 font-display text-2xl font-bold sm:text-3xl">{review.data.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">Pause where you want to comment, then write your note. You can watch and comment, but not change the video.</p>
            <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="min-w-0">
                <video ref={video} src={review.data.videoUrl} controls playsInline aria-label="Video to review"
                  className="w-full rounded-2xl border bg-black"
                  onTimeUpdate={(e) => setAt(clampMoment(e.currentTarget.currentTime, e.currentTarget.duration))} />
                <form className="mt-4 grid gap-2 rounded-2xl border bg-card p-4" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
                  <label className="grid gap-1 text-xs font-semibold">Your name
                    <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sam from Northwind" />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold">Comment at {formatTimestamp(at)}
                    <Textarea value={body} maxLength={1000} rows={3} onChange={(e) => setBody(e.target.value)} placeholder="What should change here?" />
                  </label>
                  <Button type="submit" disabled={send.isPending || !name.trim() || !body.trim()}>
                    {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />}
                    {send.isPending ? "Saving…" : `Add comment at ${formatTimestamp(at)}`}
                  </Button>
                </form>
              </div>
              <section className="min-w-0 rounded-2xl border bg-card p-4">
                <h2 className="font-display text-lg font-bold">Comments ({review.data.comments.length})</h2>
                {review.data.comments.length === 0 && <p className="mt-2 text-sm text-muted-foreground">No comments yet. Be the first.</p>}
                <ul className="mt-3 grid gap-2">
                  {review.data.comments.map((c) => (
                    <li key={c.id} className="rounded-xl bg-muted p-3 text-sm">
                      <button type="button" className="font-mono text-xs font-semibold text-primary underline" onClick={() => seek(c.at_seconds)}>{formatTimestamp(c.at_seconds)}</button>
                      <span className="ml-2 text-xs font-semibold">{c.author_name}</span>
                      {c.resolved && <span className="ml-2 text-xs text-muted-foreground">· Resolved</span>}
                      <p className="mt-1 whitespace-pre-wrap break-words">{c.body}</p>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
