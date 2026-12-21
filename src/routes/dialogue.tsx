import { useEffect, useMemo, useRef, useState } from "react";
import { publicSeoHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AudioLines, Download, Loader2, RefreshCw, Save, Star, Users } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { AISignIn } from "@/components/AISignIn";
import { CostHint } from "@/components/CostHint";
import { PronunciationHints } from "@/components/PronunciationHints";
import { EmotionTagPicker } from "@/components/EmotionTagPicker";
import { spokenText } from "@/lib/emotion-tags";
import { usePronunciationDictionary } from "@/hooks/usePronunciation";
import { applyPronunciationsDetailed } from "@/lib/pronunciation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import {
  VOICES,
  generateSpeech,
  speakWithLibraryVoice,
  speakWithMyVoice,
} from "@/lib/studio.functions";
import { useVoiceLibrary } from "@/components/VoiceLibrary";
import { elevenIdOf, elevenSelection, isElevenSelection } from "@/lib/voice-library";
import { listVoices } from "@/lib/voices";
import { defaultCast, gapAfter, parseDialogue, speakersOf } from "@/lib/dialogue";
import { clipSeconds, joinAudio } from "@/lib/join-audio";
import { captionWords, captionsFromWords, type TimedWord } from "@/lib/captions";
import { DEFAULT_DELIVERY, EMOTIONS, type Delivery } from "@/lib/take-delivery";
import type { ExportFormat } from "@/lib/mp3";
import { saveClip } from "@/lib/library";
import { taggedDownloadUrl } from "@/lib/ai-tag";
import { download } from "@/lib/media-client";
import { notifyVocalisCompletion } from "@/lib/push-client";
import { readVeraSetup, veraSetupKey } from "@/lib/vera-actions";
import { readTemplateSetup, templateSetupKey } from "@/lib/templates";
import { useVoiceFavs } from "@/hooks/useVoiceFavs";
import { isFavourite, voiceKindOf, type VoiceRef } from "@/lib/voice-favs";

export const Route = createFileRoute("/dialogue")({
  head: () =>
    publicSeoHead({
      title: "Multi-Voice Dialogue — Vocalis by Verolane",
      description:
        "Give every speaker a distinct AI voice for podcasts and dialogue in Vocalis by Verolane.",
      path: "/dialogue",
    }),
  component: Dialogue,
});

const EXAMPLE = `HOST: Welcome back to Small Shop Stories. Today I'm talking with a candle maker from Regina.
GUEST: Thanks for having me! I started pouring candles in my kitchen three years ago.
HOST: And now you ship across Canada. What changed?
GUEST: Honestly? Better photos, and finally writing product descriptions that sound like me.`;

function Dialogue() {
  const { user } = useAuth();
  const speak = useServerFn(generateSpeech);
  const speakMine = useServerFn(speakWithMyVoice);
  const speakLibrary = useServerFn(speakWithLibraryVoice);
  const library = useVoiceLibrary(!!user);
  const voices = useQuery({ queryKey: ["voices"], queryFn: listVoices, enabled: !!user });
  const voiceFavs = useVoiceFavs(user?.id);
  const favState = { favourites: voiceFavs.favourites, recents: voiceFavs.recents };
  const refFor = (sel: string): VoiceRef => ({
    sel,
    name:
      voices.data?.find((x) => `saved:${x.id}` === sel)?.name ??
      library.data?.voices?.find((x) => elevenSelection(x.id) === sel)?.name ??
      sel,
    kind: voiceKindOf(sel),
  });
  const [script, setScript] = useState(EXAMPLE);
  const [cast, setCast] = useState<Record<string, string>>({});
  const [clips, setClips] = useState<Record<string, string>>({});
  const [clipWords, setClipWords] = useState<Record<string, TimedWord[]>>({});
  const [mixWords, setMixWords] = useState<TimedWord[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [mix, setMix] = useState<string | null>(null);
  const [directions, setDirections] = useState<Record<number, Delivery>>({});
  const [format, setFormat] = useState<ExportFormat>("mp3");
  const scriptRef = useRef<HTMLTextAreaElement>(null);

  function insertTag(tag: string) {
    const el = scriptRef.current;
    const insert = `[${tag}] `;
    if (!el) {
      setScript((t) => `${insert}${t}`);
      return;
    }
    const start = el.selectionStart ?? script.length;
    const end = el.selectionEnd ?? start;
    setScript(script.slice(0, start) + insert + script.slice(end));
    setMix(null);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + insert.length;
      el.setSelectionRange(pos, pos);
    });
  }

  // Template setup: pre-cast scene, consumed once.
  useEffect(() => {
    if (!user) return;
    const setup = readTemplateSetup(sessionStorage.getItem(templateSetupKey(user.id)), "dialogue");
    if (!setup) return;
    sessionStorage.removeItem(templateSetupKey(user.id));
    if (setup.dialogueScript) setScript(setup.dialogueScript);
    if (setup.cast && Object.keys(setup.cast).length) setCast(setup.cast);
    toast.success(`${setup.name} template is cast — replace the sample lines, then generate.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Vera action-mode setup: cast + speaker-tagged lines, consumed once.
  useEffect(() => {
    if (!user) return;
    const seed = readVeraSetup(sessionStorage.getItem(veraSetupKey(user.id)), "dialogue");
    if (!seed) return;
    sessionStorage.removeItem(veraSetupKey(user.id));
    if (seed.script) setScript(seed.script);
    if (Object.keys(seed.cast).length) setCast(seed.cast);
    toast.success("Vera cast this scene — review the lines, then generate when ready");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(
    () => () => {
      if (mix) URL.revokeObjectURL(mix);
    },
    [mix],
  );

  const lines = useMemo(() => parseDialogue(script), [script]);
  const speakers = useMemo(() => speakersOf(lines), [lines]);
  const castFor = (sp: string) => cast[sp] ?? defaultCast(speakers, VOICES)[sp] ?? "Kore";
  const directionFor = (i: number) => directions[i] ?? DEFAULT_DELIVERY;
  const keyOf = (i: number) =>
    `${i}|${lines[i]!.speaker}|${castFor(lines[i]!.speaker)}|${directionFor(i).emotion}|${directionFor(i).pace}|${lines[i]!.text}`;
  const tooLong = lines.find((l) => l.text.length > 50000);

  async function voiceLine(i: number) {
    const l = lines[i]!;
    const v = castFor(l.speaker);
    const mine = v.startsWith("saved:") ? voices.data?.find((x) => x.id === v.slice(6)) : undefined;
    const delivery = directionFor(i);
    const r = mine
      ? await speakMine({ data: { text: l.text, voiceId: mine.eleven_voice_id, delivery } })
      : isElevenSelection(v)
        ? await speakLibrary({ data: { text: l.text, voiceId: elevenIdOf(v)!, delivery } })
        : await speak({ data: { text: l.text, voice: v, delivery } });
    const url = `data:${r.mime};base64,${r.audio}`;
    voiceFavs.noteUsed(refFor(v));
    setClips((c) => ({ ...c, [keyOf(i)]: url }));
    setClipWords((c) => ({ ...c, [keyOf(i)]: r.words }));
    return { url, words: r.words };
  }

  async function generateAll() {
    if (!user) {
      toast.error("Sign in to generate speech.");
      return;
    }
    setBusy("all");
    setMix(null);
    try {
      const urls: string[] = [];
      const freshWords: Record<string, TimedWord[]> = {};
      for (let i = 0; i < lines.length; i++) {
        setBusy(`Voicing line ${i + 1} of ${lines.length}…`);
        if (clips[keyOf(i)]) urls.push(clips[keyOf(i)]!);
        else {
          const voiced = await voiceLine(i);
          urls.push(voiced.url);
          freshWords[keyOf(i)] = voiced.words;
        }
      }
      setBusy("Mixing…");
      // Word-timed captions for the mix: real ElevenLabs words where present,
      // estimated per line for Gemini voices, offset by each clip + gap.
      const words: TimedWord[] = [];
      let at = 0;
      for (let i = 0; i < lines.length; i++) {
        const secs = await clipSeconds(urls[i]!).catch(() => 0);
        words.push(
          ...captionWords({
            text: lines[i]!.text,
            seconds: secs,
            words: freshWords[keyOf(i)] ?? clipWords[keyOf(i)],
            offset: at,
          }),
        );
        at += secs + gapAfter(lines, i);
      }
      setMixWords(words);
      const wav = await joinAudio(
        urls.map((url, i) => ({ url, pause: gapAfter(lines, i) })),
        format,
      );
      setMix(URL.createObjectURL(wav));
      toast.success("Your conversation is ready");
      notifyVocalisCompletion("generation", "/dialogue");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!mix) return;
    try {
      await saveClip({
        dataUrl: mix,
        voice: speakers
          .map((s) => `${s}: ${castFor(s).replace(/^saved:.*/, "your voice")}`)
          .join(", ")
          .slice(0, 200),
        text: script,
      });
      toast.success("Saved to My Library");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  const missing = lines.map((l, i) => (clips[keyOf(i)] ? null : l)).filter(Boolean) as typeof lines;
  // Estimates count dictionary-substituted spoken text, like the ledger.
  const dictionary = usePronunciationDictionary();
  const pronouncedChars = (text: string) =>
    applyPronunciationsDetailed(spokenText(text), dictionary.entries).text.length;
  const stockChars = missing
    .filter(
      (l) => !castFor(l.speaker).startsWith("saved:") && !isElevenSelection(castFor(l.speaker)),
    )
    .map((l) => pronouncedChars(l.text));
  const minechars = missing
    .filter((l) => castFor(l.speaker).startsWith("saved:") || isElevenSelection(castFor(l.speaker)))
    .map((l) => pronouncedChars(l.text));

  return (
    <div className="min-h-screen bg-background bg-glow font-sans">
      <SiteHeader />
      <main className="mx-auto grid max-w-6xl gap-6 px-4 pb-16 sm:px-6 lg:grid-cols-[1fr_340px]">
        <section className="rounded-2xl border bg-card p-6">
          <h1 className="font-display text-4xl font-bold">
            Many voices, <span className="text-primary">one script.</span>
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Start lines with a speaker name and a colon (<code>HOST:</code>) or brackets (
            <code>[Sam]</code>). Lines without a name continue the last speaker.
          </p>
          {!user && <AISignIn />}
          <Textarea
            ref={scriptRef}
            value={script}
            disabled={!!busy}
            onChange={(e) => {
              setScript(e.target.value);
              setMix(null);
            }}
            className="mt-4 min-h-[260px] bg-muted font-mono text-sm leading-relaxed"
            aria-label="Dialogue script"
          />
          <EmotionTagPicker onInsert={insertTag} disabled={!!busy} />
          <PronunciationHints text={script} />
          {tooLong && (
            <p className="mt-2 text-sm text-destructive">
              One line is over 50,000 characters — split it up.
            </p>
          )}
          <div className="mt-4 space-y-2">
            {lines.map((l, i) => (
              <div key={i} className="flex items-start gap-3 rounded-lg bg-muted/60 p-2 text-sm">
                <span className="w-24 shrink-0 truncate font-semibold text-primary">
                  {l.speaker}
                </span>
                <span className="min-w-0 flex-1">{l.text}</span>
                <select
                  value={directionFor(i).emotion}
                  disabled={!!busy}
                  onChange={(e) => {
                    setDirections((d) => ({
                      ...d,
                      [i]: { ...directionFor(i), emotion: e.target.value as Delivery["emotion"] },
                    }));
                    setMix(null);
                  }}
                  className="h-7 shrink-0 rounded-md border bg-background px-1 text-xs capitalize"
                  aria-label={`Emotion line ${i + 1}`}
                >
                  {EMOTIONS.map((e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  ))}
                </select>
                <select
                  value={directionFor(i).pace}
                  disabled={!!busy}
                  onChange={(e) => {
                    setDirections((d) => ({
                      ...d,
                      [i]: { ...directionFor(i), pace: e.target.value as Delivery["pace"] },
                    }));
                    setMix(null);
                  }}
                  className="h-7 shrink-0 rounded-md border bg-background px-1 text-xs capitalize"
                  aria-label={`Pace line ${i + 1}`}
                >
                  {["slower", "normal", "faster"].map((pace) => (
                    <option key={pace} value={pace}>
                      {pace}
                    </option>
                  ))}
                </select>
                {clips[keyOf(i)] && (
                  <audio
                    src={clips[keyOf(i)]}
                    controls
                    className="h-10 w-full min-w-0 sm:h-7 sm:w-36 sm:shrink-0"
                  />
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 shrink-0"
                  aria-label={`Re-voice line ${i + 1}`}
                  disabled={!user || !!busy}
                  onClick={() => {
                    setBusy(`Voicing line ${i + 1}…`);
                    voiceLine(i)
                      .catch((e) => toast.error(e.message))
                      .finally(() => setBusy(null));
                    setMix(null);
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </section>
        <aside className="flex flex-col gap-6">
          <div className="rounded-2xl border bg-card p-6">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold">
              <Users className="h-5 w-5 text-primary" />
              Cast
            </h2>
            <div className="mt-3 space-y-3">
              {speakers.map((sp) => (
                <label key={sp} className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate font-semibold">{sp}</span>
                  <select
                    value={castFor(sp)}
                    disabled={!!busy}
                    onChange={(e) => {
                      setCast((c) => ({ ...c, [sp]: e.target.value }));
                      setMix(null);
                    }}
                    className="h-9 w-40 rounded-md border bg-background px-2"
                    aria-label={`Voice for ${sp}`}
                  >
                    {voiceFavs.favourites.length > 0 && (
                      <optgroup label="★ Favourites">
                        {voiceFavs.favourites.map((r) => (
                          <option key={r.sel} value={r.sel}>
                            {r.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {voiceFavs.recents.length > 0 && (
                      <optgroup label="Recently used">
                        {voiceFavs.recents.map((r) => (
                          <option key={r.sel} value={r.sel}>
                            {r.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {VOICES.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                    {voices.data?.map((v) => (
                      <option key={v.id} value={`saved:${v.id}`}>
                        {v.name}
                      </option>
                    ))}
                    {!!library.data?.voices?.length && (
                      <optgroup label="ElevenLabs library">
                        {library.data.voices.map((v) => (
                          <option key={v.id} value={elevenSelection(v.id)}>
                            {v.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 shrink-0"
                    aria-label={`${isFavourite(favState, castFor(sp)) ? "Unfavourite" : "Favourite"} ${refFor(castFor(sp)).name}`}
                    aria-pressed={isFavourite(favState, castFor(sp))}
                    onClick={() => voiceFavs.toggle(refFor(castFor(sp)))}
                  >
                    <Star
                      className={`h-4 w-4 ${isFavourite(favState, castFor(sp)) ? "fill-primary text-primary" : "text-muted-foreground"}`}
                    />
                  </Button>
                </label>
              ))}
              {!speakers.length && (
                <p className="text-sm text-muted-foreground">Write a script to see the speakers.</p>
              )}
            </div>
            <label className="mt-4 flex items-center justify-between gap-2 text-sm">
              <span className="font-semibold">Export format</span>
              <select
                value={format}
                disabled={!!busy}
                onChange={(e) => {
                  setFormat(e.target.value as ExportFormat);
                  setMix(null);
                }}
                className="h-9 w-40 rounded-md border bg-background px-2"
                aria-label="Export format"
              >
                <option value="mp3">MP3</option>
                <option value="wav">WAV</option>
              </select>
            </label>
            <Button
              className="mt-5 w-full shadow-glow"
              size="lg"
              disabled={!user || !lines.length || !!busy || !!tooLong}
              onClick={generateAll}
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <AudioLines className="h-4 w-4" />
              )}
              {busy && busy !== "all" ? busy : "Generate conversation"}
            </Button>
            <div className="mt-2 text-center">
              <CostHint kind="tts" units={stockChars} />
              {minechars.length > 0 && (
                <>
                  {" "}
                  + <CostHint kind="cloned_tts" units={minechars} />
                </>
              )}
            </div>
          </div>
          {mix && (
            <div className="rounded-2xl border bg-card p-6">
              <h2 className="font-display text-lg font-bold">Conversation</h2>
              <audio src={mix} controls className="mt-3 w-full" />
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={async () =>
                    download(await taggedDownloadUrl(mix), `vocalis-conversation.${format}`)
                  }
                >
                  <Download className="h-4 w-4" />
                  Download
                </Button>
                <Button size="sm" variant="outline" onClick={save}>
                  <Save className="h-4 w-4" />
                  Save to library
                </Button>
                {(["srt", "vtt"] as const).map((f) => (
                  <Button
                    key={f}
                    size="sm"
                    variant="outline"
                    disabled={!mixWords.length}
                    onClick={() => {
                      const url = URL.createObjectURL(
                        new Blob([captionsFromWords(mixWords, f)], {
                          type: f === "vtt" ? "text/vtt" : "application/x-subrip",
                        }),
                      );
                      download(url, `vocalis-conversation-captions.${f}`);
                      setTimeout(() => URL.revokeObjectURL(url), 5000);
                    }}
                  >
                    {f.toUpperCase()}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
