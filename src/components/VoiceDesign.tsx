import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Bookmark, Loader2, Play, Sparkles, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { generateSpeech, speakWithLibraryVoice } from "@/lib/studio.functions";
import { elevenIdOf, isElevenSelection } from "@/lib/voice-library";
import { matchVoices, type VoiceMatch } from "@/lib/voice-design";
import { presetInput } from "@/lib/voice-preset";
import { useVoiceLibrary } from "@/components/VoiceLibrary";
import { PREVIEW_LINE } from "@/lib/voices";

/**
 * Voice design by description: describe the voice you want and Vocalis
 * casts the best-matching real stock + premium voices, with reasons,
 * free previews, one-tap apply, and save-as-preset.
 */
export function VoiceDesign({
  userId,
  signedIn,
  disabled,
  onApply,
}: {
  userId: string | undefined;
  signedIn: boolean;
  disabled?: boolean;
  onApply: (selection: string, name: string, style: string) => void;
}) {
  const [brief, setBrief] = useState("");
  const [matches, setMatches] = useState<VoiceMatch[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [audio, setAudio] = useState<{ selection: string; url: string } | null>(null);
  const library = useVoiceLibrary(signedIn);
  const speak = useServerFn(generateSpeech);
  const speakLibrary = useServerFn(speakWithLibraryVoice);
  const client = useQueryClient();

  function find() {
    if (!brief.trim()) return;
    setMatches(matchVoices(brief, library.data?.voices ?? []));
    setAudio(null);
  }

  async function preview(m: VoiceMatch) {
    if (m.previewUrl) {
      setAudio({ selection: m.selection, url: m.previewUrl });
      return;
    }
    if (!signedIn) {
      toast.error("Sign in for free voice previews.");
      return;
    }
    setBusy(`preview:${m.selection}`);
    try {
      const r = isElevenSelection(m.selection)
        ? await speakLibrary({
            data: { text: PREVIEW_LINE, voiceId: elevenIdOf(m.selection)!, preview: true },
          })
        : await speak({
            data: { text: PREVIEW_LINE, voice: m.selection, style: m.style, preview: true },
          });
      setAudio({ selection: m.selection, url: `data:${r.mime};base64,${r.audio}` });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setBusy(null);
    }
  }

  async function savePreset(m: VoiceMatch) {
    if (!userId) {
      toast.error("Sign in to save voice presets.");
      return;
    }
    setBusy(`save:${m.selection}`);
    try {
      const name = `${m.name} — ${brief.trim()}`.slice(0, 60);
      const input = presetInput(name, { voice: m.selection, style: m.style });
      const { error } = await supabase.from("voice_presets").insert(input);
      if (error) throw error;
      await client.invalidateQueries({ queryKey: ["voice-presets", userId] });
      toast.success(`Saved preset “${name}”`);
    } catch (e) {
      toast.error(
        typeof e === "object" && e !== null && "code" in e && e.code === "23505"
          ? "You already have a preset with that name."
          : e instanceof Error
            ? e.message
            : "Couldn't save the preset.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="studio-panel p-5" aria-label="Design a voice">
      <div className="flex items-center gap-2">
        <Wand2 className="h-4 w-4 text-primary" />
        <h2 className="font-display text-xl font-semibold">Design a voice</h2>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Describe the voice — Vocalis casts the best-matching real voices. Free to search and
        preview.
      </p>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          find();
        }}
      >
        <Input
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          placeholder="Warm Canadian narrator, 40s, calm…"
          aria-label="Describe the voice you want"
          className="bg-surface"
          maxLength={200}
        />
        <Button type="submit" variant="secondary" disabled={disabled || !brief.trim()}>
          <Sparkles className="h-4 w-4" /> Cast
        </Button>
      </form>
      {!signedIn && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Showing stock voices — sign in to cast from the premium library too.
        </p>
      )}
      {matches.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {matches.map((m) => (
            <div key={m.selection} className="rounded-xl border bg-surface p-3">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold">
                    {m.name}{" "}
                    <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-muted-foreground">
                      {m.kind}
                    </span>
                  </p>
                  <p className="truncate text-[10px] capitalize text-muted-foreground">{m.blurb}</p>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 shrink-0"
                  disabled={disabled || busy !== null}
                  aria-label={`Preview ${m.name} free`}
                  title="Free preview"
                  onClick={() => preview(m)}
                >
                  {busy === `preview:${m.selection}` ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-4 w-4" />
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={disabled}
                  onClick={() => {
                    onApply(m.selection, m.kind === "premium" ? m.name : "", m.style);
                    toast.success(`${m.name} cast — preview or generate when ready`);
                  }}
                >
                  Use voice
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 shrink-0"
                  disabled={disabled || busy !== null || !signedIn}
                  aria-label={`Save ${m.name} casting as preset`}
                  title="Save as preset"
                  onClick={() => savePreset(m)}
                >
                  {busy === `save:${m.selection}` ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Bookmark className="h-4 w-4" />
                  )}
                </Button>
              </div>
              {m.reasons.length > 0 && (
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  Why: {m.reasons.join(" · ")}
                </p>
              )}
              {audio?.selection === m.selection && (
                <audio controls autoPlay src={audio.url} className="mt-2 w-full" />
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
