import { speechUnits } from "@/lib/costs";
import { publicSeoHead } from "@/lib/seo";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Download, Sparkles, Wand2, AudioLines, Loader2, Star, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { ScriptGenerator } from "@/components/ScriptGenerator";
import { SiteHeader } from "@/components/SiteHeader";
import { AISignIn } from "@/components/AISignIn";
import { useAuth } from "@/hooks/useAuth";
import { saveClip, saveScript } from "@/lib/library";
import { supabase } from "@/integrations/supabase/client";
import { askClaude, generateSpeech, speakWithLibraryVoice, VOICES } from "@/lib/studio.functions";
import { VoiceLibrary } from "@/components/VoiceLibrary";
import { elevenIdOf, isElevenSelection } from "@/lib/voice-library";
import { LineTakes } from "@/components/LineTakes";
import { CostHint } from "@/components/CostHint";
import { FREE_PREVIEW_CHARS } from "@/lib/costs";
import { sentences } from "@/lib/take-delivery";
import { taggedDownloadUrl } from "@/lib/ai-tag";
import { download } from "@/lib/media-client";
import { PronunciationHints } from "@/components/PronunciationHints";
import { Checkbox } from "@/components/ui/checkbox";
import { usePronunciationDictionary } from "@/hooks/usePronunciation";
import { applyPronunciationsDetailed, dictionaryAppliedNote } from "@/lib/pronunciation";
import { VoicePresets } from "@/components/VoicePresets";
import { EmotionTagPicker } from "@/components/EmotionTagPicker";
import { VoiceDesign } from "@/components/VoiceDesign";
import { SoundsPanel } from "@/components/SoundsPanel";
import { previewSlice, spokenChars, spokenText } from "@/lib/emotion-tags";
import { captionFile, type CharacterAlignment, type TimedWord } from "@/lib/captions";
import { notifyVocalisCompletion } from "@/lib/push-client";
import { readVeraSetup, veraSetupKey } from "@/lib/vera-actions";
import { useVoiceFavs } from "@/hooks/useVoiceFavs";
import { isFavourite, voiceKindOf, type VoiceRef } from "@/lib/voice-favs";
import { VoiceCompare } from "@/components/VoiceCompare";
import { ScriptHistory } from "@/components/ScriptHistory";
import { useScriptVersions } from "@/hooks/useScriptVersions";
import { restorePlan, shouldSnapshot, type ScriptVersion } from "@/lib/script-versions";

export const Route = createFileRoute("/voice")({
  validateSearch: (s: Record<string, unknown>): { script?: string; idea?: string } => ({
    ...(typeof s["script"] === "string" ? { script: s["script"] as string } : {}),
    ...(typeof s["idea"] === "string" ? { idea: s["idea"] as string } : {}),
  }),
  head: () =>
    publicSeoHead({
      title: "AI Voiceovers — Vocalis by Verolane",
      description:
        "Create and direct natural AI voiceovers in Vocalis by Verolane, one line at a time.",
      path: "/voice",
    }),
  component: Studio,
});

const QUICK = [
  "Polish for voiceover",
  "Make it shorter",
  "Make it more energetic",
  "Write a 30-second podcast intro",
];
const STYLES = [
  "",
  "Say warmly",
  "Say with excitement",
  "Say calmly and slowly",
  "Say like a news anchor",
  "Whisper",
];

type Take = {
  id: string;
  url: string;
  voice: string;
  text: string;
  words?: TimedWord[];
  alignment?: CharacterAlignment | null;
};

async function downloadCaptions(t: Take, format: "srt" | "vtt") {
  let seconds = 0;
  if (!t.words?.length) {
    seconds = await new Promise<number>((res) => {
      const a = new Audio(t.url);
      a.onloadedmetadata = () => res(isFinite(a.duration) ? a.duration : 0);
      a.onerror = () => res(0);
    });
  }
  const body = captionFile({
    text: t.text,
    seconds,
    words: t.words,
    alignment: t.alignment,
    format,
  });
  const url = URL.createObjectURL(
    new Blob([body], { type: format === "vtt" ? "text/vtt" : "application/x-subrip" }),
  );
  download(url, `vocalis-captions.${format}`);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function Studio() {
  const { script: scriptParam, idea } = Route.useSearch();
  const speak = useServerFn(generateSpeech);
  const speakLibrary = useServerFn(speakWithLibraryVoice);
  const [libraryName, setLibraryName] = useState("");
  const claude = useServerFn(askClaude);
  const [text, setText] = useState(idea ?? "");
  // Lines & takes re-segments the script; feeding it the deferred text
  // keeps typing in the editor urgent and lets the line list catch up
  // between keystrokes instead of blocking each one on a long script.
  const deferredText = useDeferredValue(text);
  const [voice, setVoice] = useState<string>("Kore");
  const [style, setStyle] = useState("");
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState<"voice" | "claude" | "preview" | null>(null);
  const [useDictionary, setUseDictionary] = useState(true);
  const dictionary = usePronunciationDictionary();
  // Estimates count the substituted spoken text, exactly like the server ledger.
  const pronounced = applyPronunciationsDetailed(
    spokenText(text),
    useDictionary ? dictionary.entries : [],
  );
  const [takes, setTakes] = useState<Take[]>([]);
  // Finished-voiceover notice: persistent until dismissed (a toast was
  // easy to miss), and the new take scrolls into view highlighted.
  const [finished, setFinished] = useState<{ takeId: string; label: string } | null>(null);
  useEffect(() => {
    if (!finished) return;
    document
      .getElementById(`take-${finished.takeId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [finished]);
  const { user } = useAuth();
  const voiceFavs = useVoiceFavs(user?.id);
  const favState = { favourites: voiceFavs.favourites, recents: voiceFavs.recents };
  const currentRef: VoiceRef = {
    sel: voice,
    name: libraryName || voice,
    kind: voiceKindOf(voice),
  };
  const [scriptId, setScriptId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const loaded = useRef(false);
  const scriptRef = useRef<HTMLTextAreaElement>(null);

  function insertTag(tag: string) {
    const el = scriptRef.current;
    const insert = `[${tag}] `;
    if (!el) {
      setText((t) => `${insert}${t}`);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? start;
    const next = text.slice(0, start) + insert + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + insert.length;
      el.setSelectionRange(pos, pos);
    });
  }
  const saving = useRef<Promise<string> | null>(null);
  const scriptIdRef = useRef<string | null>(null);
  // Version history: snapshot the previous saved text before autosave
  // overwrites it (material edits, throttled; big deletions always).
  const scriptVersions = useScriptVersions(user?.id);
  const lastSavedTextRef = useRef<string | null>(null);
  const lastSnapshotRef = useRef<{ atMs: number; text: string } | null>(null);
  async function ensureScript() {
    if (saving.current) return saving.current;
    const existingId = scriptIdRef.current;
    if (
      existingId &&
      shouldSnapshot({
        previousSaved: lastSavedTextRef.current,
        nextText: text,
        lastSnapshotAtMs: lastSnapshotRef.current?.atMs ?? null,
        lastSnapshotText: lastSnapshotRef.current?.text ?? null,
        nowMs: Date.now(),
      })
    ) {
      scriptVersions.snapshot(existingId, lastSavedTextRef.current!, "autosave");
      lastSnapshotRef.current = { atMs: Date.now(), text: lastSavedTextRef.current! };
    }
    const promise = saveScript(text, existingId);
    saving.current = promise;
    try {
      const id = await promise;
      scriptIdRef.current = id;
      setScriptId(id);
      lastSavedTextRef.current = text;
      setSaveState("saved");
      return id;
    } finally {
      saving.current = null;
    }
  }

  function restoreVersion(version: ScriptVersion) {
    const plan = restorePlan(text, version.text);
    // Snapshot current editor text first so the restore is undoable.
    if (plan.snapshotCurrent) scriptVersions.snapshot(scriptIdRef.current, text, "restore");
    setText(plan.nextText);
    toast.success("Version restored into the editor. Your previous text is in the history list.");
  }

  // Vera action-mode setup: account-scoped session handoff, consumed once.
  const veraApplied = useRef(false);
  useEffect(() => {
    if (!user || veraApplied.current) return;
    const seed = readVeraSetup(sessionStorage.getItem(veraSetupKey(user.id)), "voice");
    if (!seed) return;
    veraApplied.current = true;
    sessionStorage.removeItem(veraSetupKey(user.id));
    if (seed.script) setText(seed.script);
    setVoice(seed.voice);
    toast.success("Vera set this up for you — review, then generate when ready");
  }, [user]);

  // Open a saved script from the library
  useEffect(() => {
    if (!scriptParam || !user) return;
    let cancelled = false;
    supabase
      .from("scripts")
      .select("id, content")
      .eq("id", scriptParam)
      .maybeSingle()
      .then(({ data }) => {
        if (data && !cancelled) {
          loaded.current = true;
          setScriptId(data.id);
          scriptIdRef.current = data.id;
          lastSavedTextRef.current = data.content;
          setText(data.content);
          setSaveState("saved");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [scriptParam, user]);

  // Auto-save the script while signed in
  useEffect(() => {
    if (!user || !text.trim()) return;
    if (loaded.current) {
      loaded.current = false;
      return;
    }
    setSaveState("saving");
    const t = setTimeout(async () => {
      try {
        await ensureScript();
        setSaveState("saved");
      } catch {
        setSaveState("idle");
      }
    }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, user]);

  async function runClaude(instruction: string) {
    if (!user) {
      toast.error("Sign in to use AI tools.");
      return;
    }
    setBusy("claude");
    try {
      const r = await claude({ data: { text, instruction } });
      setText(r.text);
      setAsk("");
      toast.success("Claude updated your script");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Claude failed");
    } finally {
      setBusy(null);
    }
  }

  // Preview keeps leading emotion tags so direction is audible; tags
  // themselves never count toward the free-preview character cap.
  const firstSentence = previewSlice(text, FREE_PREVIEW_CHARS);

  async function runPreview() {
    if (!user) {
      toast.error("Sign in to preview voices.");
      return;
    }
    setFinished(null);
    setBusy("preview");
    try {
      const r = isElevenSelection(voice)
        ? await speakLibrary({
            data: {
              text: firstSentence,
              voiceId: elevenIdOf(voice)!,
              preview: true,
              useDictionary,
            },
          })
        : await speak({
            data: { text: firstSentence, voice, style, preview: true, useDictionary },
          });
      const url = `data:${r.mime};base64,${r.audio}`;
      const takeId = crypto.randomUUID();
      setTakes((t) => [
        {
          id: takeId,
          url,
          voice: `${libraryName || voice} · free preview`,
          text: firstSentence,
          words: r.words,
          alignment: r.alignment,
        },
        ...t,
      ]);
      setFinished({ takeId, label: "Free preview ready — it's the highlighted take below." });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setBusy(null);
    }
  }

  async function runVoice() {
    if (!user) {
      toast.error("Sign in to generate speech.");
      return;
    }
    setFinished(null);
    setBusy("voice");
    try {
      const r = isElevenSelection(voice)
        ? await speakLibrary({ data: { text, voiceId: elevenIdOf(voice)!, useDictionary } })
        : await speak({ data: { text, voice, style, useDictionary } });
      const url = `data:${r.mime};base64,${r.audio}`;
      const takeId = crypto.randomUUID();
      setTakes((t) => [
        {
          id: takeId,
          url,
          voice: libraryName || voice,
          text,
          words: r.words,
          alignment: r.alignment,
        },
        ...t,
      ]);
      setFinished({
        takeId,
        label: "Your voiceover is ready — it's the highlighted take below, saving to My Library.",
      });
      notifyVocalisCompletion("generation", "/voice");
      voiceFavs.noteUsed(currentRef);
      if (user) {
        saveClip({
          dataUrl: url,
          voice: libraryName || voice,
          text,
          scriptId,
          alignment: r.alignment,
        })
          .then(() => toast.success("Clip saved to your library"))
          .catch((e) => toast.error(e instanceof Error ? e.message : "Couldn't save clip"));
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setBusy(null);
    }
  }

  const title = text.trim() ? text.trim().split(/\s+/).slice(0, 7).join(" ") : "Untitled voiceover";
  const savedLabel = !user
    ? "Preview mode"
    : saveState === "saving"
      ? "Saving…"
      : saveState === "saved"
        ? "Saved just now"
        : "Auto-saves as you type";

  return (
    <div className="min-h-screen bg-background font-sans">
      <SiteHeader />
      <main className="mx-auto max-w-[1500px] px-4 pb-20 pt-7 sm:px-5 sm:px-7 lg:px-9">
        <header className="flex flex-wrap items-center justify-between gap-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              <span>Vocalis Voice</span>
              <span className="h-1 w-1 rounded-full bg-border" />
              <span className="normal-case tracking-normal">{savedLabel}</span>
            </div>
            <h1 className="mt-2 max-w-3xl truncate font-display text-3xl font-semibold tracking-[-0.04em] md:text-[38px]">
              {title}
            </h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={!!busy || !firstSentence || !user}
              onClick={runPreview}
            >
              {busy === "preview" && <Loader2 className="h-4 w-4 animate-spin" />}
              Preview first line{" "}
              <span className="rounded-md bg-accent/10 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-accent">
                Free
              </span>
            </Button>
            <Button
              disabled={!takes[0]}
              onClick={async () => {
                const latest = takes[0];
                if (latest) download(await taggedDownloadUrl(latest.url), "vocalis-voiceover.wav");
              }}
            >
              <Download className="h-4 w-4" />
              Export audio
            </Button>
          </div>
        </header>
        {!user && <AISignIn />}
        <section className="studio-panel mt-6 flex flex-wrap items-center gap-2 p-2.5">
          <span className="flex items-center gap-2 px-2 text-xs font-semibold text-creative">
            <Sparkles className="h-4 w-4" />
            AI script tools
          </span>
          <span className="mx-1 hidden h-5 w-px bg-border sm:block" />
          {QUICK.map((q) => (
            <Button
              key={q}
              size="sm"
              variant="ghost"
              className="rounded-lg bg-surface text-[11px] text-muted-foreground hover:text-foreground"
              disabled={!!busy || !user}
              onClick={() => runClaude(q)}
            >
              {q}
            </Button>
          ))}
        </section>
        <div className="mt-5 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0">
            <section className="studio-panel overflow-hidden">
              <div className="flex items-center justify-between gap-3 border-b bg-surface/50 px-5 py-4">
                <div>
                  <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                    Your words
                  </p>
                  <h2 className="mt-1 font-display text-xl font-semibold">Script editor</h2>
                </div>
                <span className="rounded-full bg-secondary px-2.5 py-1 font-mono text-[10px] text-muted-foreground">
                  {spokenChars(text).toLocaleString()} spoken / 50,000
                </span>
              </div>
              <Textarea
                ref={scriptRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-label="Script editor"
                placeholder="Start writing here, paste your script, or let Claude draft it for you…"
                className="min-h-64 resize-y rounded-none border-0 bg-transparent px-6 py-6 text-[18px] leading-8 shadow-none focus-visible:ring-0"
                maxLength={50000}
              />
              <div className="px-5 pb-5">
                {!user && (
                  <p className="mb-3 text-[11px] text-muted-foreground">
                    <Link to="/auth" className="font-semibold text-primary hover:underline">
                      Sign in to save your work
                    </Link>
                  </p>
                )}
                <EmotionTagPicker onInsert={insertTag} disabled={!!busy} />
                <PronunciationHints text={text} />
                <ScriptGenerator onScript={setText} disabled={!!busy || !user} />
                <form
                  className="mt-4 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (ask.trim()) runClaude(ask);
                  }}
                >
                  <Input
                    value={ask}
                    onChange={(e) => setAsk(e.target.value)}
                    aria-label="Ask Claude to refine your script"
                    placeholder="Ask Claude to refine any part of your script…"
                    className="bg-surface"
                  />
                  <Button
                    type="submit"
                    variant="secondary"
                    disabled={!!busy || !ask.trim() || !user}
                    aria-label="Ask Claude"
                  >
                    {busy === "claude" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Wand2 className="h-4 w-4" />
                    )}
                  </Button>
                </form>
              </div>
            </section>
            <LineTakes
              text={deferredText}
              scriptId={scriptId}
              ensureScript={ensureScript}
              voice={voice}
              style={style}
              signedIn={!!user}
              disabled={!!busy}
              onVoiceChange={setVoice}
            />
            <ScriptHistory
              signedIn={!!user}
              scriptId={scriptId}
              currentText={text}
              versions={scriptVersions.forScript(scriptId)}
              error={scriptVersions.error}
              onRestore={restoreVersion}
              onDelete={(v) => scriptId && scriptVersions.remove(scriptId, v.id)}
            />
          </div>
          <aside className="flex min-w-0 flex-col gap-5">
            <VoicePresets
              key={user?.id ?? "guest"}
              userId={user?.id}
              voice={voice}
              style={style}
              disabled={!!busy}
              onApply={(preset) => {
                setVoice(preset.voice);
                setLibraryName(isElevenSelection(preset.voice) ? "Premium voice" : "");
                setStyle(preset.style);
              }}
            />
            <VoiceDesign
              userId={user?.id}
              signedIn={!!user}
              disabled={!!busy}
              onApply={(selection, name, designedStyle) => {
                setVoice(selection);
                setLibraryName(name);
                if (designedStyle) setStyle(designedStyle);
              }}
            />
            <section className="studio-panel p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                    Narrator
                  </p>
                  <h2 className="mt-1 font-display text-xl font-semibold">Choose a voice</h2>
                </div>
                <Link
                  to="/voices"
                  className="text-[11px] font-semibold text-primary hover:underline"
                >
                  My voices
                </Link>
              </div>
              {(voiceFavs.favourites.length > 0 || voiceFavs.recents.length > 0) && (
                <div className="mt-4 space-y-2">
                  {(
                    [
                      ["★ Favourites", voiceFavs.favourites],
                      ["Recently used", voiceFavs.recents],
                    ] as const
                  ).map(
                    ([label, refs]) =>
                      refs.length > 0 && (
                        <div key={label}>
                          <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                            {label}
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {refs.map((r) => (
                              <Button
                                key={r.sel}
                                size="sm"
                                variant={voice === r.sel ? "default" : "outline"}
                                className="h-7 rounded-full px-2.5 text-[11px]"
                                aria-pressed={voice === r.sel}
                                onClick={() => {
                                  setVoice(r.sel);
                                  setLibraryName(r.kind === "stock" ? "" : r.name);
                                }}
                              >
                                {r.name}
                              </Button>
                            ))}
                          </div>
                        </div>
                      ),
                  )}
                  {!user && (
                    <p className="text-[10px] text-muted-foreground">
                      Favourites save on this device signed out, and to your account when signed in.
                    </p>
                  )}
                </div>
              )}
              <div className="mt-4 grid grid-cols-[1fr_auto_1fr_auto] items-center gap-1.5">
                {VOICES.map((v) => (
                  <>
                    <Button
                      key={v}
                      variant="ghost"
                      aria-pressed={voice === v}
                      onClick={() => {
                        setVoice(v);
                        setLibraryName("");
                      }}
                      className={`h-auto justify-start gap-2.5 rounded-xl border p-2.5 text-left transition-all ${voice === v ? "border-primary/50 bg-primary/10" : "border-transparent bg-surface hover:border-border hover:bg-secondary"}`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-display text-xs font-bold ${voice === v ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground"}`}
                      >
                        {v[0]}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold">{v}</span>
                        <span className="mt-0.5 block text-[9px] text-muted-foreground">
                          Stock voice
                        </span>
                      </span>
                      {voice === v && <AudioLines className="h-3.5 w-3.5 text-primary" />}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="-ml-1 h-8 w-6 shrink-0 self-center"
                      aria-label={`${isFavourite(favState, v) ? "Unfavourite" : "Favourite"} ${v}`}
                      aria-pressed={isFavourite(favState, v)}
                      onClick={() => voiceFavs.toggle({ sel: v, name: v, kind: "stock" })}
                    >
                      <Star
                        className={`h-3.5 w-3.5 ${isFavourite(favState, v) ? "fill-primary text-primary" : "text-muted-foreground"}`}
                      />
                    </Button>
                  </>
                ))}
              </div>
              <VoiceLibrary
                value={voice}
                signedIn={!!user}
                disabled={!!busy}
                favourites={new Set(voiceFavs.favourites.map((f) => f.sel))}
                onToggleFavourite={(sel, v) =>
                  voiceFavs.toggle({ sel, name: v.name, kind: "premium" })
                }
                onSelect={(sel, v) => {
                  setVoice(sel);
                  setLibraryName(v.name);
                }}
              />
            </section>
            <section className="studio-panel p-5">
              <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                Performance
              </p>
              <h2 className="mt-1 font-display text-xl font-semibold">Delivery style</h2>
              <div className="mt-4 flex flex-wrap gap-2">
                {STYLES.map((s) => (
                  <Button
                    key={s}
                    size="sm"
                    variant={style === s ? "default" : "outline"}
                    className="rounded-lg text-[11px]"
                    onClick={() => setStyle(s)}
                  >
                    {s ? s.replace("Say ", "").replace("with ", "") : "Natural"}
                  </Button>
                ))}
              </div>
            </section>
            <section className="hero-surface rounded-2xl border border-primary/25 p-5 shadow-glow">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-muted-foreground">
                  {sentences(spokenText(deferredText)).length} lines ·{" "}
                  {pronounced.text.length.toLocaleString()} spoken characters
                </span>
                <CostHint
                  kind={isElevenSelection(voice) ? "cloned_tts" : "tts"}
                  units={
                    isElevenSelection(voice)
                      ? pronounced.text.length
                      : speechUnits(pronounced.text, style)
                  }
                />
              </div>
              <label className="mt-3 flex items-center gap-2 text-[11px] text-muted-foreground">
                <Checkbox
                  checked={useDictionary}
                  onCheckedChange={(v) => setUseDictionary(v === true)}
                  aria-label="Use my dictionary for this generation"
                />
                Use my dictionary
                <Link
                  to="/pronunciation"
                  search={{ term: "" }}
                  className="font-semibold text-primary hover:underline"
                >
                  Manage
                </Link>
              </label>
              {useDictionary && pronounced.count > 0 && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {dictionaryAppliedNote(pronounced)} — estimate counts the substituted spoken text;
                  your script keeps the original spelling.
                </p>
              )}
              {useDictionary && !dictionary.globalEnabled && dictionary.allEntries.length > 0 && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Your dictionary is switched off globally — turn it on in Pronunciation to apply
                  it.
                </p>
              )}
              <Button
                className="mt-4 w-full"
                size="lg"
                disabled={!!busy || !spokenText(text) || !user}
                onClick={runVoice}
              >
                {busy === "voice" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <AudioLines className="h-4 w-4" />
                )}
                {busy === "voice" ? "Generating your voiceover…" : "Generate voiceover"}
              </Button>
              <p className="mt-3 text-center text-[10px] text-muted-foreground">
                Saved to My Library when it’s ready
              </p>
            </section>
            <VoiceCompare
              text={text}
              pronouncedText={pronounced.text}
              style={style}
              useDictionary={useDictionary}
              currentSel={voice}
              currentName={libraryName || voice}
              signedIn={!!user}
              userId={user?.id}
              favs={favState}
              onToggleFav={voiceFavs.toggle}
              onUsed={voiceFavs.noteUsed}
              disabled={!!busy}
            />
            {finished && (
              <div
                role="status"
                className="flex items-start gap-3 rounded-2xl border border-primary/40 bg-primary/10 p-4 text-sm"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <p className="min-w-0 flex-1 leading-relaxed">{finished.label}</p>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 shrink-0"
                  aria-label="Dismiss finished voiceover notice"
                  onClick={() => setFinished(null)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            )}
            <section className="studio-panel p-5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold">Generated takes</h2>
                {takes.length > 0 && (
                  <span className="rounded-full bg-secondary px-2 py-1 font-mono text-[9px] text-muted-foreground">
                    {takes.length}
                  </span>
                )}
              </div>
              {!takes.length && (
                <div className="mt-4 rounded-xl border border-dashed bg-surface p-5 text-center">
                  <AudioLines className="mx-auto h-5 w-5 text-muted-foreground" />
                  <p className="mt-2 text-xs text-muted-foreground">
                    Your generated audio will appear here.
                  </p>
                </div>
              )}
              <div className="mt-3 flex flex-col gap-3">
                {takes.map((t, i) => (
                  <div
                    key={t.id}
                    id={`take-${t.id}`}
                    className={`rounded-xl border bg-surface p-3 ${
                      finished?.takeId === t.id
                        ? "border-primary ring-2 ring-primary/50"
                        : ""
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between text-[10px] text-muted-foreground">
                      <span>
                        Take {takes.length - i} · {t.voice}
                        {finished?.takeId === t.id && (
                          <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-primary-foreground">
                            New
                          </span>
                        )}
                      </span>
                      <div className="flex gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 rounded-md"
                          aria-label={`Download take ${takes.length - i}`}
                          title="Download take"
                          onClick={async () =>
                            download(
                              await taggedDownloadUrl(t.url),
                              `vocalis-take-${takes.length - i}.wav`,
                            )
                          }
                        >
                          <Download className="h-3.5 w-3.5 hover:text-primary" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 rounded-md px-1.5 text-[10px]"
                          title={
                            t.words?.length
                              ? "Word-timed captions (.srt)"
                              : "Estimated captions (.srt)"
                          }
                          onClick={() => downloadCaptions(t, "srt")}
                        >
                          SRT
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 rounded-md px-1.5 text-[10px]"
                          title={
                            t.words?.length
                              ? "Word-timed captions (.vtt)"
                              : "Estimated captions (.vtt)"
                          }
                          onClick={() => downloadCaptions(t, "vtt")}
                        >
                          VTT
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 rounded-md"
                          aria-label={`Delete take ${takes.length - i}`}
                          title="Delete take"
                          onClick={() => setTakes((x) => x.filter((y) => y.id !== t.id))}
                        >
                          <Trash2 className="h-3.5 w-3.5 hover:text-destructive" />
                        </Button>
                      </div>
                    </div>
                    <audio
                      controls
                      src={t.url}
                      className="w-full"
                      aria-label={`Take ${takes.length - i} · ${t.voice}`}
                    />
                    <p className="mt-2 line-clamp-2 text-[11px] leading-5 text-muted-foreground">
                      {t.text}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </aside>
        </div>
        <div className="mt-4">
          <SoundsPanel signedIn={!!user} />
          <p className="mt-2 text-[11px] text-muted-foreground">
            Save a bed or effect here, then layer it under your voice in Timeline Studio — music
            ducks automatically while narration plays.
          </p>
        </div>
      </main>
    </div>
  );
}
