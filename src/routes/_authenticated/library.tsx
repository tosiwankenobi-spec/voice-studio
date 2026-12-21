import { createFileRoute, Link } from "@tanstack/react-router";
import { privateSeoHead } from "@/lib/seo";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FileText, Trash2, Loader2, Pencil, Search, Plus, FolderOpen, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DeliverMedia } from "@/components/DeliverMedia";
import { ClientReview } from "@/components/ClientReview";
import { ShareClip } from "@/components/ShareClip";
import { matchesLibrarySearch } from "@/lib/delivery";
import { SiteHeader } from "@/components/SiteHeader";
import { supabase } from "@/integrations/supabase/client";
import {
  LOUDNESS_PRESETS,
  loudnessSummary,
  normalizeChannels,
  type LoudnessPresetId,
} from "@/lib/loudness";
import { encodeMp3Samples } from "@/lib/mp3";
import { download } from "@/lib/media-client";

export const Route = createFileRoute("/_authenticated/library")({
  head: () =>
    privateSeoHead("My Library — Vocalis by Verolane", "Your private Vocalis by Verolane library."),
  component: Library,
});

async function loadLibrary() {
  const [s, c, m] = await Promise.all([
    supabase.from("scripts").select("*").order("updated_at", { ascending: false }),
    supabase.from("clips").select("*").order("created_at", { ascending: false }),
    supabase.from("media").select("*").order("created_at", { ascending: false }),
  ]);
  if (s.error) throw s.error;
  if (c.error) throw c.error;
  if (m.error) throw m.error;
  const paths = [...c.data.map((x) => x.storage_path), ...m.data.map((x) => x.storage_path)];
  const signed = paths.length
    ? await supabase.storage.from("clips").createSignedUrls(paths, 3600)
    : { data: [] };
  const urls = new Map((signed.data ?? []).map((x) => [x.path, x.signedUrl]));
  return {
    scripts: s.data,
    clips: c.data.map((x) => ({ ...x, url: urls.get(x.storage_path) ?? "" })),
    media: m.data.map((x) => ({ ...x, url: urls.get(x.storage_path) ?? "" })),
  };
}

/** Download a clip loudness-normalized to a platform preset (free, in-browser). */
function NormalizedDownload({ url, title }: { url: string; title: string }) {
  const [preset, setPreset] = useState<LoudnessPresetId>("podcast");
  const [busy, setBusy] = useState(false);
  async function run() {
    if (!url) return;
    setBusy(true);
    const context = new AudioContext({ sampleRate: 44100 });
    try {
      const audio = await context.decodeAudioData(await (await fetch(url)).arrayBuffer());
      const normalized = normalizeChannels(
        Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)),
        context.sampleRate,
        preset,
      );
      const blob = encodeMp3Samples(normalized.channels, context.sampleRate);
      const base =
        title
          .replace(/[^\w\- ]+/g, "")
          .trim()
          .slice(0, 60) || "clip";
      download(URL.createObjectURL(blob), `${base} - ${preset}.mp3`);
      toast.success(loudnessSummary(normalized));
    } catch {
      toast.error("Couldn't normalize that clip — try the regular download.");
    } finally {
      await context.close().catch(() => undefined);
      setBusy(false);
    }
  }
  return (
    <span className="flex items-center gap-1">
      <select
        value={preset}
        onChange={(e) => setPreset(e.target.value as LoudnessPresetId)}
        aria-label="Normalized download loudness preset"
        title="Loudness preset (integrated LUFS, -1 dB peak ceiling)"
        className="h-8 rounded-md border bg-background px-1 text-xs"
      >
        {LOUDNESS_PRESETS.filter((p) => p.target !== null).map((p) => (
          <option key={p.id} value={p.id}>
            {p.id === "streaming"
              ? "-14 streaming"
              : p.id === "podcast"
                ? "-16 podcast"
                : "-23 broadcast"}
          </option>
        ))}
      </select>
      <Button
        size="icon"
        variant="ghost"
        aria-label="Download normalized MP3"
        title="Download normalized MP3 (integrated LUFS)"
        disabled={busy || !url}
        onClick={() => void run()}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Volume2 className="h-4 w-4" />}
      </Button>
    </span>
  );
}

function Library() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [view, setView] = useState("all");
  const { data, isLoading, error } = useQuery({ queryKey: ["library"], queryFn: loadLibrary });
  const scripts = (data?.scripts ?? []).filter((s) =>
    matchesLibrarySearch(search, s.title, s.content),
  );
  const clips = (data?.clips ?? []).filter((c) => matchesLibrarySearch(search, c.voice, c.text));
  const media = (data?.media ?? []).filter(
    (m) =>
      matchesLibrarySearch(search, m.prompt, m.kind) &&
      ((view !== "images" && view !== "video") ||
        m.kind === (view === "images" ? "image" : "video")),
  );
  const showScripts = view === "all" || view === "scripts";
  const showClips = view === "all" || view === "audio";
  const showMedia = view === "all" || view === "images" || view === "video";
  const found =
    (showScripts ? scripts.length : 0) +
    (showClips ? clips.length : 0) +
    (showMedia ? media.length : 0);

  async function delScript(id: string) {
    const { error } = await supabase.from("scripts").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    qc.invalidateQueries({ queryKey: ["library"] });
  }
  async function delMedia(id: string, path: string) {
    await supabase.storage.from("clips").remove([path]);
    const { error } = await supabase.from("media").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    qc.invalidateQueries({ queryKey: ["library"] });
  }
  async function delClip(id: string, path: string) {
    await supabase.storage.from("clips").remove([path]);
    const { error } = await supabase.from("clips").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    qc.invalidateQueries({ queryKey: ["library"] });
  }

  return (
    <div className="min-h-screen bg-background bg-glow font-sans">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 pb-16 pt-7 sm:px-5 sm:px-7 lg:px-9">
        <header className="flex flex-wrap items-center justify-between gap-5">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
              Your creative work
            </p>
            <h1 className="mt-2 font-display text-4xl font-bold">
              My <span className="text-primary">library</span>
            </h1>
          </div>
          <Button asChild>
            <Link to="/voice">
              <Plus className="h-4 w-4" />
              New project
            </Link>
          </Button>
        </header>
        <div className="mt-7 flex flex-wrap items-center justify-between gap-4 border-b pb-5">
          <Tabs value={view} onValueChange={setView} className="min-w-0 max-w-full">
            <TabsList
              aria-label="Library filters"
              className="h-11 max-w-full justify-start overflow-x-auto"
            >
              {[
                ["all", "All work"],
                ["scripts", "Scripts"],
                ["audio", "Audio"],
                ["video", "Videos"],
                ["images", "Images"],
              ].map(([value, label]) => (
                <TabsTrigger key={value} value={value ?? "all"} className="px-2.5 text-xs sm:px-3">
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <label className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Search library"
              placeholder="Find a script, voice or finished file"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-10"
            />
          </label>
        </div>
        {isLoading && <Loader2 className="mt-8 h-6 w-6 animate-spin text-primary" />}
        {error && <p className="mt-8 text-destructive">{(error as Error).message}</p>}
        {data && found === 0 && (
          <div className="py-14 text-center">
            <FolderOpen className="mx-auto h-8 w-8 text-muted-foreground" />
            <h2 className="mt-4 font-display text-xl">
              {search ? "No matching work" : "Nothing here yet"}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {search
                ? "Try another search or choose a different filter."
                : "Your saved creations will appear here."}
            </p>
            {search && (
              <Button variant="link" onClick={() => setSearch("")}>
                Clear search
              </Button>
            )}
          </div>
        )}
        {data && (
          <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-2">
            {showScripts && scripts.length > 0 && (
              <section className={`min-w-0 ${view === "scripts" ? "lg:col-span-2" : ""}`}>
                <h2 className="font-display text-lg font-bold">Scripts ({scripts.length})</h2>
                {scripts.length === 0 && (
                  <p className="mt-2 text-sm text-muted-foreground">No saved scripts yet.</p>
                )}
                <div className="mt-3 flex flex-col gap-3">
                  {scripts.map((s) => (
                    <div key={s.id} className="rounded-lg border bg-card p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2 font-semibold">
                          <FileText className="h-4 w-4 shrink-0 text-primary" />
                          <span className="break-words">{s.title}</span>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <Button asChild size="icon" variant="ghost" aria-label="Open in studio">
                            <Link to="/voice" search={{ script: s.id }}>
                              <Pencil className="h-4 w-4" />
                            </Link>
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Delete"
                            onClick={() => delScript(s.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                      <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{s.content}</p>
                      <p className="mt-2 text-xs text-muted-foreground">
                        {new Date(s.updated_at).toLocaleString()}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {showClips && clips.length > 0 && (
              <section className={`min-w-0 ${view === "audio" ? "lg:col-span-2" : ""}`}>
                <h2 className="font-display text-lg font-bold">Voice clips ({clips.length})</h2>
                {clips.length === 0 && (
                  <p className="mt-2 text-sm text-muted-foreground">No saved clips yet.</p>
                )}
                <div className="mt-3 flex flex-col gap-3">
                  {clips.map((c) => (
                    <div key={c.id} className="rounded-lg border bg-card p-4">
                      <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="min-w-0 break-words">
                          {c.voice} · {new Date(c.created_at).toLocaleString()}
                        </span>
                        <div className="flex shrink-0 gap-1">
                          <NormalizedDownload url={c.url} title={c.text.slice(0, 60) || c.voice} />
                          <ShareClip clipId={c.id} clipLabel={c.voice} />
                          <DeliverMedia
                            path={c.storage_path}
                            title={c.text.slice(0, 70) || c.voice}
                          />
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Delete"
                            title="Delete clip"
                            onClick={() => delClip(c.id, c.storage_path)}
                          >
                            <Trash2 className="h-4 w-4 hover:text-destructive" />
                          </Button>
                        </div>
                      </div>
                      <audio controls src={c.url} className="w-full" />
                      <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{c.text}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {showMedia && media.length > 0 && (
              <section className="min-w-0 lg:col-span-2">
                <h2 className="font-display text-lg font-bold">
                  {view === "video" ? "Videos" : view === "images" ? "Images" : "Images & videos"} (
                  {media.length})
                </h2>
                {media.length === 0 && (
                  <p className="mt-2 text-sm text-muted-foreground">
                    No saved images or videos yet.
                  </p>
                )}
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {media.map((m) => (
                    <div key={m.id} className="min-w-0 overflow-hidden rounded-lg border bg-card">
                      {m.kind === "video" ? (
                        <video src={m.url} controls className="aspect-video w-full object-cover" />
                      ) : (
                        <img
                          src={m.url}
                          alt={m.prompt}
                          className="aspect-video w-full object-cover"
                        />
                      )}
                      <div className="flex items-start justify-between gap-2 p-3 text-xs text-muted-foreground">
                        <span className="line-clamp-2">{m.prompt || m.kind}</span>
                        <div className="flex shrink-0 gap-2">
                          <DeliverMedia
                            path={m.storage_path}
                            title={m.prompt || `Vocalis ${m.kind}`}
                          />
                          {m.kind === "video" && (
                            <ClientReview mediaId={m.id} title={m.prompt || "Video review"} />
                          )}
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Delete"
                            title="Delete file"
                            onClick={() => delMedia(m.id, m.storage_path)}
                          >
                            <Trash2 className="h-4 w-4 hover:text-destructive" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
