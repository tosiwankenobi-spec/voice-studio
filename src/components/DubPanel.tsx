import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Languages, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CostHint } from "@/components/CostHint";
import { useAuth } from "@/hooks/useAuth";
import { VOICES, generateSpeech, speakWithMyVoice } from "@/lib/studio.functions";
import { translateLines } from "@/lib/voice.functions";
import { DUB_LANGUAGES, fitSpeed, matchedPronunciations, paceFor, timingReview } from "@/lib/dub";
import { Link } from "@tanstack/react-router";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { listVoices } from "@/lib/voices";
import { clipSeconds } from "@/lib/join-audio";
import { taggedDownloadUrl } from "@/lib/ai-tag";
import { download } from "@/lib/media-client";

/**
 * Translate & dub: translates the transcript, re-speaks it in the speaker's copied voice (or a stock
 * voice) and nudges the speed once so the dub runs about as long as the original recording.
 */
export function DubPanel({ text, sourceUrl }: { text: string; sourceUrl: string | null }) {
  const { user } = useAuth();
  const translate = useServerFn(translateLines);
  const speak = useServerFn(generateSpeech);
  const speakMine = useServerFn(speakWithMyVoice);
  const voices = useQuery({ queryKey: ["voices"], queryFn: listVoices, enabled: !!user });
  const [lang, setLang] = useState("fr");
  const [voice, setVoice] = useState("");
  const [busy, setBusy] = useState("");
  const [out, setOut] = useState<{
    text: string;
    url: string;
    mime: string;
    lang: string;
    orig: number;
    dub: number;
  } | null>(null);
  const [draft, setDraft] = useState<{ text: string; lang: string } | null>(null);
  const dict = useQuery({
    queryKey: ["pronunciations", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pronunciations")
        .select("term, say_as")
        .order("term");
      if (error) throw error;
      return data;
    },
  });
  const heard = draft ? matchedPronunciations(draft.text, dict.data ?? []) : [];
  const review = out ? timingReview(out.orig, out.dub) : null;
  const chosen = voice || (voices.data?.[0] ? `saved:${voices.data[0].id}` : "Kore");

  async function doTranslate() {
    if (!user || !text.trim()) return;
    setOut(null);
    setDraft(null);
    try {
      setBusy("Translating…");
      const t = (await translate({ data: { lines: [text], language: lang } })).lines[0] ?? "";
      setDraft({ text: t, lang });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Translation failed");
    } finally {
      setBusy("");
    }
  }

  async function run() {
    if (!user || !draft) return;
    const t = draft.text.trim();
    if (!t) {
      toast.error("Write the translation first.");
      return;
    }
    setOut(null);
    try {
      if (t.length > 5000)
        throw new Error("The translation is over 5,000 characters. Dub a shorter recording.");
      const mine = chosen.startsWith("saved:")
        ? voices.data?.find((v) => v.id === chosen.slice(6))
        : undefined;
      const say = async (speed?: number) => {
        const r = mine
          ? await speakMine({
              data: { text: t, voiceId: mine.eleven_voice_id, ...(speed ? { speed } : {}) },
            })
          : await speak({
              data: {
                text: t,
                voice: chosen,
                ...(speed ? { delivery: { pace: paceFor(speed), emphasis: "", pause: 0 } } : {}),
              },
            });
        return { url: `data:${r.mime};base64,${r.audio}`, mime: r.mime };
      };
      setBusy("Speaking…");
      let clip = await say();
      let orig = 0;
      let dub = 0;
      if (sourceUrl) {
        [orig, dub] = await Promise.all([clipSeconds(sourceUrl), clipSeconds(clip.url)]);
        const speed = fitSpeed(orig, dub);
        if (speed) {
          setBusy("Fitting the timing…");
          clip = await say(speed);
          dub = await clipSeconds(clip.url);
        }
      }
      setOut({ text: t, ...clip, lang: draft.lang, orig, dub });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Dubbing failed");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="rounded-2xl border bg-card p-6">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Languages className="h-5 w-5 text-primary" />
        Translate &amp; dub
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Hear this recording in another language — in your own copied voice.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <select
          value={lang}
          onChange={(e) => setLang(e.target.value)}
          className="h-9 rounded-md border bg-background px-2 text-sm"
          aria-label="Dub language"
        >
          {DUB_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </select>
        <select
          value={chosen}
          onChange={(e) => setVoice(e.target.value)}
          className="h-9 rounded-md border bg-background px-2 text-sm"
          aria-label="Dub voice"
        >
          {voices.data?.map((v) => (
            <option key={v.id} value={`saved:${v.id}`}>
              {v.name}
            </option>
          ))}
          {VOICES.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </div>
      <Button
        className="mt-3 w-full"
        variant="outline"
        disabled={!user || !text.trim() || !!busy}
        onClick={doTranslate}
      >
        {busy === "Translating…" ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Languages className="h-4 w-4" />
        )}
        {busy === "Translating…" ? busy : draft ? "Translate again" : "1. Translate"}
      </Button>
      <div className="mt-2 text-center text-xs text-muted-foreground">
        <CostHint kind="translation" units={text.length} />
      </div>
      {draft && (
        <div className="mt-4 grid gap-2">
          <label className="grid gap-1 text-xs font-semibold">
            Review the translation
            <Textarea
              aria-label="Translation to speak"
              rows={5}
              value={draft.text}
              disabled={!!busy}
              onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            Fix any wording before it's spoken. Shorter lines fit the original timing better.
          </p>
          <div className="rounded-xl bg-muted p-3 text-xs">
            <p className="font-semibold">Pronunciation check</p>
            {heard.length ? (
              <ul className="mt-1 grid gap-0.5">
                {heard.map((h) => (
                  <li key={h.term}>
                    <span className="font-medium">{h.term}</span> will be said as “{h.say_as}”
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-muted-foreground">
                No words from your dictionary appear here.
              </p>
            )}
            <Link
              to="/pronunciation"
              search={{ term: "" }}
              className="mt-1 inline-block text-primary underline"
            >
              Add or change pronunciations
            </Link>
          </div>
          <Button className="w-full" disabled={!!busy || !draft.text.trim()} onClick={run}>
            {busy && busy !== "Translating…" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Languages className="h-4 w-4" />
            )}
            {busy && busy !== "Translating…" ? busy : "2. Speak the dub"}
          </Button>
          <div className="text-center text-xs text-muted-foreground">
            <CostHint
              kind={chosen.startsWith("saved:") ? "cloned_tts" : "tts"}
              units={draft.text.length}
            />{" "}
            (up to 2 takes to fit timing)
          </div>
        </div>
      )}
      {out && (
        <div className="mt-4 rounded-xl bg-muted p-3">
          <audio controls src={out.url} className="w-full" />
          {review && (
            <p className="mt-2 text-xs" data-testid="dub-timing">
              {review.fit === "fits"
                ? "Timing fits"
                : review.fit === "long"
                  ? "Runs long"
                  : "Runs short"}
              : original {out.orig.toFixed(1)} s, dub {out.dub.toFixed(1)} s ({review.percent}%).
              {review.fit === "long" && " Shorten the translation above and speak it again."}
              {review.fit === "short" && " Add a few words or speak it again with a slower voice."}
            </p>
          )}
          <p className="mt-2 max-h-32 overflow-y-auto text-xs text-muted-foreground">{out.text}</p>
          <Button
            size="sm"
            className="mt-2"
            onClick={async () =>
              download(
                await taggedDownloadUrl(out.url),
                `vocalis-dub-${out.lang}.${out.mime.includes("mpeg") ? "mp3" : "wav"}`,
              )
            }
          >
            <Download className="h-4 w-4" />
            Download dub
          </Button>
        </div>
      )}
    </div>
  );
}
