import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Download, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSharedClip } from "@/lib/share.functions";
import { SHARE_DEAD_END, shareDownloadName, shareTokenSchema } from "@/lib/share";

export const Route = createFileRoute("/share/$token")({
  head: () => ({
    meta: [
      { title: "Shared clip — Vocalis by Verolane" },
      { name: "description", content: "Listen to a clip shared from Vocalis." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Shared clip — Vocalis by Verolane" },
      { property: "og:description", content: "Listen to a clip shared from Vocalis." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SharePage,
});

function SharePage() {
  const { token } = Route.useParams();
  const valid = shareTokenSchema.safeParse(token).success;
  const load = useServerFn(getSharedClip);
  const clip = useQuery({
    queryKey: ["shared-clip", token],
    enabled: valid,
    queryFn: () => load({ data: { token } }),
    retry: false,
    staleTime: Infinity,
  });

  async function download() {
    if (!clip.data) return;
    const name = shareDownloadName(clip.data.label, clip.data.ext);
    try {
      const blob = await (await fetch(clip.data.audioUrl)).blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      window.open(clip.data.audioUrl, "_blank", "noopener");
    }
  }

  const aiLabelled = /ai-generated/i.test(`${clip.data?.label ?? ""} ${clip.data?.text ?? ""}`);

  return (
    <main className="min-h-screen bg-background bg-glow px-4 py-10 font-sans">
      <div className="mx-auto max-w-2xl">
        <p className="font-display text-sm font-bold text-primary">Vocalis by Verolane</p>
        {!valid || clip.isError ? (
          <div className="mt-6 rounded-2xl border bg-card p-6">
            <h1 className="font-display text-2xl font-bold">{SHARE_DEAD_END}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Ask the person who sent it for a new link.
            </p>
          </div>
        ) : !clip.data ? (
          <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Opening the clip…
          </p>
        ) : (
          <section className="mt-6 rounded-2xl border bg-card p-6">
            <h1 className="break-words font-display text-2xl font-bold sm:text-3xl">
              {clip.data.label}
            </h1>
            {aiLabelled && (
              <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                <Sparkles className="h-3.5 w-3.5" /> AI-generated audio
              </p>
            )}
            {clip.data.note && (
              <p className="mt-3 whitespace-pre-wrap break-words text-sm">{clip.data.note}</p>
            )}
            <audio
              controls
              src={clip.data.audioUrl}
              className="mt-5 w-full"
              aria-label={`Play ${clip.data.label}`}
            />
            {clip.data.text && (
              <p className="mt-4 whitespace-pre-wrap break-words text-sm text-muted-foreground">
                {clip.data.text}
              </p>
            )}
            {clip.data.allowDownload && (
              <Button type="button" className="mt-5" onClick={() => void download()}>
                <Download className="h-4 w-4" /> Download audio
              </Button>
            )}
          </section>
        )}
        <footer className="mt-8 rounded-2xl border bg-card p-5 text-sm">
          <p className="font-display font-bold">Made with Vocalis</p>
          <p className="mt-1 text-muted-foreground">
            Write it, voice it, edit it, caption it, dub it — with the exact credit cost shown
            before you spend a single one.
          </p>
          <Button asChild size="sm" className="mt-3">
            <Link to="/">Try Vocalis free</Link>
          </Button>
        </footer>
      </div>
    </main>
  );
}
