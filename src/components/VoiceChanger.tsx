import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  Download,
  Layers,
  Library,
  Loader2,
  Mic,
  RefreshCw,
  Save,
  Sparkles,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RecordStudio } from "@/components/RecordStudio";
import { useAuth } from "@/hooks/useAuth";
import { useMonthUsage } from "@/hooks/useMonthUsage";
import { supabase } from "@/integrations/supabase/client";
import { batchTimelineKey } from "@/lib/batch";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { convertVoice, listVoiceLibrary } from "@/lib/studio.functions";
import { errorMessage } from "@/lib/timeline";
import { listVoices } from "@/lib/voices";
import {
  changeBlock,
  changeCharEquiv,
  changeCredits,
  convertedFileName,
  convertedLabel,
  convertedText,
  formatChangeDuration,
  nextChangeState,
  type ChangeState,
} from "@/lib/voice-changer";

/**
 * Voice changer (speech-to-speech): perform it yourself, hear it in another
 * voice. Source from mic recording, upload, or My Library; target is a
 * premium library voice or one of your copied voices (stock Gemini voices
 * are text-to-speech only and honestly not offered). Exact estimate from
 * duration before converting; nothing spends before the approve tap.
 * Converted audio is AI-generated and labelled as such everywhere it lands.
 */

type SourceClip = { file: File; name: string; seconds: number; url: string };
type TargetVoice = { id: string; name: string; kind: "premium" | "copied" };
type LibraryClip = { id: string; voice: string; text: string; storage_path: string };

function probeSeconds(url: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = "metadata";
    audio.onloadedmetadata = () => resolve(Number.isFinite(audio.duration) ? audio.duration : 0);
    audio.onerror = () => resolve(0);
    audio.src = url;
  });
}

export function VoiceChanger() {
  const { user } = useAuth();
  const usage = useMonthUsage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const loadLibrary = useServerFn(listVoiceLibrary);
  const runConvert = useServerFn(convertVoice);

  const [tab, setTab] = useState<"record" | "upload" | "library">("record");
  const [source, setSource] = useState<SourceClip | null>(null);
  const [voices, setVoices] = useState<TargetVoice[]>([]);
  const [targetId, setTargetId] = useState("");
  const [removeNoise, setRemoveNoise] = useState(true);
  const [state, setState] = useState<ChangeState>("idle");
  const [result, setResult] = useState<{ url: string; blob: Blob } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [libraryClips, setLibraryClips] = useState<LibraryClip[]>([]);
  const [loadingClip, setLoadingClip] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const target = voices.find((v) => v.id === targetId) ?? null;
  const credits = source ? changeCredits(source.seconds) : 0;
  const charEquiv = source ? changeCharEquiv(source.seconds) : 0;
  const block = source
    ? changeBlock({ seconds: source.seconds, bytes: source.file.size, type: source.file.type })
    : null;
  const creditsLeft = user ? usage.left : null;
  const premiumLeft = user ? (usage.eleven?.remaining ?? null) : null;
  const overCredits = creditsLeft !== null && credits > creditsLeft;
  const overPremium = premiumLeft !== null && charEquiv > premiumLeft;
  const canConvert =
    !!user &&
    !!source &&
    !!target &&
    !block &&
    !overCredits &&
    !overPremium &&
    state !== "converting";

  useEffect(() => {
    if (!user) return;
    let live = true;
    void Promise.allSettled([loadLibrary(), listVoices()]).then(([lib, mine]) => {
      if (!live) return;
      const out: TargetVoice[] = [];
      if (lib.status === "fulfilled" && lib.value.available)
        out.push(
          ...lib.value.voices.map((v) => ({ id: v.id, name: v.name, kind: "premium" as const })),
        );
      if (mine.status === "fulfilled")
        out.push(
          ...mine.value.map((v) => ({
            id: v.eleven_voice_id,
            name: v.name,
            kind: "copied" as const,
          })),
        );
      setVoices(out);
      setTargetId((prev) => prev || out[0]?.id || "");
    });
    void supabase
      .from("clips")
      .select("id, voice, text, storage_path")
      .order("created_at", { ascending: false })
      .limit(30)
      .then(({ data }) => {
        if (live && data) setLibraryClips(data);
      });
    return () => {
      live = false;
    };
  }, [user, loadLibrary]);

  async function acceptFile(file: File, name: string) {
    const url = URL.createObjectURL(file);
    const seconds = await probeSeconds(url);
    setSource({ file, name, seconds, url });
    setResult(null);
    setSavedPath(null);
    setState((s) => nextChangeState(s, "source"));
    const problem = changeBlock({ seconds, bytes: file.size, type: file.type });
    if (problem) toast.error(problem);
  }

  async function pickLibraryClip(clip: LibraryClip) {
    setLoadingClip(clip.id);
    try {
      const { data, error } = await supabase.storage
        .from("clips")
        .createSignedUrl(clip.storage_path, 600);
      if (error || !data) throw new Error("Couldn't load that clip.");
      const blob = await (await fetch(data.signedUrl)).blob();
      const ext = clip.storage_path.split(".").pop() || "mp3";
      const name = (clip.text || clip.voice || "Library clip").slice(0, 60);
      await acceptFile(
        new File([blob], `${name}.${ext}`, { type: blob.type || "audio/mpeg" }),
        name,
      );
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't load that clip."));
    } finally {
      setLoadingClip(null);
    }
  }

  async function convert() {
    if (!canConvert || !source || !target) return;
    setState((s) => nextChangeState(s, "convert"));
    setResult(null);
    setSavedPath(null);
    try {
      const fd = new FormData();
      fd.append("file", source.file, source.file.name);
      fd.append("voiceId", target.id);
      fd.append("seconds", String(source.seconds));
      fd.append("removeNoise", removeNoise ? "true" : "false");
      const out = await runConvert({ data: fd });
      const blob = await (await fetch(`data:${out.mime};base64,${out.audio}`)).blob();
      setResult({ url: URL.createObjectURL(blob), blob });
      setState((s) => nextChangeState(s, "done"));
      void queryClient.invalidateQueries({ queryKey: ["usage", "month", user?.id] });
      toast.success(
        `Converted into ${target.name} — ${credits} credit${credits === 1 ? "" : "s"} used.`,
      );
    } catch (e) {
      setState((s) => nextChangeState(s, "fail"));
      toast.error(errorMessage(e, "Conversion failed. Nothing was saved."));
    }
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!result || !source || !target) return null;
    if (savedPath) return savedPath;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the converted audio."));
        reader.readAsDataURL(result.blob);
      });
      const saved = await saveClip({
        dataUrl,
        voice: convertedLabel(target.name),
        text: convertedText(source.name, target.name),
      });
      setSavedPath(saved.path);
      toast.success("Saved to My Library (labelled AI-generated).");
      return saved.path;
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't save to My Library."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendToTimeline() {
    if (!user || !source || !target) return;
    const path = await saveToLibrary();
    if (!path) return;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([
        {
          title: convertedLabel(target.name),
          path,
          seconds: Math.max(0.5, source.seconds),
          text: convertedText(source.name, target.name),
        },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="rounded-2xl border bg-card p-5">
        <h2 className="font-display text-lg font-bold">1 · Your performance</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Record (up to 30 minutes), upload, or pick a clip — each conversion is capped at 5 minutes
          by the voice provider, so trim longer takes. Timing, emotion and delivery carry over; only
          the voice changes.
        </p>
        <div className="mt-4 flex gap-2" role="tablist" aria-label="Source">
          {(
            [
              ["record", Mic, "Record"],
              ["upload", Upload, "Upload"],
              ["library", Library, "My Library"],
            ] as const
          ).map(([id, Icon, label]) => (
            <Button
              key={id}
              variant={tab === id ? "default" : "outline"}
              size="sm"
              onClick={() => setTab(id)}
              role="tab"
              aria-selected={tab === id}
            >
              <Icon className="mr-1 h-4 w-4" /> {label}
            </Button>
          ))}
        </div>

        <div className="mt-4">
          {tab === "record" && (
            <RecordStudio
              signedIn={!!user}
              useLabel="Use this recording"
              onUse={(file) => void acceptFile(file, "My recording")}
            />
          )}
          {tab === "upload" && (
            <div>
              <input
                ref={fileRef}
                type="file"
                accept="audio/*,video/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void acceptFile(f, f.name);
                  e.target.value = "";
                }}
              />
              <Button variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload className="mr-1 h-4 w-4" /> Choose an audio file
              </Button>
              <p className="mt-2 text-xs text-muted-foreground">
                MP3, WAV, M4A, WebM… up to 5 minutes per conversion (provider limit) and 25 MB. It
                stays on your device until you approve a conversion.
              </p>
            </div>
          )}
          {tab === "library" &&
            (user ? (
              <ul className="max-h-64 space-y-1 overflow-auto">
                {libraryClips.map((clip) => (
                  <li key={clip.id}>
                    <button
                      className="w-full rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted"
                      disabled={loadingClip === clip.id}
                      onClick={() => void pickLibraryClip(clip)}
                    >
                      <span className="font-medium">{clip.voice}</span>{" "}
                      <span className="text-muted-foreground">
                        {(clip.text || "").slice(0, 70)}
                      </span>
                      {loadingClip === clip.id && (
                        <Loader2 className="ml-2 inline h-4 w-4 animate-spin" />
                      )}
                    </button>
                  </li>
                ))}
                {!libraryClips.length && (
                  <li className="text-sm text-muted-foreground">
                    No clips yet — generate or record something first.
                  </li>
                )}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Sign in to pick from My Library.</p>
            ))}
        </div>

        {source && (
          <div className="mt-4 rounded-xl bg-muted/60 p-3">
            <p className="text-sm font-medium">
              Original · {source.name} · {formatChangeDuration(source.seconds)}
            </p>
            <audio controls src={source.url} className="mt-2 w-full" />
            {block && (
              <p className="mt-2 flex items-start gap-1 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {block}
              </p>
            )}
          </div>
        )}
      </section>

      <section className="rounded-2xl border bg-card p-5">
        <h2 className="font-display text-lg font-bold">2 · Hear it as…</h2>
        {user ? (
          <>
            <label className="mt-3 block text-sm font-medium" htmlFor="changer-voice">
              Target voice
            </label>
            <select
              id="changer-voice"
              className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm"
              value={targetId}
              onChange={(e) => {
                setTargetId(e.target.value);
                setResult(null);
                setSavedPath(null);
                if (source) setState((s) => nextChangeState(s, "source"));
              }}
            >
              <optgroup label="Premium voices">
                {voices
                  .filter((v) => v.kind === "premium")
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Your copied voices">
                {voices
                  .filter((v) => v.kind === "copied")
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
              </optgroup>
            </select>
            <p className="mt-1 text-xs text-muted-foreground">
              Stock voices are text-to-speech only, so they can't be conversion targets.
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            Sign in to choose a premium or copied target voice and convert. You can still record or
            upload above to see the exact estimate.
          </p>
        )}

        <label className="mt-4 flex items-center gap-2 text-sm">
          <Checkbox aria-label="Remove background noise" checked={removeNoise} onCheckedChange={(v) => setRemoveNoise(v === true)} />
          Remove background noise
        </label>

        <div className="mt-4 rounded-xl bg-muted/60 p-3 text-sm" aria-live="polite">
          {source ? (
            <>
              <p>
                <strong>
                  {credits} credit{credits === 1 ? "" : "s"}
                </strong>{" "}
                for {formatChangeDuration(source.seconds)} of audio (20 credits per minute, minimum
                1).
              </p>
              {user && creditsLeft !== null && (
                <p className="text-muted-foreground">
                  You have {creditsLeft.toLocaleString()} credits left
                  {premiumLeft !== null &&
                    ` and ${premiumLeft.toLocaleString()} premium-voice characters (this uses about ${charEquiv.toLocaleString()})`}
                  .
                </p>
              )}
              {overCredits && (
                <p className="text-destructive">Not enough credits left for this conversion.</p>
              )}
              {overPremium && !overCredits && (
                <p className="text-destructive">
                  This would exceed your monthly premium-voice allowance.
                </p>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">
              Add a recording to see the exact estimate — 20 credits per minute, minimum 1, shown
              before anything spends.
            </p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">
            Converted audio is AI-generated and is labelled that way in My Library and downloads.
            Only convert voices you have the right to use.
          </p>
        </div>

        <Button className="mt-4 w-full" disabled={!canConvert} onClick={() => void convert()}>
          {state === "converting" ? (
            <>
              <Loader2 className="mr-1 h-4 w-4 animate-spin" /> Converting…
            </>
          ) : (
            <>
              <Sparkles className="mr-1 h-4 w-4" /> Approve &amp; convert
              {source ? ` — ${credits} credit${credits === 1 ? "" : "s"}` : ""}
            </>
          )}
        </Button>
        {!user && (
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Sign in to convert — estimates above are exact either way.
          </p>
        )}

        {state === "failed" && (
          <p className="mt-3 flex items-start gap-1 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> Conversion failed — check the
            message above and try again. Provider failures are refunded automatically.
          </p>
        )}

        {result && target && source && (
          <div className="mt-4 rounded-xl border p-3">
            <p className="text-sm font-medium">
              Converted · {target.name}{" "}
              <span className="text-muted-foreground">(AI-generated)</span>
            </p>
            <audio controls src={result.url} className="mt-2 w-full" />
            <p className="mt-1 text-xs text-muted-foreground">
              A/B it against the original on the left — same performance, new voice.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => void saveToLibrary()}
              >
                <Save className="mr-1 h-4 w-4" /> {savedPath ? "In My Library" : "Save to Library"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => download(result.url, convertedFileName(source.name, target.name))}
              >
                <Download className="mr-1 h-4 w-4" /> Download MP3
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => void sendToTimeline()}
              >
                <Layers className="mr-1 h-4 w-4" /> Send to Timeline
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!canConvert}
                onClick={() => void convert()}
              >
                <RefreshCw className="mr-1 h-4 w-4" /> Convert again ({credits} cr)
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
