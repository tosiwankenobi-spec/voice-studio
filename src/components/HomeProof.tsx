import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  AudioLines,
  AudioWaveform,
  BookOpen,
  Check,
  Clapperboard,
  Layers,
  Megaphone,
  Mic2,
  Music,
  Scissors,
  ScrollText,
  Sparkles,
  Users,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { FREE_PREVIEW_CHARS, FREE_PREVIEWS_PER_DAY } from "@/lib/costs";
import {
  batchDemo,
  costDemo,
  creditExamples,
  demoDuration,
  tagPlayground,
  type DemoVoiceKind,
} from "@/lib/home-demo";
import { formatPlanPrice } from "@/lib/plans";

/**
 * Homepage proof: interactive zero-spend demos running the real product
 * logic (emotion-tags segmentation, costs.ts pricing, batch splitting),
 * feature proof for what actually shipped, use cases, and plain pricing.
 * No invented numbers, testimonials, or audio — free previews need an
 * account, so the "hear it" path is an honest sign-in CTA with real limits.
 */

const TAG_SAMPLE =
  "[warm] Welcome back to the show. [whispers] We have been keeping a secret. [pause] [excited] Today, everything changes!";
const COST_SAMPLE =
  "Welcome to Maple Street Bakery. Every morning starts before sunrise, with dough proofing, ovens warming, and the first trays of sourdough hitting the shelves by seven.";
const BATCH_SAMPLE = `Chapter 1: The Beginning
The harbour was quiet when Mara stepped off the ferry, her suitcase bumping over the boards.

Chapter 2: The Middle
By noon the whole town knew she was back, and nobody would say why she had left.

Chapter 3: The End
She opened the letter at last, and laughed out loud on the empty pier.`;

const VERA_PROMPTS = [
  "Make a 30-second podcast intro",
  "Make an audiobook from my novel",
  "How much does a 10-minute narration cost?",
  "Find me a warm narrator voice",
];

function askVera(prompt: string) {
  window.dispatchEvent(new CustomEvent("vocalis:ask-vera", { detail: { prompt } }));
}

function DemoShell({
  title,
  blurb,
  children,
}: {
  title: string;
  blurb: string;
  children: React.ReactNode;
}) {
  return (
    <section className="studio-panel flex min-w-0 flex-col p-5" aria-label={title}>
      <h3 className="font-display text-lg font-semibold tracking-[-0.02em]">{title}</h3>
      <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{blurb}</p>
      <div className="mt-4 flex flex-1 flex-col">{children}</div>
    </section>
  );
}

const textareaClass =
  "w-full rounded-xl border bg-background/70 p-3 text-sm leading-6 outline-none transition-colors focus:border-primary/50 focus:ring-2 focus:ring-primary/20";

function TagDemo() {
  const [text, setText] = useState(TAG_SAMPLE);
  const result = useMemo(() => tagPlayground(text), [text]);
  return (
    <DemoShell
      title="Direct the delivery"
      blurb="Emotion tags are stage direction — never spoken, never charged. Edit the line and watch it segment exactly like the studio does."
    >
      <label className="sr-only" htmlFor="demo-tags">
        Script with emotion tags
      </label>
      <textarea
        id="demo-tags"
        className={textareaClass}
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {result.problem ? (
        <p className="mt-3 text-xs text-destructive" role="status">
          {result.problem}
        </p>
      ) : (
        <>
          <ol className="mt-3 space-y-2">
            {result.segments.map((segment, i) => (
              <li key={i} className="flex items-start gap-2.5 rounded-xl bg-surface p-3">
                <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide text-primary">
                  {segment.direction}
                </span>
                <span className="min-w-0 text-[13px] leading-5">
                  {segment.pauseBefore > 0 && (
                    <span className="mr-1.5 text-muted-foreground">
                      ({segment.pauseBefore.toFixed(1)}s silence)
                    </span>
                  )}
                  {segment.text}
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-auto pt-4 text-xs leading-5 text-muted-foreground" aria-live="polite">
            <strong className="text-foreground">{result.spokenChars} spoken characters</strong> ·{" "}
            {result.directionChars} characters of direction, free ·{" "}
            <strong className="text-foreground">
              {result.credits} credit{result.credits === 1 ? "" : "s"}
            </strong>{" "}
            · about {demoDuration(result.estSeconds)} of speech
          </p>
        </>
      )}
    </DemoShell>
  );
}

function CostDemo() {
  const [text, setText] = useState(COST_SAMPLE);
  const [kind, setKind] = useState<DemoVoiceKind>("stock");
  const result = useMemo(() => costDemo(text, kind), [text, kind]);
  return (
    <DemoShell
      title="Know the cost first"
      blurb="Paste any script. The price you see here is the price the studio charges — shown before you generate, every time."
    >
      <label className="sr-only" htmlFor="demo-cost">
        Script to price
      </label>
      <textarea
        id="demo-cost"
        className={textareaClass}
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="mt-3 flex gap-2" role="group" aria-label="Voice type">
        {(
          [
            ["stock", "Stock voice"],
            ["premium", "Premium / your voice"],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={kind === value ? "default" : "outline"}
            aria-pressed={kind === value}
            onClick={() => setKind(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      {result.problem ? (
        <p className="mt-3 text-xs text-destructive" role="status">
          {result.problem}
        </p>
      ) : (
        <p className="mt-auto pt-4 text-xs leading-5 text-muted-foreground" aria-live="polite">
          <strong className="text-foreground">
            {result.spokenChars.toLocaleString()} characters
          </strong>{" "}
          · about {demoDuration(result.estSeconds)} of speech ·{" "}
          <strong className="text-foreground">
            {result.credits} credit{result.credits === 1 ? "" : "s"}
          </strong>
          {result.premiumChars > 0 && (
            <> · {result.premiumChars.toLocaleString()} premium characters</>
          )}
        </p>
      )}
    </DemoShell>
  );
}

function BatchDemo() {
  const [text, setText] = useState(BATCH_SAMPLE);
  const result = useMemo(() => batchDemo(text), [text]);
  const examples = creditExamples();
  return (
    <DemoShell
      title="Price a whole audiobook"
      blurb="Paste chapters the way you'd paste a manuscript. Batch Studio splits and prices them exactly like this, then queues the narration."
    >
      <label className="sr-only" htmlFor="demo-batch">
        Chapters to split and price
      </label>
      <textarea
        id="demo-batch"
        className={textareaClass}
        rows={6}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {result.chapters.length > 0 && (
        <>
          <ol className="mt-3 space-y-1.5">
            {result.chapters.map((chapter, i) => (
              <li
                key={i}
                className="flex items-baseline justify-between gap-3 rounded-lg bg-surface px-3 py-2 text-[13px]"
              >
                <span className="min-w-0 truncate font-medium">{chapter.title}</span>
                <span className="shrink-0 text-muted-foreground">
                  {demoDuration(chapter.estSeconds)} · {chapter.credits} credit
                  {chapter.credits === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-auto pt-4 text-xs leading-5 text-muted-foreground" aria-live="polite">
            <strong className="text-foreground">
              {result.totalCredits} credit{result.totalCredits === 1 ? "" : "s"} total
            </strong>{" "}
            · about {demoDuration(result.totalSeconds)} of narration
            {result.fitsTrial
              ? ` — inside the free trial's ${examples.trialCredits} credits.`
              : result.fitsCreatorMonth
                ? " — inside one Creator month."
                : "."}
          </p>
        </>
      )}
    </DemoShell>
  );
}

const FEATURES = [
  {
    icon: Sparkles,
    title: "Vera, your guide",
    body: "Ask for a podcast intro or an audiobook and Vera shows the plan and exact credit estimate first. Nothing spends until you approve.",
    example: "“Make a 10-second intro” → plan card → approve → clip in your library.",
    to: "/voice" as const,
    cta: "Try a prompt below",
  },
  {
    icon: Wand2,
    title: "Emotion tags + voice design",
    body: "Direct whispers, excitement and pauses inline — tags are never spoken or charged. Describe a voice and get cast matches with reasons.",
    example: "[whispers] the last line, [excited] the call to action.",
    to: "/voice" as const,
    cta: "Open Voice studio",
  },
  {
    icon: Layers,
    title: "Multitrack Timeline",
    body: "Video, voice, music with ducking, effects and captions on five tracks — transitions, split/trim, autosave, free export.",
    example: "Crossfade two scenes under narration, export 9:16 with captions burned in.",
    to: "/timeline" as const,
    cta: "Open Timeline",
  },
  {
    icon: BookOpen,
    title: "Batch Studio & audiobooks",
    body: "Paste a manuscript, split it into chapters, approve one exact estimate, and download a numbered zip or one combined MP3.",
    example: "30 chapters priced up front — no per-chapter surprises.",
    to: "/batch" as const,
    cta: "Open Batch Studio",
  },
  {
    icon: Scissors,
    title: "Record + filler cleanup",
    body: "Record screen, camera or mic, then remove ums, repeats and retakes with an A/B preview. Cleanup is free and undoable.",
    example: "A rambling take becomes a tight edit, word by word.",
    to: "/editor" as const,
    cta: "Open Recording Editor",
  },
  {
    icon: Music,
    title: "Built-in sounds & music",
    body: "Six loopable music beds and 19 sound effects, rendered in your browser — free, no credits, ready to layer on the Timeline.",
    example: "Calm Piano bed ducking under your voice, a whoosh on the cut.",
    to: "/timeline" as const,
    cta: "Hear the library in Timeline",
  },
  {
    icon: AudioWaveform,
    title: "Audiogram maker",
    body: "Turn a clip into a 9:16, 1:1 or 16:9 social video with an animated waveform, your brand colours and logo — free, in your browser.",
    example: "A 30-second podcast quote becomes a Reel-ready video.",
    to: "/audiogram" as const,
    cta: "Open Audiogram maker",
  },
  {
    icon: AudioWaveform,
    title: "Tone & metronome generator",
    body: "Test tones, sweeps, noise colours and click tracks with exact duration — free, in your browser.",
    example: "A440 tuning, 1 kHz line-up tone, 120 BPM count-in.",
    to: "/tone-generator" as const,
    cta: "Open Tone generator",
  },
  {
    icon: ScrollText,
    title: "Teleprompter",
    body: "Paste a script and it scrolls at exactly your reading pace — mirror modes for beam-splitter rigs, focus band, countdown, fullscreen, record while you read.",
    example: "140 wpm, mirrored for the glass, take saved to My Library.",
    to: "/teleprompter" as const,
    cta: "Open Teleprompter",
  },
];

const USE_CASES = [
  {
    icon: Mic2,
    title: "Podcast",
    body: "Intro, dialogue scenes, filler cleanup and music beds in one place.",
    to: "/dialogue" as const,
  },
  {
    icon: BookOpen,
    title: "Audiobook",
    body: "Chapter split, exact estimate, queued narration, numbered downloads.",
    to: "/batch" as const,
  },
  {
    icon: Megaphone,
    title: "Product ad",
    body: "Product page to captioned vertical video with a directed voiceover.",
    to: "/ad" as const,
  },
  {
    icon: Clapperboard,
    title: "Narrated video",
    body: "Script to scenes, captions, transitions and a branded export.",
    to: "/video" as const,
  },
  {
    icon: Users,
    title: "Dialogue scene",
    body: "Every speaker cast and directed separately, tags and all.",
    to: "/dialogue" as const,
  },
  {
    icon: AudioLines,
    title: "Voiceover",
    body: "Stock, premium or your own copied voice — priced before you generate.",
    to: "/voice" as const,
  },
];

export function HomeProof({ signedIn }: { signedIn: boolean }) {
  const examples = creditExamples();
  return (
    <>
      <section className="mt-12" aria-labelledby="demo-heading">
        <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
          Try it right here — no account, no credits
        </p>
        <h2
          id="demo-heading"
          className="mt-2 font-display text-2xl font-semibold tracking-[-0.035em]"
        >
          Proof, not promises
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          These demos run the studio's real pricing and direction logic in your browser. To actually
          hear a voice, sign in for free first-sentence previews — up to {FREE_PREVIEW_CHARS}{" "}
          characters, {FREE_PREVIEWS_PER_DAY} a day, no credits spent.
        </p>
        <div className="mt-5 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-3">
          <TagDemo />
          <CostDemo />
          <BatchDemo />
        </div>
        <div className="studio-panel mt-4 flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-lg font-semibold">Ask Vera</h3>
            <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
              Vera understands the whole studio, plans the workflow, and prices it before anything
              runs. Help is always free.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {VERA_PROMPTS.map((prompt) => (
              <Button
                key={prompt}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => askVera(prompt)}
              >
                {prompt}
              </Button>
            ))}
          </div>
        </div>
      </section>

      <section className="mt-12" aria-labelledby="features-heading">
        <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
          What's inside
        </p>
        <h2
          id="features-heading"
          className="mt-2 font-display text-2xl font-semibold tracking-[-0.035em]"
        >
          One studio, start to final cut
        </h2>
        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, body, example, to, cta }) => (
            <article key={title} className="studio-panel flex flex-col p-5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <h3 className="mt-4 font-display text-lg font-semibold">{title}</h3>
              <p className="mt-1.5 flex-1 text-[13px] leading-5 text-muted-foreground">{body}</p>
              <p className="mt-3 rounded-lg bg-surface px-3 py-2 text-xs leading-5 text-muted-foreground">
                {example}
              </p>
              <Link
                to={to}
                className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
              >
                {cta}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </article>
          ))}
        </div>
      </section>

      <section className="mt-12" aria-labelledby="usecases-heading">
        <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
          Made for
        </p>
        <h2
          id="usecases-heading"
          className="mt-2 font-display text-2xl font-semibold tracking-[-0.035em]"
        >
          What will you make first?
        </h2>
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {USE_CASES.map(({ icon: Icon, title, body, to }) => (
            <Link
              key={title}
              to={to}
              className="studio-panel group flex items-start gap-4 p-5 transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/35"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block font-display text-base font-semibold">{title}</span>
                <span className="mt-1 block text-[13px] leading-5 text-muted-foreground">
                  {body}
                </span>
              </span>
              <ArrowRight
                className="ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                aria-hidden="true"
              />
            </Link>
          ))}
        </div>
      </section>

      <section className="mt-12" aria-labelledby="pricing-heading">
        <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
          Pricing, in plain language
        </p>
        <h2
          id="pricing-heading"
          className="mt-2 font-display text-2xl font-semibold tracking-[-0.035em]"
        >
          What's a credit?
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
          One credit covers about {examples.stockCharsPerCredit.toLocaleString()} characters of
          stock-voice speech — roughly a minute of narration. Premium and your-own-voice speech runs
          about {examples.premiumCharsPerCredit.toLocaleString()} characters per credit. Editing,
          cleanup, sounds and export are free. Every generation shows its exact cost before you
          approve it, and generation simply stops at your limit — you're never charged for overage.
        </p>
        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <article className="studio-panel flex flex-col p-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
              Free trial
            </p>
            <h3 className="mt-2 font-display text-2xl font-semibold">CA$0 — no card required</h3>
            <ul className="mt-4 flex-1 space-y-2.5 text-sm text-muted-foreground">
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                {examples.trialCredits} credits, one time — about{" "}
                {examples.trialStockChars.toLocaleString()} characters of stock narration
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                {examples.trialPremiumChars.toLocaleString()} premium-voice characters a month
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                Free previews, {FREE_PREVIEWS_PER_DAY} a day
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                Stock voices, images and core editing (no voice copying or motion clips)
              </li>
            </ul>
            {!signedIn && (
              <Button asChild className="mt-6 self-start">
                <Link to="/auth" search={{}}>
                  Start free
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            )}
          </article>
          <article className="studio-panel flex flex-col border-primary/30 p-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-primary">
              Creator
            </p>
            <h3 className="mt-2 font-display text-2xl font-semibold">
              {formatPlanPrice("creator")}/month{" "}
              <span className="text-base font-normal text-muted-foreground">
                + tax, cancel anytime
              </span>
            </h3>
            <ul className="mt-4 flex-1 space-y-2.5 text-sm text-muted-foreground">
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                {examples.creatorCredits.toLocaleString()} credits every month — up to about{" "}
                {examples.creatorStockChars.toLocaleString()} characters (
                {examples.creatorStockMinutes.toLocaleString()}+ minutes) of stock narration
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                {examples.creatorPremiumChars.toLocaleString()} premium-voice characters a month
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                Voice copying, full premium library, motion clips, Batch queues and Timeline export
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                Credits reset on the 1st; cancel keeps Creator until the period ends
              </li>
            </ul>
            <Button asChild variant="outline" className="mt-6 self-start">
              <Link to="/pricing">
                See full pricing
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </article>
        </div>
      </section>
    </>
  );
}
