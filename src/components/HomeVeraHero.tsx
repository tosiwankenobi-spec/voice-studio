import { useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Sparkles, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HOME_OUTCOMES, homePrompt, homeUploadBlock, stashHomeUpload } from "@/lib/home-vera";
import { VERA_NAME } from "@/lib/vera";

/**
 * Home hero prompt: "What can I help you with?"
 *
 * Typing or tapping an outcome feeds Vera's real send path (action mode:
 * plan card with exact estimate, approve gate before any spend). Signed
 * out, outcome chips route honestly — free browser tools with no account,
 * account-only work labelled sign-in first. The upload affordance hands
 * the recording to Studio Sound in-memory (same tab); the file never
 * leaves the device and is gone on refresh, which the copy states.
 */
export function HomeVeraHero({ signedIn }: { signedIn: boolean }) {
  const navigate = useNavigate();
  const [prompt, setPrompt] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  function askVera(text: string) {
    window.dispatchEvent(new CustomEvent("vocalis:ask-vera", { detail: { prompt: text } }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = homePrompt(prompt);
    if (!text) return;
    setPrompt("");
    askVera(text);
  }

  function onUpload(file: File | undefined) {
    if (!file) return;
    const block = homeUploadBlock(file);
    if (block) {
      toast.error(block);
      return;
    }
    stashHomeUpload(file);
    toast.success(
      `Loaded “${file.name}” into Studio Sound — it stays on this device. ${VERA_NAME} co-editor is on the right there.`,
    );
    void navigate({ to: "/enhance" });
  }

  return (
    <div data-testid="home-vera-hero">
      <form
        className="mt-7 flex flex-col gap-2.5 rounded-2xl border bg-background/75 p-2 shadow-panel backdrop-blur-sm sm:flex-row"
        onSubmit={submit}
      >
        <label className="sr-only" htmlFor="home-vera-prompt">
          What can I help you with?
        </label>
        <Input
          id="home-vera-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="What can I help you with? Try “make my podcast intro”…"
          maxLength={1000}
          className="h-11 flex-1 border-0 bg-transparent px-3 shadow-none focus-visible:ring-0"
        />
        <input
          ref={fileRef}
          type="file"
          accept="audio/*,video/*"
          className="hidden"
          aria-label="Upload a recording"
          onChange={(e) => {
            onUpload(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          className="px-4"
          onClick={() => fileRef.current?.click()}
        >
          <Upload className="h-4 w-4" />
          Upload recording
        </Button>
        <Button type="submit" className="px-6" disabled={!prompt.trim()}>
          <Sparkles className="h-4 w-4" />
          Ask {VERA_NAME}
          <ArrowRight className="h-4 w-4" />
        </Button>
      </form>
      <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
        {signedIn
          ? `${VERA_NAME} shows a plan with the exact credit estimate first — nothing spends until you approve. Uploads stay on this device.`
          : `Instant answers are free signed out. Uploads open in Studio Sound's free tools and stay on this device.`}
      </p>
      <div className="mt-4 flex flex-wrap gap-2" aria-label="Start with an outcome">
        {HOME_OUTCOMES.map((outcome) =>
          signedIn ? (
            <button
              key={outcome.id}
              type="button"
              data-testid={`home-outcome-${outcome.id}`}
              onClick={() => askVera(outcome.prompt)}
              className="rounded-full border border-primary/30 bg-primary/5 px-3.5 py-2 text-left text-xs font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              {outcome.label}
              <span className="block text-[10px] font-normal text-muted-foreground">
                {outcome.costNote}
              </span>
            </button>
          ) : (
            <Link
              key={outcome.id}
              to={outcome.signedOutRoute}
              search={{} as never}
              data-testid={`home-outcome-${outcome.id}`}
              className="rounded-full border border-primary/30 bg-primary/5 px-3.5 py-2 text-left text-xs font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              {outcome.label}
              <span className="block text-[10px] font-normal text-muted-foreground">
                {outcome.signedOutNote} · {outcome.costNote}
              </span>
            </Link>
          ),
        )}
      </div>
    </div>
  );
}
