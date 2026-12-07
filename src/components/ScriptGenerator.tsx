import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { ChevronDown, Loader2, PenLine, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { askClaude } from "@/lib/studio.functions";

const LENGTHS = [
  { label: "15 sec", words: 40 },
  { label: "30 sec", words: 75 },
  { label: "1 min", words: 150 },
  { label: "3 min", words: 450 },
  { label: "5 min", words: 750 },
];
const TONES = ["Friendly", "Professional", "Energetic", "Calm", "Funny", "Inspiring", "Dramatic"];

export function ScriptGenerator({
  onScript,
  disabled,
}: {
  onScript: (s: string) => void;
  disabled?: boolean;
}) {
  const claude = useServerFn(askClaude);
  const [topic, setTopic] = useState("");
  const [length, setLength] = useState(1);
  const [tone, setTone] = useState("Friendly");
  const [busy, setBusy] = useState(false);

  async function write() {
    setBusy(true);
    try {
      const l = LENGTHS[length] ?? LENGTHS[1]!;
      const r = await claude({
        data: {
          text: "",
          instruction: `Write a complete, ready-to-record script about: ${topic}. Tone: ${tone.toLowerCase()}. Length: about ${l.words} words (roughly ${l.label} when spoken). Include a strong opening hook and a clear ending.`,
        },
      });
      onScript(r.text);
      toast.success("Your script is ready");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't write the script");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="group mt-5 overflow-hidden rounded-2xl border bg-surface">
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 transition-colors hover:bg-secondary/50">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-creative/10 text-creative"><PenLine className="h-4 w-4" /></span>
        <span className="flex-1"><span className="block text-sm font-semibold">Write a script for me</span><span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">Choose a topic, length and tone</span></span>
        <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t p-4">
        <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground" htmlFor="script-topic">What’s your idea?</label>
        <Input
          id="script-topic"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="For example, launching our new coffee shop"
          maxLength={300}
          className="mt-2 bg-background"
        />
        <div className="mt-4 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Length</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {LENGTHS.map((l, i) => (
            <Button key={l.label} size="sm" variant={length === i ? "default" : "outline"} onClick={() => setLength(i)}>{l.label}</Button>
          ))}
        </div>
        <div className="mt-4 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Tone</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {TONES.map((t) => (
            <Button key={t} size="sm" variant={tone === t ? "default" : "outline"} onClick={() => setTone(t)}>{t}</Button>
          ))}
        </div>
        <Button className="mt-5 w-full" disabled={busy || disabled || !topic.trim()} onClick={write}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {busy ? "Writing your script…" : "Write my script"}
        </Button>
      </div>
    </details>
  );
}
