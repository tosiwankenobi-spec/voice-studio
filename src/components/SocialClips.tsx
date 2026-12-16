import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Clapperboard, Download, Loader2, Play, Save, Square, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useExportOptions, SrtButton } from "@/components/ExportOptions";
import { clipWords, suggestClips, type SocialClip } from "@/lib/social-clips";
import { encodeWav, renderSegments, type Word } from "@/lib/audio";
import { exportVideo, type RenderScene } from "@/lib/video-export";
import { saveVideo } from "@/lib/library";
import { download } from "@/lib/media-client";
import { notifyVocalisCompletion } from "@/lib/push-client";

export function SocialClips({ file, sourceUrl, words }: { file: File; sourceUrl: string; words: Word[] }) {
  const [clips, setClips] = useState<SocialClip[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [finished, setFinished] = useState<{ id: string; url: string; blob: Blob } | null>(null);
  const [active, setActive] = useState<SocialClip | null>(null);
  const media = useRef<HTMLMediaElement | null>(null);
  const controller = useRef<AbortController | null>(null);
  const decoded = useRef<AudioBuffer | null>(null);
  const exp = useExportOptions({ format: "9:16", captions: "karaoke" });
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => () => { if (finished) URL.revokeObjectURL(finished.url); }, [finished]);

  function update(id: string, change: Partial<SocialClip>) {
    media.current?.pause();
    setActive(null);
    setFinished(null);
    setClips((all) => all.map((c) => c.id === id ? { ...c, ...change } : c));
  }
  function scene(clip: SocialClip): RenderScene {
    const timed = clipWords(words, clip.start, clip.end);
    return { seconds: clip.end - clip.start, words: timed, text: timed.map((w) => w.w).join(" ") };
  }
  async function preview(clip: SocialClip) {
    try {
      scene(clip);
      const player = media.current;
      if (!player) return;
      if (clip.end > player.duration) throw new Error("The clip ends after the recording.");
      player.currentTime = clip.start;
      setActive(clip);
      await player.play();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't play this clip."); }
  }
  async function produce(clip: SocialClip) {
    const abort = new AbortController();
    controller.current = abort;
    setBusy(clip.id); setStatus("Preparing your clip…"); setFinished(null);
    media.current?.pause(); setActive(null);
    let audioUrl: string | null = null;
    try {
      const selected = scene(clip);
      if (!clip.title.trim()) throw new Error("Give this clip a title first.");
      if (!decoded.current) {
        const context = new AudioContext();
        try { decoded.current = await context.decodeAudioData(await file.arrayBuffer()); }
        finally { await context.close(); }
      }
      const buffer = decoded.current;
      if (clip.end > buffer.duration) throw new Error("The clip ends after the recording.");
      abort.signal.throwIfAborted();
      const trimmed = await renderSegments(buffer, [{ id: clip.id, start: clip.start, end: clip.end }]);
      audioUrl = URL.createObjectURL(encodeWav(trimmed));
      let image: string | undefined;
      if (!file.type.startsWith("video/")) {
        const canvas = document.createElement("canvas"); canvas.width = 1080; canvas.height = 1920;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Video export isn't available in this browser.");
        const theme = getComputedStyle(document.documentElement);
        ctx.fillStyle = theme.getPropertyValue("--background").trim(); ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = theme.getPropertyValue("--primary").trim();
        for (let i = 0; i < 25; i++) { const h = 40 + Math.abs(Math.sin(i * 1.7)) * 210; ctx.fillRect(110 + i * 35, 550 - h / 2, 14, h); }
        image = canvas.toDataURL("image/png");
      }
      setStatus("Exporting your clip — keep this page open…");
      const blob = await exportVideo([{ ...selected, audio: audioUrl, ...(image ? { image } : { video: sourceUrl, videoStart: clip.start }) }], () => {}, { ...exp.options, badge: clip.title, signal: abort.signal });
      setFinished({ id: clip.id, url: URL.createObjectURL(blob), blob });
      toast.success("Clip ready to review");
      notifyVocalisCompletion("export", "/editor");
    } catch (e) { if (!(e instanceof DOMException && e.name === "AbortError")) toast.error(e instanceof Error ? e.message : "Couldn't export this clip."); }
    finally { if (audioUrl) URL.revokeObjectURL(audioUrl); setBusy(null); setStatus(""); }
  }
  return <section className="mt-8 border-t pt-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-display text-2xl font-bold">Social clips</h2><p className="mt-1 text-sm text-muted-foreground">From your original recording · no extra AI credits</p></div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!!busy || !words.length} onClick={() => { setFinished(null); setClips(suggestClips(words)); }}><Clapperboard className="h-4 w-4" />Suggest moments</Button>
        <Button variant="outline" disabled={!!busy} onClick={() => setClips((all) => [...all, { id: crypto.randomUUID(), title: "New clip", start: 0, end: Math.min(30, words.at(-1)?.e ?? 5) }])}><Plus className="h-4 w-4" />Add clip</Button>
      </div>
    </div>
    {clips.length > 0 && <div className="mt-5 space-y-5">
      {file.type.startsWith("video/") ? <video ref={(el) => { media.current = el; }} src={sourceUrl} playsInline controls className="max-h-80 w-full bg-muted" onTimeUpdate={() => { if (active && media.current && media.current.currentTime >= active.end) { media.current.pause(); setActive(null); } }} /> : <audio ref={(el) => { media.current = el; }} src={sourceUrl} controls className="w-full" onTimeUpdate={() => { if (active && media.current && media.current.currentTime >= active.end) { media.current.pause(); setActive(null); } }} />}
      {clips.map((clip) => <article key={clip.id} className="grid min-w-0 gap-3 border-b pb-5 md:grid-cols-[1fr_100px_100px_auto]">
        <label className="min-w-0 text-sm">Clip title<Input value={clip.title} maxLength={80} disabled={!!busy} onChange={(e) => update(clip.id, { title: e.target.value })} /></label>
        <label className="text-sm">Start (seconds)<Input type="number" min={0} step={0.1} value={clip.start} disabled={!!busy} onChange={(e) => update(clip.id, { start: Number(e.target.value) })} /></label>
        <label className="text-sm">End (seconds)<Input type="number" min={0} step={0.1} value={clip.end} disabled={!!busy} onChange={(e) => update(clip.id, { end: Number(e.target.value) })} /></label>
        <div className="flex flex-wrap items-end gap-2"><Button variant="outline" disabled={!!busy} onClick={() => void preview(clip)}><Play className="h-4 w-4" />Preview</Button><Button disabled={!!busy} onClick={() => void produce(clip)}>{busy === clip.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clapperboard className="h-4 w-4" />}Export clip</Button><Button variant="ghost" disabled={!!busy} onClick={() => { setClips((all) => all.filter((c) => c.id !== clip.id)); setFinished(null); }}>Remove</Button></div>
        <p className="text-sm text-muted-foreground md:col-span-4">{words.filter((w) => w.e > clip.start && w.s < clip.end).map((w) => w.w).join(" ")}</p>
      </article>)}
      <div className={busy ? "pointer-events-none opacity-60" : ""}>{exp.panel}</div>
      {busy && <div role="status" className="flex flex-wrap items-center gap-3 text-sm"><Loader2 className="h-4 w-4 animate-spin" />{status}<Button variant="outline" onClick={() => controller.current?.abort()}><Square className="h-4 w-4" />Cancel</Button></div>}
      {finished && <div className="space-y-3"><video src={finished.url} controls playsInline className="max-h-96 w-full bg-muted" aria-label="Finished social clip" /><div className="flex flex-wrap gap-2"><Button onClick={() => download(finished.url, `vocalis-social-clip.${finished.blob.type.includes("mp4") ? "mp4" : "webm"}`)}><Download className="h-4 w-4" />Download</Button><Button variant="outline" disabled={!!busy} onClick={async () => { setBusy("save"); try { await saveVideo(finished.blob, clips.find((c) => c.id === finished.id)?.title ?? "Social clip"); toast.success("Clip saved to My Library"); } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't save this clip."); } finally { setBusy(null); } }}><Save className="h-4 w-4" />Save to My Library</Button>{clips.filter((c) => c.id === finished.id).map((c) => <SrtButton key={c.id} scenes={[scene(c)]} options={exp.options} name="vocalis-social-clip" />)}</div></div>}
    </div>}
  </section>;
}