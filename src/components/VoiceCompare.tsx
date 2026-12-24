import { useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Scale, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  generateSpeech,
  speakWithLibraryVoice,
  speakWithMyVoice,
  VOICES,
} from "@/lib/studio.functions";
import { useVoiceLibrary } from "@/components/VoiceLibrary";
import { elevenIdOf, elevenSelection } from "@/lib/voice-library";
import { listVoices } from "@/lib/voices";
import { saveClip } from "@/lib/library";
import { batchTimelineKey } from "@/lib/batch";
import { clipSeconds } from "@/lib/join-audio";
import { spokenText } from "@/lib/emotion-tags";
import {
  compareOutcome,
  estimateCompare,
  isFavourite,
  voiceKindOf,
  type CompareSideResult,
  type VoiceFavsState,
  type VoiceRef,
} from "@/lib/voice-favs";

type Side = {
  ref: VoiceRef;
  url?: string;
  savedPath?: string;
  saved?: boolean;
  error?: string;
};

const refOf = (sel: string, name: string): VoiceRef => ({ sel, name, kind: voiceKindOf(sel) });

/**
 * A/B compare: same script, two voices, exact combined estimate before
 * spending, explicit approve, side-by-side players. Failures stop plainly
 * with an honest charged-credits summary — no silent retry.
 */
export function VoiceCompare({
  text,
  pronouncedText,
  style,
  useDictionary,
  currentSel,
  currentName,
  signedIn,
  userId,
  favs,
  onToggleFav,
  onUsed,
  disabled,
}: {
  text: string;
  /** Dictionary-substituted spoken text, for the exact estimate. */
  pronouncedText: string;
  style: string;
  useDictionary: boolean;
  currentSel: string;
  currentName: string;
  signedIn: boolean;
  userId: string | undefined;
  favs: VoiceFavsState;
  onToggleFav: (ref: VoiceRef) => void;
  onUsed: (ref: VoiceRef) => void;
  disabled?: boolean;
}) {
  const navigate = useNavigate();
  const speak = useServerFn(generateSpeech);
  const speakLibrary = useServerFn(speakWithLibraryVoice);
  const speakMine = useServerFn(speakWithMyVoice);
  const library = useVoiceLibrary(signedIn);
  const copied = useQuery({ queryKey: ["voices"], queryFn: listVoices, enabled: signedIn });

  const [selB, setSelB] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [sides, setSides] = useState<{ a?: Side; b?: Side }>({});
  const [summary, setSummary] = useState("");

  const refA = refOf(currentSel, currentName || currentSel);
  const options = useMemo(() => {
    const seen = new Set<string>([currentSel]);
    const out: { group: string; refs: VoiceRef[] }[] = [];
    const take = (group: string, refs: VoiceRef[]) => {
      const fresh = refs.filter((r) => !seen.has(r.sel));
      fresh.forEach((r) => seen.add(r.sel));
      if (fresh.length) out.push({ group, refs: fresh });
    };
    take("★ Favourites", favs.favourites);
    take("Recently used", favs.recents);
    take(
      "Stock voices",
      VOICES.map((v) => refOf(v, v)),
    );
    take(
      "Your copied voices",
      (copied.data ?? []).map((v) => refOf(`saved:${v.id}`, v.name)),
    );
    take(
      "Premium library",
      (library.data?.voices ?? []).map((v) => refOf(elevenSelection(v.id), v.name)),
    );
    return out;
  }, [currentSel, favs, copied.data, library.data]);

  const refB = useMemo(() => {
    for (const g of options) {
      const hit = g.refs.find((r) => r.sel === selB);
      if (hit) return hit;
    }
    return options[0]?.refs[0] ?? null;
  }, [options, selB]);

  const estimate = refB ? estimateCompare(pronouncedText, refA, refB, style) : null;
  const hasScript = !!spokenText(text);

  async function generateOne(ref: VoiceRef): Promise<string> {
    const r =
      ref.kind === "premium"
        ? await speakLibrary({
            data: { text, voiceId: elevenIdOf(ref.sel)!, useDictionary },
          })
        : ref.kind === "copied"
          ? await speakMine({
              data: {
                text,
                // Selection holds the voices-row id; the server wants the
                // provider voice id and verifies ownership itself.
                voiceId:
                  copied.data?.find((v) => v.id === ref.sel.slice("saved:".length))
                    ?.eleven_voice_id ?? "",
                useDictionary,
              },
            })
          : await speak({ data: { text, voice: ref.sel, style, useDictionary } });
    return `data:${r.mime};base64,${r.audio}`;
  }

  async function runCompare() {
    if (!signedIn) {
      toast.error("Sign in to compare voices.");
      return;
    }
    if (!refB || !estimate || busy) return;
    setBusy(true);
    setSummary("");
    setSides({});
    const results: CompareSideResult[] = [];
    const next: { a?: Side; b?: Side } = {};
    for (const [key, ref, credits] of [
      ["a", refA, estimate.aCredits],
      ["b", refB, estimate.bCredits],
    ] as const) {
      try {
        const url = await generateOne(ref);
        next[key] = { ref, url };
        results.push({ status: "ok", credits });
        onUsed(ref);
      } catch (e) {
        const error = e instanceof Error ? e.message : "Generation failed";
        next[key] = { ref, error };
        results.push({ status: "failed", credits, error });
      }
      setSides({ ...next });
    }
    setSummary(compareOutcome(results[0]!, results[1]!).summary);
    setBusy(false);
  }

  async function saveSide(key: "a" | "b") {
    const side = sides[key];
    if (!side?.url || side.saved) return;
    try {
      const { path } = await saveClip({
        dataUrl: side.url,
        voice: `A/B compare · ${side.ref.name}`,
        text,
      });
      setSides((s) => ({ ...s, [key]: { ...side, saved: true, savedPath: path } }));
      toast.success(`${side.ref.name} take saved to My Library`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save clip");
    }
  }

  async function sendWinner(key: "a" | "b") {
    const side = sides[key];
    if (!side?.url || !userId) return;
    try {
      let path = side.savedPath;
      if (!path) {
        const saved = await saveClip({
          dataUrl: side.url,
          voice: `A/B compare · ${side.ref.name}`,
          text,
        });
        path = saved.path;
        setSides((s) => ({ ...s, [key]: { ...side, saved: true, savedPath: path } }));
      }
      const seconds = Math.max(0.5, await clipSeconds(side.url).catch(() => 0));
      sessionStorage.setItem(
        batchTimelineKey(userId),
        JSON.stringify([
          { title: `A/B winner · ${side.ref.name}`, path, seconds, text: spokenText(text) },
        ]),
      );
      void navigate({ to: "/timeline" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't send to Timeline");
    }
  }

  return (
    <section className="studio-panel p-5">
      <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
        A/B compare
      </p>
      <h2 className="mt-1 flex items-center gap-2 font-display text-xl font-semibold">
        <Scale className="h-5 w-5 text-primary" /> Two voices, same script
      </h2>
      <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
        Voice A is your current pick (<strong>{refA.name}</strong>). Choose voice B, check the exact
        combined estimate, then approve — both generate, nothing spends before that.
      </p>
      <label className="mt-3 block text-[11px] font-semibold text-muted-foreground">
        Voice B
        <select
          value={refB?.sel ?? ""}
          disabled={disabled || busy || !refB}
          onChange={(e) => setSelB(e.target.value)}
          className="mt-1 h-9 w-full rounded-md border bg-surface px-2 text-xs"
          aria-label="Compare voice B"
        >
          {options.map((g) => (
            <optgroup key={g.group} label={g.group}>
              {g.refs.map((r) => (
                <option key={r.sel} value={r.sel}>
                  {r.name}
                  {r.kind === "premium" ? " · premium" : r.kind === "copied" ? " · your voice" : ""}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {estimate && (
        <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
          {hasScript ? (
            <>
              Exact estimate: {refA.name} {estimate.aCredits} credit
              {estimate.aCredits === 1 ? "" : "s"} + {refB?.name} {estimate.bCredits} credit
              {estimate.bCredits === 1 ? "" : "s"} ={" "}
              <strong className="text-foreground">{estimate.totalCredits} credits</strong> for{" "}
              {estimate.spokenChars.toLocaleString()} spoken characters (emotion tags never charged
              {estimate.premiumChars > 0
                ? `; ${estimate.premiumChars.toLocaleString()} premium characters`
                : ""}
              ).
            </>
          ) : (
            "Write a script above to see the exact compare estimate."
          )}
        </p>
      )}
      {!signedIn ? (
        <p className="mt-3 text-[11px] text-muted-foreground">
          <Link to="/auth" className="font-semibold text-primary hover:underline">
            Sign in
          </Link>{" "}
          to generate the comparison — the estimate above is exact either way.
        </p>
      ) : (
        <Button
          className="mt-3 w-full"
          disabled={disabled || busy || !hasScript || !refB}
          onClick={runCompare}
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {busy
            ? "Generating both voices…"
            : `Approve & generate both — ${estimate?.totalCredits ?? 0} credits`}
        </Button>
      )}
      {summary && <p className="mt-3 text-[11px] leading-5 text-muted-foreground">{summary}</p>}
      {(["a", "b"] as const).map((key) => {
        const side = sides[key];
        if (!side) return null;
        return (
          <div key={key} className="mt-3 rounded-xl border bg-surface p-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold">
                {key.toUpperCase()} · {side.ref.name}
              </span>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                aria-label={`${isFavourite(favs, side.ref.sel) ? "Unfavourite" : "Favourite"} ${side.ref.name}`}
                aria-pressed={isFavourite(favs, side.ref.sel)}
                onClick={() => onToggleFav(side.ref)}
              >
                <Star
                  className={`h-4 w-4 ${isFavourite(favs, side.ref.sel) ? "fill-primary text-primary" : "text-muted-foreground"}`}
                />
              </Button>
            </div>
            {side.url ? (
              <>
                <audio controls src={side.url} className="w-full" aria-label={`Voice ${key.toUpperCase()} · ${side.ref.name}`} />
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={side.saved}
                    onClick={() => saveSide(key)}
                  >
                    {side.saved ? "Saved to Library" : "Save to Library"}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => sendWinner(key)}>
                    Winner → Timeline
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-[11px] text-destructive">{side.error}</p>
            )}
          </div>
        );
      })}
    </section>
  );
}
