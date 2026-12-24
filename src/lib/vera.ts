import {
  creditsFor,
  ELEVENLABS_MONTHLY_CHAR_CAPS,
  FREE_PREVIEW_CHARS,
  FREE_PREVIEWS_PER_DAY,
  MONTHLY_ALLOWANCE,
  PRICES,
  TRIAL_CREDITS,
} from "./costs";
import { CREDIT_PACKS, PLAN_CATALOG, formatPackPrice, formatPlanPrice } from "./plans";
import { TOOL_COUNTS } from "./tool-finder";

/**
 * Vera — the dedicated in-app help agent for Vocalis.
 *
 * This module is pure (no React, no server imports) so the same grounded
 * knowledge base powers three things:
 *  1. instant deterministic answers in the browser (free, works signed-out),
 *  2. the system prompt for the signed-in Claude help call, and
 *  3. the allowlist that turns model output into safe navigation buttons.
 *
 * Every fact below is derived from the app itself: routes in src/routes,
 * prices/caps in src/lib/costs.ts, the plan catalog in src/lib/plans.ts.
 * Never add a feature, price or policy here that the code does not have.
 */

export const VERA_NAME = "Vera";
export const VERA_TAGLINE = "your Vocalis guide";

/** Internal routes Vera may send people to. Anything else is rejected. */
export const VERA_ROUTES = {
  "/": "Open Overview",
  "/voice": "Open Voice studio",
  "/dialogue": "Open Multi-voice",
  "/editor": "Open Recording Editor",
  "/video": "Open Video Studio",
  "/timeline": "Open Timeline Studio",
  "/batch": "Open Batch Studio",
  "/voice-changer": "Open Voice changer",
  "/dubbing": "Open Dubbing studio",
  "/enhance": "Open Studio Sound",
  "/tools": "Open audio tools",
  "/audiogram": "Open Audiogram maker",
  "/tone-generator": "Open Tone & metronome generator",
  "/teleprompter": "Open Teleprompter",
  "/templates": "Open Templates",
  "/publish": "Open Publish Kit",
  "/ad": "Open Product Ad",
  "/avatar": "Open Talking Avatar",
  "/images": "Open Image Studio",
  "/projects": "Open Projects",
  "/library": "Open My Library",
  "/voices": "Open My Voices",
  "/pronunciation": "Open Pronunciation dictionary",
  "/brand": "Open Brand Kit",
  "/developer": "Open Developer API",
  "/api-docs": "Read API documentation",
  "/usage": "Open Usage & credits",
  "/pricing": "See plans & pricing",
  "/auth": "Sign in",
  "/responsible-use": "Read Responsible Use",
  "/privacy": "Read Privacy Policy",
  "/terms": "Read Terms of Use",
  "/support": "Contact support",
} as const;

export type VeraRoute = keyof typeof VERA_ROUTES;

export type VeraAction = { route: VeraRoute; label: string };

export function veraAction(route: VeraRoute): VeraAction {
  return { route, label: VERA_ROUTES[route] };
}

export function isVeraRoute(value: unknown): value is VeraRoute {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(VERA_ROUTES, value);
}

/**
 * Parse navigation actions out of model text. The model is told to end with
 * tokens like [[open:/pricing]]. Only allowlisted internal routes survive,
 * labels always come from the allowlist (never from the model), every
 * [[...]] token is stripped from the visible text, and at most 3 actions
 * are kept. Arbitrary links in model output therefore cannot become buttons.
 */
export function parseVeraActions(text: string): {
  text: string;
  actions: VeraAction[];
  chips: string[];
} {
  const actions: VeraAction[] = [];
  const chips: string[] = [];
  const seen = new Set<string>();
  const cleaned = String(text ?? "").replace(/\[\[([^\]]{0,160})\]\]/g, (_whole, inner: string) => {
    const match = /^\s*open\s*:\s*(\S+)\s*$/.exec(inner);
    if (match && isVeraRoute(match[1]) && !seen.has(match[1]) && actions.length < 3) {
      seen.add(match[1]);
      actions.push(veraAction(match[1]));
    }
    const chip = /^\s*chip\s*:\s*(.+?)\s*$/.exec(inner);
    if (chip && chips.length < 3) {
      const label = chip[1]!.replace(/[[\]]/g, "").slice(0, 80).trim();
      if (label && !chips.includes(label)) chips.push(label);
    }
    return "";
  });
  return { text: cleaned.replace(/\n{3,}/g, "\n\n").trim(), actions, chips };
}

/**
 * Actions that make sense for the current auth state. A signed-in user must
 * never be offered a "Sign in" button (instant answers and stored chats
 * carry /auth actions that were minted while signed out).
 */
export function filterVeraActions(actions: VeraAction[], signedIn: boolean): VeraAction[] {
  return signedIn ? actions.filter((a) => a.route !== "/auth") : actions;
}

export type VeraPage = {
  route: VeraRoute;
  label: string;
  greeting: string;
  suggestions: string[];
};

export const VERA_PAGES: Record<VeraRoute, VeraPage> = {
  "/": {
    route: "/",
    label: "Overview",
    greeting:
      "Hi, I'm Vera — your Vocalis guide. Tell me what you want to make and I'll point you to the right studio and walk you through it.",
    suggestions: [
      "I want to make a podcast — where do I start?",
      "What can Vocalis do?",
      "How do credits and the free trial work?",
      "I want to make a video ad for my product",
    ],
  },
  "/voice": {
    route: "/voice",
    label: "Voice studio",
    greeting:
      "You're in the Voice studio. I can help you pick a voice, direct the delivery, use line takes, or keep the cost down.",
    suggestions: [
      "How do I make a voiceover step by step?",
      "How do free previews work?",
      "How do line takes and chosen takes work?",
      "Write my script for me",
    ],
  },
  "/dialogue": {
    route: "/dialogue",
    label: "Multi-voice dialogue",
    greeting:
      "You're in Multi-voice. Ask me about casting speakers, directing each line, or exporting the conversation with captions.",
    suggestions: [
      "How do I cast two speakers?",
      "How do I export dialogue with captions?",
      "How do I make a dialogue scene?",
      "How do I direct emotion and pace per line?",
    ],
  },
  "/editor": {
    route: "/editor",
    label: "Recording Editor",
    greeting:
      "You're in the Recording Editor. I can explain cleanup, word patching, speakers, dubbing and social clips.",
    suggestions: [
      "How do I clean up my recording?",
      "How do I patch or replace a word?",
      "How do I dub this recording into another language?",
      "How do social clips work?",
    ],
  },
  "/video": {
    route: "/video",
    label: "Video Studio",
    greeting:
      "You're in Video Studio. Ask me about scenes, drafts, captions, dubbing, series templates or export sizes.",
    suggestions: [
      "How do I turn a script into a video?",
      "How do video drafts and draft links work?",
      "Which export size and captions should I pick?",
      "How do I dub my video?",
    ],
  },
  "/timeline": {
    route: "/timeline",
    label: "Timeline Studio",
    greeting:
      "You're in Timeline Studio. Ask me about tracks, trimming, ducking music under your voice, captions or exporting.",
    suggestions: [
      "How does the multitrack timeline work?",
      "How do I add music under my voice?",
      "Where are the free sound effects and music beds?",
      "How do I trim or split a clip?",
      "How do I export from the timeline?",
    ],
  },
  "/batch": {
    route: "/batch",
    label: "Batch Studio",
    greeting:
      "You're in Batch Studio. Paste a book or a stack of scripts and I'll explain splitting, the exact estimate, and the queue.",
    suggestions: [
      "How do I turn my book into an audiobook?",
      "How does the batch queue and estimate work?",
      "Can I download all chapters as one file?",
      "What happens if I close the tab mid-batch?",
    ],
  },
  "/voice-changer": {
    route: "/voice-changer",
    label: "Voice changer",
    greeting:
      "You're in the Voice changer. Perform it yourself, then hear it in a premium or copied voice — ask me about sources, cost, or limits.",
    suggestions: [
      "How does the voice changer work?",
      "How much does converting a minute cost?",
      "Can I convert into my own copied voice?",
      "What are the voice changer limits?",
    ],
  },
  "/dubbing": {
    route: "/dubbing",
    label: "Dubbing studio",
    greeting:
      "You're in the Dubbing studio. Transcribe, translate segment by segment, then revoice — ask me about stages, languages, or cost.",
    suggestions: [
      "How does dubbing work step by step?",
      "What does dubbing a minute cost?",
      "Can I dub in my own voice?",
      "Which languages can I dub into?",
    ],
  },
  "/enhance": {
    route: "/enhance",
    label: "Studio Sound",
    greeting: `You're in Studio Sound. ${TOOL_COUNTS.studio} tools — ${TOOL_COUNTS.studioFree} free on your device, plus paid AI voice isolation (20 credits/min) — ask me about presets, loudness targets, or what the measurements mean.`,
    suggestions: [
      "How does Studio Sound enhance my recording?",
      "What loudness should a podcast be?",
      "Can it remove background noise?",
      "Is enhancing free?",
    ],
  },
  "/tools": {
    route: "/tools",
    label: "Audio tools",
    greeting: `You're in the audio tools index: ${TOOL_COUNTS.index} tools — ${TOOL_COUNTS.indexFree} free on your device, plus paid AI voice isolation (20 credits/min) — ask me which one fixes your problem.`,
    suggestions: [
      "Which free tool removes fan noise?",
      "How do I check my audiobook against ACX specs?",
      "What does AI voice isolation cost?",
    ],
  },
  "/audiogram": {
    route: "/audiogram",
    label: "Audiogram maker",
    greeting:
      "You're in the Audiogram maker. Pick a clip and I'll explain formats, waveform styles and export — it's free and runs on your device.",
    suggestions: [
      "How do I turn a clip into a social video?",
      "Which format for TikTok or Reels?",
      "Can it use my brand colours and logo?",
      "How long can an audiogram be?",
    ],
  },
  "/tone-generator": {
    route: "/tone-generator",
    label: "Tone & metronome generator",
    greeting:
      "You're in the Tone & metronome generator. Test tones, sweeps, noise and click tracks, free on your device — ask me about presets or safe volume.",
    suggestions: [
      "How do I generate a 440 Hz tuning tone?",
      "How do I make a metronome click track?",
      "White, pink or brown noise — which one?",
      "Is the tone generator free?",
    ],
  },
  "/teleprompter": {
    route: "/teleprompter",
    label: "Teleprompter",
    greeting:
      "You're in the Teleprompter. Paste a script, set your pace in words per minute, and press play — ask me about mirror mode or recording your take.",
    suggestions: [
      "How does the teleprompter work?",
      "How do I mirror it for a beam-splitter rig?",
      "Can I record while I read?",
      "Is the teleprompter free?",
    ],
  },
  "/templates": {
    route: "/templates",
    label: "Templates",
    greeting:
      "You're in Templates. One click builds a real studio setup — podcast, audiobook, ad, Short, dialogue or multicam — ask me which fits your project.",
    suggestions: [
      "Which template should I start with?",
      "How do project templates work?",
      "Can I save my own template?",
      "What does a template cost?",
    ],
  },
  "/ad": {
    route: "/ad",
    label: "Product Ad studio",
    greeting:
      "You're in the Product Ad studio. I can walk you from a product link to a captioned vertical ad.",
    suggestions: [
      "How do I make an ad from a product link?",
      "What if the product page won't load?",
      "How long should my ad be?",
      "How do I export the ad with captions?",
    ],
  },
  "/avatar": {
    route: "/avatar",
    label: "Talking Avatar studio",
    greeting:
      "You're in the Talking Avatar studio. Ask me about face types, photo portraits, expressions or exporting.",
    suggestions: [
      "How do I make a talking avatar?",
      "Animated face or photo portrait — which should I use?",
      "How do expressions and gestures work?",
      "How do I export the avatar video?",
    ],
  },
  "/images": {
    route: "/images",
    label: "Image Studio",
    greeting:
      "You're in Image Studio. I can explain image prompts, saving to your library, and animating a still into a motion clip.",
    suggestions: [
      "How do I create an image?",
      "How do I animate an image into video?",
      "What does an image and a motion clip cost?",
      "Where do my saved images go?",
    ],
  },
  "/projects": {
    route: "/projects",
    label: "Projects",
    greeting:
      "You're in Projects — everything you've made in one place. Ask me about finding, resuming or tidying your work.",
    suggestions: [
      "Where do I find everything I've made?",
      "How do I resume a timeline project?",
      "How many credits do I have left?",
    ],
  },
  "/library": {
    route: "/library",
    label: "My Library",
    greeting:
      "You're in My Library — your scripts, voice clips and finished files. Ask me about finding, sharing or reviewing work.",
    suggestions: [
      "Where are my scripts and clips saved?",
      "How do client review links work?",
      "How do I share or download a finished file?",
      "I can't find a project I made",
    ],
  },
  "/voices": {
    route: "/voices",
    label: "My Voices",
    greeting:
      "You're in My Voices. I can explain copying a voice, the spoken-consent rule, presets and premium-voice limits.",
    suggestions: [
      "How do I copy my own voice?",
      "Why do I have to record a consent sentence?",
      "What are voice presets?",
      "What is the premium-voice character cap?",
    ],
  },
  "/pronunciation": {
    route: "/pronunciation",
    label: "Pronunciation dictionary",
    greeting:
      "You're in the Pronunciation dictionary. Ask me how to teach Vocalis to say a name or brand word correctly every time.",
    suggestions: [
      "How do I fix how a word is pronounced?",
      "Does my dictionary apply to cloned voices too?",
      "How do I test a pronunciation?",
    ],
  },
  "/publish": {
    route: "/publish",
    label: "Publish Kit",
    greeting:
      "You're in the Publish Kit. I can explain titles, disclosure, thumbnails and the per-platform checklist — the kit prepares, you post.",
    suggestions: [
      "How does the publish kit work?",
      "What AI disclosure do I need on YouTube?",
      "Help me write a title and description",
    ],
  },
  "/brand": {
    route: "/brand",
    label: "Brand Kit",
    greeting:
      "You're in the Brand Kit. I can explain logos, colours and intro/outro cards on your exports.",
    suggestions: [
      "What does the brand kit change on my videos?",
      "How do intro and outro cards work?",
      "How do series templates use my brand?",
    ],
  },
  "/developer": {
    route: "/developer",
    label: "Developer API",
    greeting:
      "You're on the Developer API page. Ask me about creating keys, endpoints, pricing or revoking a leaked key.",
    suggestions: [
      "How does the developer API work?",
      "What does API speech cost?",
      "How do I revoke an API key?",
    ],
  },
  "/api-docs": {
    route: "/api-docs",
    label: "API documentation",
    greeting:
      "You're reading the API docs. Ask me about endpoints, errors, rate limits or credit pricing.",
    suggestions: [
      "How does the developer API work?",
      "What does API speech cost?",
      "What do the API error codes mean?",
    ],
  },
  "/usage": {
    route: "/usage",
    label: "Usage & credits",
    greeting:
      "You're on Usage & credits. Ask me what anything costs, how the trial works, or why generation stopped.",
    suggestions: [
      "Where did my credits go?",
      "What does each tool cost in credits?",
      "Why did generation stop?",
      "How does the free trial work?",
      "When do credits reset?",
    ],
  },
  "/pricing": {
    route: "/pricing",
    label: "Plans & pricing",
    greeting:
      "You're looking at plans. I can compare the free trial with Creator and explain billing and cancelling.",
    suggestions: [
      "What do I get with Creator?",
      "What does the free trial include?",
      "How do I cancel?",
      "Do credits roll over?",
    ],
  },
  "/auth": {
    route: "/auth",
    label: "Sign in",
    greeting:
      "You're on the sign-in page. I can explain sign-in options and what an account unlocks — no password needed to ask me.",
    suggestions: [
      "How do I create an account?",
      "What do I need an account for?",
      "I signed up but can't sign in",
    ],
  },
  "/responsible-use": {
    route: "/responsible-use",
    label: "Responsible Use",
    greeting:
      "You're reading Responsible Use. Ask me about voice consent, impersonation rules and AI disclosure.",
    suggestions: [
      "Whose voice am I allowed to copy?",
      "Do I have to label AI voices?",
      "What is the consent rule?",
    ],
  },
  "/privacy": {
    route: "/privacy",
    label: "Privacy Policy",
    greeting:
      "You're reading the Privacy Policy. Ask me what Vocalis collects, who processes it, or how to delete your account and content.",
    suggestions: [
      "What information does Vocalis collect?",
      "Who processes my recordings and scripts?",
      "How do I delete my account and data?",
    ],
  },
  "/terms": {
    route: "/terms",
    label: "Terms of Use",
    greeting:
      "You're reading the Terms of Use. Ask me about Creator billing, credits and refunds, or the rules for copied voices.",
    suggestions: [
      "How does Creator billing and cancelling work?",
      "What happens to my credits if generation fails?",
      "Who owns what I generate?",
    ],
  },
  "/support": {
    route: "/support",
    label: "Support",
    greeting:
      "You're on the support page. I may be able to fix it right here first — describe the problem, or use the form to email Maren at Verolane.",
    suggestions: [
      "How do I contact support?",
      "Something is broken — what should I include?",
      "How do I report a bug?",
    ],
  },
};

export function pageForPath(pathname: string): VeraPage {
  const clean = (pathname || "/").split(/[?#]/)[0]!.replace(/\/+$/, "") || "/";
  return isVeraRoute(clean) ? VERA_PAGES[clean] : VERA_PAGES["/"];
}

/** One quiet, page-aware nudge shown inside the panel — never a popup. */
export const VERA_NUDGES: Record<VeraRoute, string> = {
  "/": "New here? Use the homepage prompt or an outcome chip — clean up, rough cut, clips, dub, episode — and I'll plan it with the exact estimate.",
  "/voice": "Tip: preview your actual first line free before spending credits on the full take.",
  "/dialogue":
    "Tip: re-voice a single line instead of redoing the whole scene — it only costs that line.",
  "/editor":
    "Tip: Clean up audio is free and undoable; captions export as .srt/.vtt when you're done.",
  "/video": "Tip: drafts autosave, and exporting is free — keep the tab open while scenes record.",
  "/timeline":
    "Tip: timeline editing and export are free — duck music under voice so narration stays clear.",
  "/batch":
    "Tip: the estimate is exact before you approve — an over-budget batch blocks with a trim option, never a surprise partial spend.",
  "/voice-changer":
    "Tip: perform expressively — the conversion keeps your timing and emotion, so give it a performance worth keeping.",
  "/dubbing":
    "Tip: paste a transcript to skip transcription — translation is 1 credit per 2,000 characters, then normal speech cost.",
  "/enhance":
    "Tip: A/B with the buttons to keep your place — Podcast preset targets -16 LUFS, streaming -14.",
  "/tools": "Tip: search by problem, not tool name — try fan noise, boomy lows, or quiet guest.",
  "/audiogram":
    "Tip: 9:16 for Shorts/Reels/TikTok, and keep the tab in front while export records in real time.",
  "/tone-generator":
    "Tip: start quiet — high tones and sweeps carry further than they seem, especially on headphones.",
  "/teleprompter":
    "Tip: Space plays and pauses, arrow keys change speed, R restarts — no mouse needed mid-take.",
  "/templates":
    "Tip: template setup is free — generation still shows its exact estimate and waits for your approval.",
  "/ad": "Tip: reading your product page is free; the ad script is 2 credits.",
  "/avatar": "Tip: mouth sync comes from word timings, so a clear script makes a better presenter.",
  "/images": "Tip: still images work on the free trial; animated motion clips are Creator.",
  "/projects":
    "Tip: search across titles and text — try a language or a client name to find a clip fast.",
  "/library":
    "Tip: scripts and clips here are private to your account; share files, not private links.",
  "/voices": "Tip: copying your voice needs the spoken consent sentence and the Creator plan.",
  "/pronunciation": "Tip: teach a name once here and every studio says it right after that.",
  "/publish":
    "Tip: the free title templates cost nothing — AI titles are 2 credits with the estimate on the button.",
  "/brand": "Tip: brand colours/logo you set here flow into video and ad exports.",
  "/developer":
    "Tip: a key is shown once and spends your credits — store it in server environment variables, never browser code.",
  "/api-docs":
    "Tip: every TTS response header shows the exact credits charged — no surprise billing.",
  "/usage":
    "Tip: the forecast is a straight line from your pace so far — previews, cleanup and export are free and listed at 0 credits.",
  "/pricing": `Trial vs Creator: trial is ${TRIAL_CREDITS} credits once, no card; Creator adds voice copying and monthly credits.`,
  "/auth": "Tip: asking me never needs an account — sign in only when you want to create and save.",
  "/responsible-use":
    "Tip: only copy a voice with that person's spoken consent, and label AI voices where required.",
  "/privacy":
    "Tip: free Studio Sound tools run in your browser — nothing uploads until you save or generate.",
  "/terms":
    "Tip: if a provider fails mid-generation, the credits for that attempt are refunded automatically.",
  "/support":
    "Tip: include the tool/page, what happened, and your browser/device — that turns a mystery into a fix. Never send your password.",
};

const creatorPrice = `${formatPlanPrice("creator")}/month + tax`;
const creatorCredits = PLAN_CATALOG.creator.monthlyCredits.toLocaleString();

/**
 * Worked dubbing cost, priced from costs.ts exactly as the Dubbing studio
 * estimates it (transcription + word timing, translation, revoice).
 * Character counts assume ~15 spoken characters/second, so translation and
 * revoice figures are estimates — the studio shows the exact charge from
 * the real translated text before each stage is approved.
 */
export function dubCostBreakdown(minutes: number) {
  const seconds = Math.max(1, Math.round(minutes * 60));
  const chars = seconds * 15;
  const transcription = creditsFor("transcription", seconds);
  const wordTiming = creditsFor("word_timings_elevenlabs", seconds);
  const wordTimingFallback = creditsFor("word_timings_ai", seconds);
  const transcribeExpected = transcription + wordTiming;
  const transcribeWorst = transcribeExpected + wordTimingFallback;
  const translation = creditsFor("translation", chars);
  const stockRevoice = creditsFor("tts", chars);
  const premiumRevoice = creditsFor("cloned_tts", chars);
  return {
    minutes,
    seconds,
    chars,
    transcription,
    wordTiming,
    wordTimingFallback,
    transcribeExpected,
    transcribeWorst,
    translation,
    stockRevoice,
    premiumRevoice,
    stockTotal: transcribeExpected + translation + stockRevoice,
    stockWorst: transcribeWorst + translation + stockRevoice,
    premiumTotal: transcribeExpected + translation + premiumRevoice,
    premiumWorst: transcribeWorst + translation + premiumRevoice,
    pasteStockTotal: translation + stockRevoice,
    pastePremiumTotal: translation + premiumRevoice,
  };
}

export function dubCostAnswer(minutes: number, language = ""): string {
  const b = dubCostBreakdown(minutes);
  const label = `${minutes}-minute${language ? ` ${language}` : ""} dub`;
  return [
    `A ${label} costs about ${b.stockTotal} credits with a stock voice, or about ${b.premiumTotal} credits with a premium or your copied voice. The maths, stage by stage:`,
    `1. Transcribe ${minutes} minute${minutes === 1 ? "" : "s"}: ${b.transcription} credits (1/min) + word timing ${b.wordTiming} credits (2/min) = ${b.transcribeExpected} credits. Worst case ${b.transcribeWorst} if the timing fallback (+${b.wordTimingFallback}) also runs.`,
    `2. Translate: about ${b.chars.toLocaleString()} characters of speech (roughly 15 characters a second) at 1 credit per 2,000 characters = ${b.translation} credits.`,
    `3. Revoice the translation: stock voice ${b.stockRevoice} credits (4 per 1,000 characters), or premium/copied voice ${b.premiumRevoice} credits (12 per 1,000).`,
    `Total: ${b.transcribeExpected} + ${b.translation} + ${b.stockRevoice} = ${b.stockTotal} credits stock (worst case ${b.stockWorst}), or ${b.transcribeExpected} + ${b.translation} + ${b.premiumRevoice} = ${b.premiumTotal} credits premium/copied (worst case ${b.premiumWorst}). Pasting a transcript instead skips stage 1: about ${b.pasteStockTotal} credits stock or ${b.pastePremiumTotal} premium/copied. The translated text's real length sets stages 2–3, so the Dubbing studio shows the exact estimate and asks you to approve before each stage spends anything.`,
    `And yes — failures are refunded: if a provider fails mid-generation (out of quota, rate limit, outage), the credits reserved for that attempt are refunded automatically and you are not charged for it; completed stages are kept, so you only redo the failed stage. User errors and content refusals are not refunded. Usage & credits shows the exact ledger.`,
  ].join("\n");
}

const DUB_LANGUAGES_ASKED: Record<string, string> = {
  french: "French",
  spanish: "Spanish",
  german: "German",
  portuguese: "Portuguese",
  italian: "Italian",
  hindi: "Hindi",
  japanese: "Japanese",
  korean: "Korean",
  chinese: "Chinese",
  mandarin: "Mandarin",
  english: "English",
};

const MINUTE_WORDS: Record<string, number> = {
  a: 1,
  one: 1,
  two: 2,
  three: 3,
  five: 5,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  sixty: 60,
};

/** "10-minute French dub", "dub 5 minutes", "what does dubbing a minute cost" → minutes. */
export function dubMinutesAsked(norm: string): number | null {
  const numeric = norm.match(/(\d+(?:\.\d+)?)\s*(?:-|\s)?(?:minute|min)\b/);
  if (numeric) return Math.min(15, Math.max(1, Math.round(Number(numeric[1]))));
  const word = norm.match(
    /\b(a|one|two|three|five|ten|fifteen|twenty|thirty|sixty)\s+(?:minute|min)\b/,
  );
  if (word) return Math.min(15, MINUTE_WORDS[word[1]!] ?? 1);
  return null;
}


export type VeraTopic = {
  id: string;
  title: string;
  keywords: string[];
  answer: string;
  actions: VeraRoute[];
};

/**
 * The grounded knowledge base. Answers are written from the real UI and
 * code; numbers are interpolated from costs.ts / plans.ts so they can never
 * drift from what the app charges.
 */
export const VERA_TOPICS: VeraTopic[] = [
  {
    id: "overview",
    title: "What Vocalis does",
    keywords: [
      "what can vocalis do",
      "what is vocalis",
      "features",
      "tools",
      "studios",
      "overview",
      "help me start",
      "where do i start",
      "getting started",
      "new here",
    ],
    answer:
      "Vocalis is an AI voice studio with eight workspaces: Voice (voiceovers one line at a time), Multi-voice (dialogue with a voice per speaker), Recording Editor (edit a recording like text, clean it up, patch words), Video Studio (script to narrated video), Product Ad (product link to captioned vertical ad), Talking Avatar (a face synced to narration), Image Studio (AI images and motion clips), plus My Library, My Voices, Pronunciations, Brand Kit and Usage for your saved work and limits. Tell me what you want to make and I'll give you the exact steps.",
    actions: ["/voice", "/video", "/pricing"],
  },
  {
    id: "first-project",
    title: "First-project setup",
    keywords: [
      "first project",
      "start your first project",
      "setup",
      "guided",
      "beginner",
      "walkthrough",
    ],
    answer:
      'On the Overview, "Start your first project" offers three guided starts: a narrated video (paste narration, pick YouTube landscape or Shorts/Reels vertical), a product ad (product name, what makes it special, optional business name, 15/30/60 seconds), or a podcast cleanup (upload audio or video up to 25 MB; cleanup itself uses no extra AI credits, uploading includes transcription). Sign in to start creating — your setup is kept through sign-in and the guide follows your real progress in the studio, step by step.',
    actions: ["/", "/auth"],
  },
  {
    id: "voice-studio",
    title: "Voice studio step by step",
    keywords: [
      "voiceover",
      "voice studio",
      "make speech",
      "text to speech",
      "tts",
      "narrate",
      "generate voice",
      "read my script",
    ],
    answer:
      'In Voice: 1) Write or paste your script in the Script editor (or use AI script tools). 2) Choose a voice — stock voices, premium library voices, or your own saved voice. 3) Set the delivery style (tone, pace and direction). 4) Use "Preview first line" — it\'s free — to check the sound. 5) Generate the full take; it appears under Generated takes where you can play, download or delete it. Sign in so your scripts and clips save to My Library. Stock speech costs 4 credits per 1,000 characters; your-voice (cloned) speech costs 12 credits per 1,000 characters.',
    actions: ["/voice", "/voices"],
  },
  {
    id: "script-writer",
    title: "Writing a script",
    keywords: [
      "write my script",
      "write a script",
      "write me",
      "script for me",
      "draft a script",
      "claude write",
      "ai script",
      "script generator",
      "help me write",
    ],
    answer:
      'I can write it for you right here: say "write a script about…" or "make my podcast intro" and I\'ll show a plan card with the exact credit estimate — nothing spends until you approve. The Voice studio also has AI script tools: "Write a script for me" takes a topic/idea, a length and a tone and drafts it into the editor, and "Ask Claude" refines any part of a script you\'ve written. Claude writing help costs 2 credits per request and needs you signed in. Tip: write for the ear — short sentences, spell out numbers, and about 15 characters of script is roughly one second of speech, so ~900 characters is about a minute.',
    actions: ["/voice"],
  },
  {
    id: "line-takes",
    title: "Line takes and chosen takes",
    keywords: [
      "line takes",
      "takes",
      "chosen take",
      "per line",
      "re-voice a line",
      "redo one line",
      "emphasis",
      "pause between lines",
    ],
    answer:
      "Lines & takes splits your script into lines you can direct individually: each line has its own pace, emotion, emphasis word and pause-after setting. Generate takes for a line, listen, and choose the take you like — only the chosen take is used when you export the joined audio (MP3 or WAV, with exact silence for your pauses). Re-voicing one line only spends credits on that line, not the whole script.",
    actions: ["/voice"],
  },
  {
    id: "dialogue",
    title: "Multi-voice dialogue",
    keywords: [
      "dialogue",
      "multi-voice",
      "multi voice",
      "two speakers",
      "conversation",
      "cast",
      "casting",
      "speakers",
      "podcast voices",
    ],
    answer:
      "In Multi-voice: write the conversation with a speaker name per line, then cast a distinct voice for each speaker (stock, premium library or your saved voices). Each line can have its own emotion and pace, and you can re-voice a single line without redoing the scene. When it sounds right, pick MP3 or WAV and Download the mixed conversation; word-timed captions download separately as .srt or .vtt. Speech is charged per character at the stock or your-voice rate depending on the voices cast.",
    actions: ["/dialogue"],
  },
  {
    id: "editor",
    title: "Recording Editor",
    keywords: [
      "editor",
      "edit recording",
      "transcript",
      "upload recording",
      "podcast edit",
      "timeline",
      "cut words",
      "delete words",
    ],
    answer:
      "In the Recording Editor: upload a recording (audio or video, up to 25 MB) and Vocalis transcribes it with word timings. Edit like text — select words on the transcript/timeline to cut them, use undo if you change your mind, and play back from any word. Speakers are labelled so you can jump to each person's parts. Transcription costs 1 credit per 60 seconds; word timing costs 1–2 credits per 60 seconds depending on the timing source. Export the finished edit as a download or save it to My Library.",
    actions: ["/editor"],
  },
  {
    id: "cleanup",
    title: "Audio cleanup",
    keywords: [
      "clean up",
      "cleanup",
      "noise",
      "filler",
      "um",
      "uh",
      "pauses",
      "loudness",
      "normalize",
      "background noise",
      "cleaner",
      "sound cleaner",
    ],
    answer:
      'AI filler cleanup in the Editor is free and undoable — it runs in your browser, no AI credits beyond the transcription that made the word timings (about 1 credit per 60 seconds, word timing 1–2 per 60). It lists every filler with a timestamp — um/uh sounds, "you know", careful filler "like" (meaningful "I like…" is kept), "basically / sort of" hedges, repeated words, false starts and retaken phrases — each category switchable, each item toggleable, with A/B preview before you apply. It also shortens long pauses, reduces noise and sets a loudness target. "Clean up everything" applies the lot; then save to My Library or export a WAV copy.',
    actions: ["/editor"],
  },
  {
    id: "record-studio",
    title: "Record screen, camera or mic",
    keywords: [
      "record screen",
      "screen recording",
      "record camera",
      "webcam",
      "record myself",
      "record mic",
      "record microphone",
      "record a video",
      "record podcast",
      "screencast",
      "maximum recording",
      "how long can i record",
      "recording limit",
      "30 minutes",
    ],
    answer:
      "The Record studio lives in the Recording Editor and Timeline Studio: record your screen (tab/window/whole screen, with optional microphone mixed in), your camera, or mic-only, with a countdown, pause/resume, live preview and retake, up to 30 minutes per recording (it warns a minute before and auto-stops at 30:00, keeping everything recorded). Long screen/camera takes get large and live in tab memory until saved, and some tools cap uploads at 25 MB or 15 minutes (dubbing, Studio Sound) — the voice changer converts at most 5 minutes at a time because that's the provider's limit, so trim longer takes for it. Nothing leaves your device until you save it to My Library or send it on — to the Editor for transcription and filler cleanup, or straight onto the Timeline (video on the Video track, its sound on the Voice track). Screen capture needs a computer browser like Chrome/Edge; mobile browsers can't capture the screen, so use Camera or Mic there. Recording itself is free; sending audio to the Editor costs the usual transcription rate.",
    actions: ["/editor", "/timeline"],
  },
  {
    id: "patch-word",
    title: "Patching a word",
    keywords: [
      "patch",
      "replace a word",
      "fix a word",
      "re-speak",
      "mispronounced in recording",
      "wrong word",
      "redo a word",
    ],
    answer:
      "To fix a word in a recording: in the Editor, select the word(s) in the transcript, choose a voice under \"Re-speak with\" (your saved voice or a stock voice), and generate the replacement — it's spliced into the timeline at the quietest point near the word gap so it sits naturally. Each patch is individually reversible, so you can undo just that fix. If it's your own voice, you'll record the consent sentence first unless your voice is already saved.",
    actions: ["/editor", "/voices"],
  },
  {
    id: "dubbing",
    title: "Dubbing and translation",
    keywords: [
      "dub",
      "dubbing",
      "translate",
      "translation",
      "another language",
      "french",
      "spanish",
      "german",
      "language version",
    ],
    answer: `The Dubbing studio (/dubbing) does the full pipeline: upload/record/pick a Library clip (up to 15 minutes, 25 MB) or paste a transcript to skip transcription, then transcribe (1 credit per minute plus word timing 1–2 credits per minute), translate segment by segment with timing preserved (1 credit per 2,000 characters), review/edit every segment, and revoice with a stock, premium or copied voice at the normal speech rate — exact estimate and an approve tap before each stage, or approve-all with an itemised total. A/B the original against the dub, save it labelled AI-generated, download SRT/VTT captions, or send it to Timeline with translated captions. No lip-sync is claimed and segment timing is approximate; your voice identity carries over only with your own copied voice. Video Studio and the Recording Editor also have quicker translate-and-dub built in. Languages: English, French, Spanish, German, Portuguese, Italian, Hindi, Japanese, Korean and Chinese (Mandarin). Worked example — ${dubCostAnswer(10, "French")}`,
    actions: ["/dubbing", "/video", "/editor"],
  },
  {
    id: "avatar",
    title: "Talking Avatar",
    keywords: [
      "animated face or photo",
      "photo portrait",
      "avatar",
      "talking face",
      "talking head",
      "presenter",
      "photo face",
      "portrait",
      "lip sync",
      "expressions",
      "gestures",
    ],
    answer:
      "In Talking Avatar: choose a face type — a designed animated face or a photo portrait you upload (portrait mode stays stylized, never photorealistic) — set the video size, paste your script, pick a voice, and generate. Word timings drive the mouth shapes (visemes) so lip-sync matches the narration, and expressions plus timed head gestures are added automatically; preview with the time scrubber, then export and download the video (MP4 or WebM). Speech is charged at the stock or your-voice rate.",
    actions: ["/avatar"],
  },
  {
    id: "video-studio",
    title: "Video Studio step by step",
    keywords: [
      "turn a script into a video",
      "script into a video",
      "video studio",
      "narrated video",
      "script to video",
      "make a video",
      "scenes",
      "scene planning",
      "youtube video",
    ],
    answer:
      "In Video Studio: 1) Paste or write your script and describe the visual style (e.g. watercolor, anime, 1970s film). 2) Pick a voice and let scene planning split the script into scenes with picture descriptions — you can edit any scene's narration or picture, or remove scenes. 3) Make the scenes (images + narration), preview, then choose export format, captions, brand and AI label. 4) Export video — it downloads and saves to My Library; export and library saving are free. Scene planning costs 2 credits per request, images 20 credits each, narration at the speech rate.",
    actions: ["/video"],
  },
  {
    id: "video-drafts",
    title: "Video drafts",
    keywords: [
      "draft",
      "drafts",
      "autosave",
      "saved draft",
      "draft link",
      "resume",
      "other device",
      "verify saved",
    ],
    answer:
      'Video drafts autosave privately to your account as you work, with revision checks so an old tab can\'t overwrite newer work. Open a saved draft from the Video drafts picker, save a copy under a new title, or use "Verify saved draft" to re-read the saved scenes and check the media files — that check uses no AI credits. The private draft link holds only an ID (no content): open it on another device, sign in to the same account, and you land back on that draft.',
    actions: ["/video", "/library"],
  },
  {
    id: "social-clips",
    title: "Social clips",
    keywords: [
      "social clips",
      "short clips",
      "clips from recording",
      "suggest moments",
      "reels",
      "shorts from podcast",
    ],
    answer:
      'Social clips live in the Recording Editor and cost no extra AI credits — they\'re cut from your original recording. "Suggest moments" proposes clip ranges from the transcript, or Add clip and set title/start/end yourself. Preview, then Export clip to render a captioned video (brand and AI-label options included), download it or save it to My Library, with .srt/.vtt captions available.',
    actions: ["/editor"],
  },
  {
    id: "images",
    title: "Image Studio",
    keywords: [
      "create an image",
      "saved images",
      "image",
      "images",
      "picture",
      "ai art",
      "animate",
      "motion clip",
      "bring to life",
      "image to video",
    ],
    answer:
      'In Image Studio: describe the image (subject, light, style — e.g. "a cozy bakery at sunrise, warm light, film photo") and generate; each image costs 20 credits. Download the PNG or save it to My Library. "Bring it to life" animates a still into a motion clip at 25 credits per second (an 8-second clip is 200 credits) — motion clips are a paid-plan feature, not part of the free trial.',
    actions: ["/images", "/library"],
  },
  {
    id: "ad-studio",
    title: "Product Ad studio",
    keywords: [
      "ad",
      "advert",
      "product ad",
      "commercial",
      "sell",
      "shopify",
      "product link",
      "product page",
    ],
    answer:
      "In Product Ad: paste a product page link and Vocalis reads the product (name, price, currency, shop, description, photos — reading the page is free); fix anything it got wrong, add or remove photos, then set ad length, tone, voice and price-badge options. It writes the ad script (2 credits) and builds scenes you can edit — narration, picture, AI lifestyle shot or your product photo — then Export ad for a captioned vertical video. Finished ads are kept under My ads.",
    actions: ["/ad"],
  },
  {
    id: "product-fetch-failed",
    title: "Product page won't load",
    keywords: [
      "product page won't load",
      "link doesn't work",
      "fetch failed",
      "couldn't read",
      "url error",
      "paste link",
    ],
    answer:
      "If a product link won't read: check the link opens in your browser and points at a single product page (not a collection or a login-walled page), then try again. You never have to rely on the fetch — type the product name, price, currency, shop name and description yourself and add photos manually; the ad builder works exactly the same from there.",
    actions: ["/ad"],
  },
  {
    id: "library",
    title: "My Library",
    keywords: [
      "can't find",
      "find a project",
      "library",
      "saved",
      "my scripts",
      "my clips",
      "find my",
      "where is my",
      "search library",
      "delete",
    ],
    answer:
      "My Library holds everything saved to your account: Scripts, Voice clips, and finished media (images and videos), with filters and search (\"Find a script, voice or finished file\"). Open a script back in the studio, play or download clips, share/download finished files, or delete items you no longer need. Recent work also shows on the Overview. If something's missing, check you're signed in to the same account you created it with and clear any search/filter.",
    actions: ["/library", "/auth"],
  },
  {
    id: "client-review",
    title: "Client review links",
    keywords: [
      "client review",
      "review link",
      "share for feedback",
      "client comments",
      "approve video",
    ],
    answer:
      'For a finished video in My Library, the Client review button creates a private review link. Send it to your client — they watch and leave comments without an account or any access to your library. You read comments in the same dialog, mark them resolved or delete them, and can switch the link off at any time; an inactive or unknown link shows "This review link isn\'t available."',
    actions: ["/library"],
  },
  {
    id: "voice-clone",
    title: "Copying a voice",
    keywords: [
      "clone",
      "copy my voice",
      "copy a voice",
      "my own voice",
      "saved voice",
      "voice copy",
      "record my voice",
    ],
    answer:
      'In My Voices, "Add a voice": name it, record or upload a clear sample of the voice, and record the spoken consent sentence — the person whose voice it is must read it aloud, and the server checks it before copying. Copying costs 50 credits per voice and is a Creator feature (not in the free trial), with 1 active clone per account — delete the existing clone in My Voices to replace it, which frees the slot (creation credits are not refunded on delete). You attest in writing that it is your own voice or you have documented permission, and never to impersonate a real person or public figure; clones found impersonating may be deleted without refund and accounts may be closed for misuse. If clone slots are temporarily full, you are not charged. Once saved, your voice can narrate in Voice, Multi-voice, Editor patches, Video, Avatar and dubs at the your-voice rate of 12 credits per 1,000 characters, counting toward the premium-voice cap.',
    actions: ["/voices", "/pricing"],
  },
  {
    id: "consent",
    title: "Consent and responsible use",
    keywords: [
      "consent sentence",
      "allowed to copy",
      "label ai",
      "consent rule",
      "consent",
      "allowed",
      "permission",
      "impersonate",
      "impersonation",
      "someone else's voice",
      "celebrity",
      "responsible",
      "ai label",
      "disclose",
      "disclosure",
    ],
    answer:
      "Only copy voices you have the right to use: the speaker records a spoken consent sentence naming themselves, and Vocalis checks it server-side — there's no clone path that skips it. No impersonation or deception, respect other people's work, and say when a voice is AI: video exports can carry an \"AI-generated voice\" label, and downloads are tagged as AI-generated. The full rules are on the Responsible Use page.",
    actions: ["/responsible-use", "/voices"],
  },
  {
    id: "voice-library",
    title: "Premium voice library",
    keywords: [
      "voice library",
      "elevenlabs",
      "premium voices",
      "library voices",
      "search voices",
      "filter voices",
      "which voice",
      "pick a voice",
      "better voice",
      "choose a voice",
    ],
    answer:
      "Besides the stock voices, signed-in users can browse the premium (ElevenLabs) voice library where voices are offered: search by name and filter by attributes, preview a voice free (first-sentence previews), then cast it. Premium-voice characters — library and cloned voices, previews included — count toward a monthly cap: " +
      `${ELEVENLABS_MONTHLY_CHAR_CAPS.trial.toLocaleString()} characters on the free trial, ${ELEVENLABS_MONTHLY_CHAR_CAPS.full.toLocaleString()} on Creator/full access. Stock voices never count toward that cap.`,
    actions: ["/voice", "/usage"],
  },
  {
    id: "voice-presets",
    title: "Voice presets",
    keywords: ["preset", "presets", "save settings", "favourite voice settings", "favorite"],
    answer:
      "Voice presets save your favourite performance settings (voice + delivery) under a name so you can re-apply them in one click — applying a preset changes only performance settings, never your script. Save, update or delete presets where the Voice presets panel appears; you need to be signed in so they're stored privately to your account.",
    actions: ["/voice", "/auth"],
  },
  {
    id: "pronunciations",
    title: "Pronunciation dictionary",
    keywords: [
      "how a word is pronounced",
      "dictionary apply",
      "test a pronunciation",
      "pronounced",
      "pronunciation",
      "pronounce",
      "say it as",
      "dictionary",
      "name wrong",
      "brand name",
      "mispronounces",
    ],
    answer:
      'In Pronunciation, add the word or phrase and how it should sound ("Verolane" → "veh-roh-LANE"), with an optional note, case-sensitive matching, and an on/off switch per entry — plus a global "Use my dictionary" switch. Try a sentence to see the substituted spoken text highlighted, hear it with a free preview (no credits, counts toward the daily preview allowance), and import/export JSON or CSV. Your dictionary applies automatically to every speech path — Voice, Multi-voice, Batch, Dubbing revoice and my approved plans, stock, premium and copied voices — whole-term, longest phrase first, applied once so spellings can\'t cascade, and never inside [emotion tags] or URLs. Scripts, captions and Library text keep the original spelling; estimates and credits count the substituted spoken text, and the Voice studio shows "Dictionary applied" with a per-generation opt-out checkbox.',
    actions: ["/pronunciation", "/voice"],
  },
  {
    id: "brand-kit",
    title: "Brand Kit",
    keywords: [
      "intro and outro",
      "brand",
      "brand kit",
      "logo",
      "colours",
      "colors",
      "intro card",
      "outro",
      "watermark",
    ],
    answer:
      'The Brand Kit holds your logo, accent and card-background colours, and intro/outro card text (e.g. "Verolane presents" / "Thanks for watching" / a call to action). Video, ad, avatar and social-clip exports can apply it — logo, colours and cards — with a live preview on the Brand Kit page. Series templates in Video Studio reuse your brand and only override the intro/outro text per series.',
    actions: ["/brand", "/video"],
  },
  {
    id: "series-templates",
    title: "Series templates",
    keywords: ["series", "template", "templates", "recurring", "episode format", "same intro"],
    answer:
      "Series templates in Video Studio save a repeatable setup for a series — intro/outro card text, captions, format, look and a voice preset — as private rows on your account. Apply one to a new video and only the card text overrides your brand kit; everything else follows the template so episodes stay consistent.",
    actions: ["/video", "/brand"],
  },
  {
    id: "export-captions",
    title: "Export and captions",
    keywords: [
      "share or download",
      "finished file",
      "export",
      "download",
      "captions",
      "srt",
      "vtt",
      "subtitles",
      "format",
      "16:9",
      "9:16",
      "vertical",
      "square",
      "mp4",
      "webm",
      "mp3",
      "wav",
      "karaoke captions",
      "styled captions",
      "caption style",
      "word by word captions",
      "tiktok captions",
      "shorts captions",
    ],
    answer:
      "Video exports offer 16:9 (YouTube), 9:16 (Shorts/Reels/TikTok) and 1:1 (square feed), caption styles — none, word-by-word karaoke highlight, two-line subtitles, or big bold centre (Timeline Studio adds Karaoke, Bold Pop, Minimal and Boxed looks with colours, size and safe-zone position) — plus brand kit and AI-label options. Captions also download as .srt/.vtt files (word-timed where scenes carry timings). Dialogue and line takes export MP3 or WAV with .srt/.vtt captions. Exporting and saving to My Library are free; keep the tab open while a video records its scenes.",
    actions: ["/video", "/dialogue"],
  },
  {
    id: "credits",
    title: "Credits and costs",
    keywords: [
      "how do credits work",
      "credits work",
      "credits",
      "cost",
      "price per",
      "how much",
      "charge",
      "allowance",
      "reset",
      "roll over",
      "top up",
      "credit pack",
      "buy credits",
      "more credits",
      "usage",
    ],
    answer: `Every tool shows its cost before you generate, and Usage insights (/usage) breaks down your month by tool and day, with a burn-rate forecast, cumulative-vs-pace chart, recent activity and a CSV export of your own records. Rates: stock speech 4 credits/1,000 characters, your-voice speech 12/1,000, Claude writing 2/request, scene planning 2, ad scripts 2, translation 1/2,000 characters, transcription 1/60 seconds, word timing 1–2/60 seconds, voice copy 50, voice changer 20/minute, AI voice isolation 20 per started minute (minimum 20), animated video 25/second, images 20 each. Previews, product-page reads, browser-local cleanup, export and library saving are free. Creator includes ${creatorCredits} credits a month; allowances reset on the 1st and don't roll over. One-time top-up packs on Pricing (${CREDIT_PACKS.pack_500.credits} credits ${formatPackPrice("pack_500")}, ${CREDIT_PACKS.pack_1500.credits.toLocaleString()} ${formatPackPrice("pack_1500")}, ${CREDIT_PACKS.pack_3000.credits.toLocaleString()} ${formatPackPrice("pack_3000")}, + tax) last 12 months, are spent after your allowance, and do not raise the premium-voice cap or unblock trial-blocked features. Asking me (Vera) never costs credits.`,
    actions: ["/usage", "/pricing"],
  },
  {
    id: "trial",
    title: "Free trial",
    keywords: ["trial", "free trial", "free plan", "free credits", "no card", "try free"],
    answer: `The free trial is ${TRIAL_CREDITS} credits, one time (not monthly), no card required — enough for a first project like a short narrated video with still images. It includes stock voices, images and core editing, ${ELEVENLABS_MONTHLY_CHAR_CAPS.trial.toLocaleString()} premium-voice characters a month, and free first-sentence previews (up to ${FREE_PREVIEWS_PER_DAY} a day). Voice copying and animated motion clips aren't included. When trial credits run out, creating stops and nothing is ever charged.`,
    actions: ["/pricing", "/auth"],
  },
  {
    id: "creator-plan",
    title: "Creator plan, billing and cancelling",
    keywords: [
      "get with creator",
      "how do i cancel",
      "creator",
      "plan",
      "subscription",
      "subscribe",
      "upgrade",
      "billing",
      "cancel",
      "checkout",
      "stripe",
      "pay",
    ],
    answer: `Creator is ${creatorPrice} through Stripe: voice copying and the full premium voice library, multi-speaker dialogue, captions and talking faces, animated motion clips, video drafts and business ads, private library and exports — ${creatorCredits} credits every month and ${ELEVENLABS_MONTHLY_CHAR_CAPS.full.toLocaleString()} premium-voice characters. Sign in, choose Creator on Pricing, and checkout opens securely with Stripe. Cancel anytime from Pricing (Manage billing for card/invoices); you keep Creator until the end of the period you've paid for. Credits reset on the 1st and don't roll over.`,
    actions: ["/pricing"],
  },
  {
    id: "previews",
    title: "Free previews",
    keywords: ["preview", "free preview", "preview limit", "first line", "try a voice"],
    answer: `First-sentence previews are free: up to ${FREE_PREVIEW_CHARS} characters, ${FREE_PREVIEWS_PER_DAY} previews a day, so you can hear a voice and delivery before spending credits. Premium-voice previews still count toward the monthly premium-voice character cap. If you've used today's previews, generate the full clip instead or come back tomorrow — the counter resets daily (UTC).`,
    actions: ["/voice", "/usage"],
  },
  {
    id: "premium-cap",
    title: "Premium-voice cap",
    keywords: [
      "premium cap",
      "character cap",
      "elevenlabs cap",
      "cap reached",
      "premium voices stopped",
      "100,000",
      "5000 characters",
    ],
    answer: `Premium voices (library + cloned, previews included) have a hard monthly character cap because each character spends real provider credits: ${ELEVENLABS_MONTHLY_CHAR_CAPS.trial.toLocaleString()} characters on the free trial, ${ELEVENLABS_MONTHLY_CHAR_CAPS.full.toLocaleString()} on Creator/full access. Generation stops at the cap and resets on the 1st; stock voices keep working. Usage & credits shows exactly how many premium characters you've used and have left.`,
    actions: ["/usage", "/pricing"],
  },
  {
    id: "sign-in",
    title: "Sign in and accounts",
    keywords: [
      "create an account",
      "need an account",
      "sign in",
      "log in",
      "login",
      "account",
      "sign up",
      "register",
      "google sign",
      "password",
      "guest",
    ],
    answer:
      "Sign in with Google, with Lovable, or with email + password (new accounts confirm by email). You can explore as a guest, but creating, saving scripts/clips, your library, voices, drafts and credits all need an account — AI generation is never anonymous. Sign-in returns you to what you were doing, including a private draft link or checkout. If you signed up with email and can't get in, check for the confirmation email first, and make sure you're using the same sign-in method as before.",
    actions: ["/auth"],
  },
  {
    id: "install-pwa",
    title: "Install Vocalis / PWA / notifications",
    keywords: ["install", "home screen", "app", "pwa", "phone", "notifications", "push", "offline"],
    answer:
      "Vocalis installs to your home screen from the published website (not an app store): on iPhone/iPad open it in Safari → Share → Add to Home Screen; on Android open in Chrome → menu → Add to Home screen / Install app; on desktop Chrome/Edge use Install Vocalis in the address bar or menu. The Install Vocalis button in the sidebar/header walks you through it. Saved projects, AI creation and exports need a connection; downloaded audio still plays offline. Completion notifications are opt-in from the Home page — turn them on there if you want a ping when long jobs finish.",
    actions: ["/"],
  },
  {
    id: "no-sound",
    title: "No sound troubleshooting",
    keywords: [
      "no sound",
      "can't hear",
      "cant hear",
      "silent",
      "no audio",
      "not playing",
      "volume",
    ],
    answer:
      "No sound? Work through it in order: 1) Check device volume and that the tab isn't muted; try headphones/another output. 2) Press play on the take/clip again — some browsers block the first autoplay. 3) Download the file and play it locally: if the download has sound, it's playback in the tab (refresh and retry); if it's silent too, regenerate — check the script actually has text and the preview wasn't empty. 4) On a phone, flip the silent switch off. If generation itself failed, you'll see an error message instead of a silent file.",
    actions: ["/voice", "/library"],
  },
  {
    id: "out-of-credits",
    title: "Out of credits / generation stopped",
    keywords: [
      "why did generation stop",
      "generation stop",
      "out of credits",
      "ran out",
      "generation stopped",
      "not enough credits",
      "limit reached",
      "blocked",
      "can't generate",
      "cant generate",
    ],
    answer: `Generation stops at your limit and tells you why: trial credits used up (${TRIAL_CREDITS} one-time), monthly Creator credits used up (${creatorCredits}, resets on the 1st), the premium-voice character cap, or today's ${FREE_PREVIEWS_PER_DAY} free previews. Usage & credits shows which one and what's left. Free things keep working: previews (within the daily count), cleanup, editing, export and your library. Stock voices are the cheapest speech at 4 credits per 1,000 characters.`,
    actions: ["/usage", "/pricing"],
  },
  {
    id: "generation-failed",
    title: "Generation failed",
    keywords: [
      "failed",
      "error",
      "went wrong",
      "try again",
      "stuck",
      "loading forever",
      "timed out",
      "rate limit",
      "too many",
    ],
    answer:
      "If generation fails, read the message — it names the cause: your own credits or a cap (see Usage), too many AI calls (60 in 10 minutes; wait a few minutes), a file problem (recordings up to 25 MB), missing consent for a voice copy, or a provider problem. If the message says Vocalis's AI provider is out of credits, that's the provider's balance, not yours — your Vocalis credits are untouched, the failed attempt isn't charged, and premium/copied voices usually still work while stock voices, writing help and transcription wait for the provider. Provider failures (out of credits, rate limits, outages) are refunded automatically; check Usage to see the exact ledger. Keep the tab open during video export. If the same step fails twice with the same message, note the exact wording — that message is the fastest route to a fix.",
    actions: ["/usage"],
  },
  {
    id: "creative-direction",
    title: "Creative direction: voice, delivery, pacing",
    keywords: [
      "which voice",
      "voice choice",
      "delivery",
      "tone",
      "pacing",
      "pace",
      "script length",
      "how long",
      "sound natural",
      "direction advice",
    ],
    answer:
      "Direction that works in Vocalis: pick the voice by previewing your actual first line, not a demo sentence. Keep one delivery idea per line (warm, urgent, deadpan) and use line takes for the lines that matter instead of regenerating everything. About 15 characters ≈ 1 second of speech: a 30-second ad is ~450 characters, a minute ~900. Short sentences, spelled-out numbers, and a pause after the hook line read best. Save a winning voice+delivery combo as a preset, and teach the dictionary any name that keeps tripping.",
    actions: ["/voice", "/pronunciation"],
  },
  {
    id: "emotion-tags",
    title: "Emotion tags in scripts",
    keywords: [
      "emotion tags",
      "whisper the last line",
      "make it whisper",
      "whispers tag",
      "inline tags",
      "delivery tags",
      "pause tag",
      "excited tag",
      "direct the delivery",
      "change emotion mid script",
    ],
    answer:
      "Put direction right in the script with emotion tags: [whispers], [excited], [calm], [serious], [cheerful], [warm], [sad], [angry], [soft], [energetic], [slow], [fast], [pause], [long pause] and [natural] to reset. A tag applies to everything after it until the next tag — e.g. '[calm] Welcome back. [whispers] This part is a secret. [pause] [excited] Let's go!' Use the tag buttons under the script editor in Voice or Multi-voice to insert at your cursor, or type them. Tags are never spoken aloud and never count toward speech credits. They work with stock, premium and your copied voices, in previews and full generation. To whisper just the last line, put [whispers] right before it. Keep it to 24 directed sections per generation.",
    actions: ["/voice", "/dialogue"],
  },
  {
    id: "voice-design",
    title: "Design a voice by description",
    keywords: [
      "design a voice",
      "voice design",
      "find me a voice",
      "warm narrator voice",
      "describe a voice",
      "cast a voice",
      "voice casting",
      "pick a voice for me",
      "canadian narrator",
      "right voice",
    ],
    answer:
      "Use \"Design a voice\" in the Voice studio: describe what you want — e.g. 'warm Canadian narrator, 40s, calm' — and Vocalis casts the best-matching real stock and premium library voices, with the reasons for each match. Preview any match free, tap Use voice to apply it (with a fitting delivery style), or save the casting as a preset. It's casting from the real library, not a newly invented voice, and searching costs nothing. Signed out you still get stock-voice matches; sign in to cast from the premium library too.",
    actions: ["/voice", "/voices"],
  },
  {
    id: "timeline-studio",
    title: "Timeline Studio (multitrack)",
    keywords: [
      "timeline",
      "multitrack",
      "multi-track",
      "tracks",
      "b-roll",
      "broll",
      "background music",
      "music under",
      "duck music",
      "trim clip",
      "split clip",
      "layer video",
      "descript style",
      "edit like descript",
    ],
    answer:
      "Timeline Studio (/timeline) is the multitrack editor: Video/B-roll (Angle A), Angle B, Angle C, Voice, Music, Effects and Captions tracks, with multicam switching (press 1/2/3 to cut between angles). Add clips from My Library or upload files, drag to move, drag edges to trim, split at the playhead (S key), duplicate, mute/solo tracks, set per-clip volume and fades. Music can duck automatically under voice clips, the free built-in Sounds & music beds panel adds royalty-free beds and effects at the playhead, and video clips can transition into each other (crossfade, dip to black/white, slide, zoom). Captions can be typed, added from a saved script, or auto-built from your voice clips' text, and styled in the Caption style panel — Karaoke word-by-word highlight, Bold Pop, Minimal, or Boxed, with position, size, colours and background pill, previewed live and burned into the export in the 9:16 safe zone. Projects save to your account and autosave. Export is free: MP4/WebM video (16:9, 9:16, 1:1) with burned captions, brand kit and AI label, plus MP3/WAV audio and .srt/.vtt caption files — rendering happens in your browser, so keep the tab open. Video clips on the timeline play muted; put sound on the Voice, Music or Effects tracks. Timeline editing itself costs no credits.",
    actions: ["/timeline", "/library"],
  },
  {
    id: "timeline-transitions",
    title: "Timeline transitions",
    keywords: [
      "transition",
      "transitions",
      "crossfade",
      "cross fade",
      "fade between clips",
      "dip to black",
      "dip to white",
      "slide transition",
      "zoom transition",
      "blend clips",
      "smooth cut",
    ],
    answer:
      "Timeline Studio video clips can transition into each other — free, no credits. Select a clip on the Video/B-roll track and use 'Transition in' in the inspector: Crossfade, Dip to black, Dip to white, Slide or Zoom, with a length from 0.2 to 2 seconds. The transition plays at that clip's start, blending from the previous visual (or from black if it's the first clip), and the clip shows a badge with the type and length. It renders in both the preview and the exported video, with captions staying on top. A whoosh from Sounds & music beds on the Effects track pairs well with a slide or zoom.",
    actions: ["/timeline"],
  },
  {
    id: "timeline-multicam",
    title: "Multicam angle switching",
    keywords: [
      "multicam",
      "multi-cam",
      "multi cam",
      "camera angle",
      "second camera",
      "angle b",
      "angle c",
      "switch angle",
      "cut between angles",
      "two cameras",
      "sync cameras",
    ],
    answer:
      "Timeline Studio does multicam — free, no credits. Your main Video/B-roll track is Angle A; tick 'Show angle lanes' in the Multicam panel to reveal Angle B and Angle C lanes, then upload a second camera, add it from My Library (→ Angle B), or record camera straight to Angle B. While playing or scrubbing, press 1, 2 or 3 (or tap the angle buttons) to cut the program view to that angle at the playhead; re-pressing at the same spot replaces that cut instead of stacking, Ctrl+Z undoes a switch, and cuts are listed in the panel where you can jump to or delete them. You can put a transition (crossfade, dip, slide, zoom) on the next cut. Sync is manual: select an angle clip and nudge it a frame or 0.1s at a time, or align its start to the playhead or to Angle A — line up a clap or flash by eye, there's no auto waveform sync. If the chosen angle has no clip at that moment the program shows black, so cover the full length. Preview and export show the same cuts, captions stay on top, and angles + cuts save with the project.",
    actions: ["/timeline"],
  },
  {
    id: "sounds-music-beds",
    title: "Built-in sound effects & music beds",
    keywords: [
      "sound effects",
      "sfx",
      "music bed",
      "music beds",
      "background music",
      "royalty free music",
      "free music",
      "whoosh",
      "applause sound",
      "rain sound",
      "intro music",
      "add music",
      "sound library",
    ],
    answer:
      "Vocalis has built-in sounds and music beds — free, no credits, royalty-free for your projects. In Timeline Studio tap 'Sounds & music beds — free': preview any sound, then Add at playhead puts music beds on the Music track (they loop seamlessly, can fit your project length, and duck under voice automatically) and sound effects on their own Effects track at the playhead, layered over the bed; set per-clip volume/fades in the inspector. Beds include Calm Piano, Corporate Pulse, Lo-fi Chill, Cinematic Pad, Upbeat Pop and Ambient Drift; effects cover whoosh/riser/impact transitions, ding/notification/success UI sounds, rain/wind/birds ambience, applause and room tone. The same panel in the Voice studio previews, downloads WAV, or saves to My Library. These are built-in sounds rendered in your browser — not AI-generated audio — so they cost nothing and work signed out for preview/download.",
    actions: ["/timeline", "/voice"],
  },
  {
    id: "batch-audiobook",
    title: "Batch studio & audiobook chapters",
    keywords: [
      "batch",
      "audiobook",
      "chapters",
      "queue",
      "whole book",
      "many scripts",
      "bulk generate",
      "generate all",
      "download all chapters",
      "zip chapters",
    ],
    answer:
      "Batch Studio (/batch) turns a whole book or a stack of scripts into audio. Paste the text or import .txt/.md files: 'Chapter 1:' / '# Title' headings split into chapters automatically (or split by blank-line sections or --- separators), then rename, reorder, uncheck, or give each chapter its own stock, premium or copied voice — emotion tags work per chapter and are never spoken or charged. Before anything runs you see the exact estimate per chapter and in total (stock 4 credits per 1,000 spoken characters, premium/copied 12, plus premium-character usage and rough duration); if it doesn't fit your remaining credits or premium cap, the run is blocked and you can trim to the chapters that fit — it never silently partial-spends. Approve & generate runs the queue one chapter at a time in this tab (keep it open — there's no background server queue; leaving stops it, finished chapters are already in My Library and never re-charged), with pause, cancel (completed chapters aren't refunded) and retry for a failed chapter only. Each finished chapter saves to My Library under its title and plays inline; download them individually, all at once as a numbered zip (01-title.mp3…) with chapters.txt, or as one combined MP3 plus chapters.txt start times, or send the finished batch to Timeline Studio's Voice track in order.",
    actions: ["/batch", "/library", "/timeline"],
  },
  {
    id: "voice-changer",
    title: "Voice changer (speech-to-speech)",
    keywords: [
      "voice changer",
      "change my voice",
      "speech to speech",
      "re-voice",
      "revoice",
      "convert my recording",
      "sound like",
      "another voice",
      "different voice",
    ],
    answer:
      "The Voice changer (/voice-changer) re-voices a performance you already gave: record with the mic (recording runs up to 30 minutes), upload audio, or pick a clip from My Library — each conversion is capped at 5 minutes and 25 MB by the voice provider, so trim longer takes, choose a premium library voice or one of your own copied voices as the target, and the conversion keeps your timing, emotion and delivery — only the voice changes. Stock voices are text-to-speech only, so they can't be targets. Cost is exact before you approve: 20 credits per minute of audio, minimum 1, and it also counts toward your monthly premium-voice allowance (about 1,000 characters per minute). Optional background-noise removal is included. Afterwards A/B the original against the conversion, save it to My Library, download the MP3, or send it to Timeline Studio's Voice track. Converted audio is AI-generated and labelled that way in My Library — only convert voices you have the right to use.",
    actions: ["/voice-changer", "/library", "/timeline"],
  },
  {
    id: "projects-hub",
    title: "Projects hub (everything in one place)",
    keywords: [
      "projects",
      "my projects",
      "find my",
      "where is my",
      "recent work",
      "resume",
      "everything in one place",
      "dashboard",
    ],
    answer:
      "Projects (/projects) gathers everything you've made in one place: timeline projects, scripts, voice clips and templates (built-in plus your own), with a recent-activity feed, search across titles and text, filters, and your credits remaining, clip/script/project counts and dictionary size at a glance — all from your real account data. Resume opens that exact timeline draft, Open in Voice loads that script, clips play and download in place, and templates start with their usual free setup. You can rename timelines and scripts inline, and delete scripts, clips or your own templates with a confirmation. Signed out, the hub explains itself and prompts sign-in — it never shows sample data. The homepage Continue strip deep-links the same way.",
    actions: ["/projects", "/library", "/timeline"],
  },
  {
    id: "share-links",
    title: "Share links (send a clip to anyone)",
    keywords: [
      "share link",
      "share a clip",
      "share my clip",
      "send a clip",
      "send my clip",
      "share audio",
      "public link",
      "anyone with the link",
    ],
    answer:
      "Share links send one voice clip to anyone — no account needed on their end. In My Library or Projects, tap the share icon on a clip, choose how long the link lasts (1 day, 7 days, 30 days or never), whether downloading is allowed, and an optional note, then copy the link — it's secret and shown once, so copy it before closing. Whoever opens it can listen on a simple page (the AI-generated label stays on AI clips); they can't see your library or account. Back in the same dialog you can see each link's views and revoke it — revoking stops it instantly, and expired or revoked links show the same plain unavailable page as a wrong link. Sharing is free and costs no credits.",
    actions: ["/library", "/projects"],
  },
  {
    id: "publish-kit",
    title: "Publish Kit (titles, thumbnail, checklist — you post)",
    keywords: [
      "publish kit",
      "publish",
      "post to youtube",
      "post to tiktok",
      "post to instagram",
      "upload to youtube",
      "title and description",
      "hashtags",
      "thumbnail",
      "pinned comment",
      "ai disclosure",
    ],
    answer:
      "The Publish Kit (/publish) gets everything ready to post — it does not post for you, because Vocalis doesn't connect to your YouTube, TikTok or Instagram accounts. Pick a timeline project, script or clip (or paste a topic and script), choose the platform tab, and you get five free template title options (optional AI titles for 2 credits, estimate on the button), a description/caption with chapters when you add timed lines, hashtags, a pinned-comment draft, and — when the voice is AI-generated — the honest disclosure line plus the platform's own AI-label step on the checklist (YouTube “Altered content”, TikTok AI-generated label, Instagram AI label). The thumbnail maker renders 1280×720 or 1080×1920 covers with big text, your Brand Kit colours/logo, an optional background image, and a safe-zone guide; download the PNG, the whole package as .txt/.md, and an SRT from timed lines. Copy buttons on every field, then paste into the platform yourself. Free except optional AI titles.",
    actions: ["/publish", "/timeline", "/projects"],
  },
  {
    id: "developer-api",
    title: "Developer API (keys, endpoints, pricing)",
    keywords: [
      "developer api",
      "api key",
      "api keys",
      "api access",
      "tts api",
      "text to speech api",
      "integrate",
      "integration",
      "curl",
      "endpoint",
      "endpoints",
      "programmatic",
    ],
    answer:
      "The Developer API lets your own app or script generate Vocalis speech. Create a named key on the Developer page (/developer) — it's shown once (only a hash is stored), up to 5 active keys, and revoking stops it instantly. Treat it like a password: anyone holding it spends your credits, so keep it in server-side environment variables, never browser code. Send it as Authorization: Bearer vocalis_sk_… to POST /api/v1/tts with JSON {text, voice} (stock voices kore, puck, charon, fenrir, aoede, leda, orus, zephyr; up to 5,000 characters; emotion tags and your pronunciation dictionary apply and tags are never charged). It returns WAV audio with an X-Vocalis-Credits-Charged header — pricing is the studio price, 4 credits per 1,000 spoken characters, minimum 1, from the same credit balance. GET /api/v1/voices and GET /api/v1/usage are free. Errors are JSON with a code: 400 validation (nothing charged), 401 invalid key (same answer for missing, wrong or revoked), 402 not enough credits, 429 rate limited (60 requests/minute per key). Full examples in curl, JavaScript and Python are at /api-docs.",
    actions: ["/developer", "/api-docs", "/usage"],
  },
  {
    id: "studio-sound",
    title: "Studio Sound (audio enhance)",
    keywords: [
      "studio sound",
      "enhance",
      "enhance audio",
      "audio enhance",
      "clean up recording",
      "cleanup recording",
      "de-ess",
      "sound better",
      "rough recording",
      "find a tool",
      "tool finder",
      "which tool",
    ],
    answer:
      `Studio Sound (/enhance) enhances a recording free, entirely in your browser — nothing leaves your device until you tap Save, and it costs no credits (the one paid exception is AI voice isolation, below). Upload audio or video (its sound is extracted), record, or pick a My Library clip (up to 15 minutes, 50 MB), then choose a preset: Podcast (-16 LUFS), Voiceover (brighter, -14 streaming), Cleanup strong, or Gentle — or tune noise reduction, clarity and loudness target yourself, with each stage switchable. The chain is classic DSP, not AI: 80 Hz rumble cut, a noise gate set from your measured noise floor (it quiets gaps; it can't remove noise underneath speech), presence EQ, de-ess lite, compression, loudness normalize and a -1 dB limiter ceiling. A/B original vs enhanced keeping your place, with measured before/after integrated loudness (LUFS, ITU-R BS.1770, the measure podcast platforms use), peak and noise floor. Save to My Library labelled Enhanced, download WAV/MP3, send to Timeline, or save then dub/change voice from the Library picker. Signed out you can still enhance and download. The page stacks ${TOOL_COUNTS.studio} tools — ${TOOL_COUNTS.studioFree} free (silence/clip trimmers, noise and hum removal, EQ, effects, converter, ringtone and more) plus paid AI voice isolation (20 credits/min, audio sent to ElevenLabs) — each also on its own shareable page under /tools — use the sticky Find a tool index at the top: search everyday words like hum or fan noise, filter by category (Clean up, Edit, Effects, Analyse, Create, Export), star favourites, and tap a tool to jump straight to its panel. Panels collapse and expand without losing their settings, and pressing / focuses the search.`,
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "project-templates",
    title: "Project templates (one-click setups)",
    keywords: [
      "template",
      "templates",
      "project template",
      "starter",
      "start a podcast",
      "start from",
      "preset project",
      "save my setup",
      "my own template",
      "one click setup",
    ],
    answer:
      "Project Templates (/templates) build a real studio setup in one click — setup is free, nothing spends. Podcast episode, Product ad (9:16), Narrated Short (karaoke captions) and Multicam tutorial open Timeline with tracks arranged, caption style and aspect set, a built-in music bed placed where it fits, and placeholder captions clearly marked [Replace]; Audiobook chapter opens Batch Studio pre-split into sample chapters; Dialogue scene opens Multi-voice with Host and Guest pre-cast and emotion-tagged sample lines. Each card shows exactly what it creates and the sample's credit cost from the real price list (stock voice 4 credits per 1,000 spoken characters, rounded per chapter/line); your own script is estimated exactly in the studio before you approve anything. You can also save your own: in Timeline choose 'Save as template' — it keeps structure only (tracks, caption look, aspect, multicam cuts, built-in sound choices), never your private media or words unless you explicitly include text. Your templates live in the gallery to start or delete. Starting a template needs sign-in; browsing is free.",
    actions: ["/templates", "/timeline", "/batch"],
  },
  {
    id: "voice-favourites-compare",
    title: "Favourite voices, recents, and A/B compare",
    keywords: [
      "favourite voice",
      "favorite voice",
      "favourites",
      "favorites",
      "star a voice",
      "recent voices",
      "recently used",
      "compare voices",
      "a/b",
      "ab test",
      "which voice is better",
      "two voices same script",
    ],
    answer:
      "Star any voice to favourite it — stock voices in the Voice studio grid, premium library voices in the library list (with a Favourites filter), and any cast voice in Multi-voice, including your copied voices. Favourites and your recently used voices (recorded after a successful generation, never a preview) sit at the top of the Voice picker and the Multi-voice cast list. Signed in they save to your account; signed out they stay on this device. To compare, open the A/B compare panel in the Voice studio: voice A is your current pick, choose voice B (favourites and recents are listed first), and you see the exact combined estimate before spending — stock 4 credits per 1,000 spoken characters, premium/copied 12, emotion tags never charged, dictionary applied. Tap Approve & generate both and both takes play side by side; save either or both to My Library, star the winner, or send the winner straight to Timeline. If one side fails, Vocalis says so plainly with the credits charged and never retries silently.",
    actions: ["/voice", "/dialogue"],
  },
  {
    id: "script-version-history",
    title: "Script version history",
    keywords: [
      "version history",
      "earlier draft",
      "previous version",
      "undo edit",
      "restore script",
      "lost my script",
      "deleted my script",
      "old draft",
      "recover text",
    ],
    answer:
      "Vocalis keeps earlier drafts of your saved scripts automatically. In the Voice studio, the Version history panel under the script editor lists snapshots taken as you edit — material changes, at most every 30 seconds, and a big deletion always snapshots first, so a bad paste never ends a good draft. Each version shows when it was saved, its word/character count and how it compares in length to your current text. View shows the full text or a word-by-word diff against current (added words highlighted, removed words struck through; very long scripts show counts instead). Restore loads that version into the editor — your current text is snapshotted first, so you can undo the restore from the same list — and normal autosave then keeps it. You can also copy or delete a version. It keeps the last 20 versions per script across your 30 most recently edited scripts, it's free (no credits), and history starts after a script's first save, so you need to be signed in.",
    actions: ["/voice"],
  },
  {
    id: "export-loudness",
    title: "Export loudness presets",
    keywords: [
      "export loudness",
      "loudness preset",
      "too quiet",
      "too loud",
      "youtube loudness",
      "tiktok loudness",
      "podcast loudness",
      "normalize export",
      "normalise export",
      "-14 lufs",
      "-16 lufs",
      "platform level",
      "volume level export",
    ],
    answer:
      "Exports can be loudness-normalized to a platform level, free and in your browser. In the export panel (Timeline, Video, Ad, Social clips) choose Export loudness: Off keeps the original level (the default, so nothing changes unless you pick), YouTube/TikTok/Reels -14 LUFS, Podcast -16, or Broadcast-ish -23. It applies to the video mix and to Timeline MP3/WAV, Batch Studio's combined MP3 has its own selector, and each My Library clip has a normalized-download button with a preset picker. Levels are true gated integrated LUFS (ITU-R BS.1770, the same measurement as Studio Sound; not a certified broadcast meter), with a -1 dB peak ceiling, and after exporting Vocalis shows the measured before/after level. Normalizing only changes level, it doesn't clean audio: a big boost on a quiet recording raises background noise too (Vocalis warns when the boost is large), so run Studio Sound first for rough recordings.",
    actions: ["/timeline", "/batch", "/library", "/enhance"],
  },
  {
    id: "silence-trim",
    title: "Silence trimmer (tighten pauses)",
    keywords: [
      "silence trimmer",
      "trim silence",
      "remove silence",
      "long pauses",
      "shorten pauses",
      "dead air",
      "tighten recording",
      "tighten pauses",
      "gaps in recording",
    ],
    answer:
      "The Silence trimmer on the Studio Sound page (/enhance) shortens long pauses in a recording, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load a recording the same way as Studio Sound (upload, record, or My Library clip), pick Gentle (only gaps over 1.2 seconds, shortened to 0.4), Standard (over 0.7 to 0.25) or Tight (over 0.4 to 0.12), or tune the silence threshold, minimum pause and kept gap yourself — half the kept gap stays as padding on each side of the speech. Detected pauses are listed and shaded on the waveform with the exact time you'd save before anything is applied; A/B original vs trimmed, then save to My Library labelled Silence-trimmed, download WAV/MP3, or send to Timeline. Signed out you can trim and download; saving needs sign-in. Honest limit: it's threshold-based, not speech-aware, so quiet speech, breaths and soft word endings can be cut and music beds aren't a good fit — preview first.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "clip-trim",
    title: "Clip trimmer (cut start/end, fades)",
    keywords: [
      "clip trimmer",
      "trim clip",
      "trim recording",
      "cut start",
      "cut end",
      "cut off beginning",
      "fade in",
      "fade out",
      "shorten clip",
      "crop audio",
    ],
    answer:
      "The Clip trimmer on the Studio Sound page (/enhance) cuts a recording down to the part you want, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load a recording the same way as Studio Sound (upload, record, or My Library clip), drag the waveform handles or type start/end times (seconds or m:ss, with ±0.1s/±1s nudge buttons), and add equal-power fade in/out up to 5 seconds each. It shows the original length, the kept selection and how much comes off the head and tail; Play selection (with optional loop) checks the cut, and Preview trimmed + faded plays the exact rendered result. Then save to My Library labelled Trimmed with the kept range, download WAV/MP3, or send it to Timeline. Signed out you can trim and download; saving needs sign-in. For long pauses inside a recording, the Silence trimmer on the same page is the right tool instead.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "chapter-splitter",
    title: "Chapter splitter (long recordings)",
    keywords: [
      "chapter splitter",
      "split into chapters",
      "chapter breaks",
      "youtube chapters",
      "chapters.txt",
      "split long recording",
      "chapter markers",
    ],
    answer:
      "The Chapter splitter on the Studio Sound page (/enhance) finds chapter breaks at a long recording's long pauses, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip), tune the minimum pause (default 2 seconds), silence threshold and minimum chapter length (default 20 seconds — shorter segments merge into a neighbour), then check the chapter list: start time, duration, the pause that created each break, editable titles, and Play to hear each chapter start. Download a zip of numbered MP3/WAV chapter files plus chapters.txt, copy the YouTube-format chapter lines (00:00 first) for your description, send them straight to the Publish Kit, or save every chapter to My Library under its title (you confirm first, cap 50). Signed out you can split and download; saving needs sign-in. Honest limits: detection is pause-based, not speech-aware — a long thoughtful pause looks like a chapter break and a break with music under it won't be found — The splitter itself writes no embedded markers — chapters.txt is the portable version YouTube reads (it needs at least 3 chapters, each 10 seconds or more, and Vocalis warns when yours don't qualify) — but the MP3 chapter markers panel further down the same page embeds those chapters inside one MP3 for podcast and audiobook players.",
    actions: ["/enhance", "/publish", "/library"],
  },
  {
    id: "audiogram",
    title: "Audiogram maker (clip to social video)",
    keywords: [
      "audiogram",
      "waveform video",
      "animated waveform",
      "clip to video",
      "audio to video",
      "podcast clip video",
      "social video from audio",
    ],
    answer:
      "The Audiogram maker (/audiogram) turns a clip into a shareable social video with an animated waveform, free and entirely in your browser — nothing leaves your device until you tap Save, and it costs no credits. Pick a clip by upload, record, or My Library, add a title and subtitle, choose 9:16 for Shorts/Reels/TikTok, 1:1 square or 16:9 YouTube, and a bars, line or circular waveform style. Your saved Brand Kit colours, font and logo apply automatically (override the colours any time), you can add a cover image, and the AI-generated voice label and progress bar can be toggled. Press play to preview — the waveform fills exactly as the export will — then Export records the video in real time in this tab, so keep the tab open and in front; clips are capped at 3 minutes, so trim longer recordings first with the Clip trimmer on the Studio Sound page. Download the MP4/WebM or save it to My Library; signed out you can make and download, saving and Library clips need sign-in.",
    actions: ["/audiogram", "/enhance", "/library"],
  },
  {
    id: "speed-change",
    title: "Speed changer (faster/slower, keep pitch)",
    keywords: [
      "speed changer",
      "speed up recording",
      "slow down recording",
      "faster audio",
      "slower audio",
      "keep pitch",
      "chipmunk voice",
      "time stretch",
      "playback speed",
      "fit to length",
    ],
    answer:
      "The Speed changer on the Studio Sound page (/enhance, under the Chapter splitter) speeds a recording up or slows it down, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip), pick a speed from 0.5x to 2x with the slider or presets, or type a target length and it works out the speed (if the target needs more than 2x or under 0.5x it says so and lands as close as it can). Two modes: Keep pitch time-stretches so the voice stays itself, but artefacts grow at the extremes — past about 1.5x or under 0.7x it can sound echoey; Pitch shifts resamples, so faster is chipmunk and slower is deep, clean but a different voice. A/B the original against the render, then save to My Library labelled with the speed and mode, download WAV/MP3, or send it to Timeline. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "pitch-shift",
    title: "Pitch shifter (semitones, same duration)",
    keywords: [
      "pitch shifter",
      "shift pitch",
      "pitch up",
      "pitch down",
      "semitones",
      "octave up",
      "octave down",
      "deeper voice recording",
      "higher voice recording",
      "same duration pitch",
    ],
    answer:
      "The Pitch shifter on the Studio Sound page (/enhance, under the Speed changer) raises or lowers a recording's pitch by semitones — from -12 to +12, a full octave either way, in half-semitone steps — while the duration stays exactly the same. It's free and entirely in your browser: nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip), pick a shift with the slider or presets, A/B the original against the render, then save to My Library labelled with the shift (like 'Pitch +3 st'), download WAV/MP3, or send it to Timeline. Honest limits: formants shift with the pitch, so the voice character changes too — deeper sounds bigger, higher sounds smaller — and artefacts grow at the extremes. It isn't a voice changer; to re-voice a performance as someone else, use the Voice changer (/voice-changer), which costs credits. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/voice-changer", "/library"],
  },
  {
    id: "effects-rack",
    title: "Effects rack (reverb, echo, old radio)",
    keywords: [
      "effects rack",
      "add reverb",
      "reverb effect",
      "echo effect",
      "cathedral sound",
      "hall reverb",
      "cave echo",
      "slapback",
      "stadium pa",
      "old radio voice",
      "sound like a hall",
    ],
    answer:
      "The Effects rack on the Studio Sound page (/enhance, under the Pitch shifter) puts a recording in a space, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip), pick a preset — Small room, Hall, Cathedral or Stadium PA reverb, Cave echo or Slapback echo, or Old radio — then tune the mix (how much space sits under the dry voice), the size/decay for reverb, or the delay time and feedback for echo. The readout shows the new duration including the effect tail, because the render runs past the clip end while the space rings out (capped at 8 seconds), and it's limited to a -1 dB ceiling so it can't clip. A/B the original against the render, then save to My Library labelled like 'Reverb · Hall', download WAV/MP3, or send it to Timeline. Honest limits: these spaces are generated in your browser, not recordings of real halls, so judge them by ear — big cathedral settings can muddy fast speech. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "eq",
    title: "5-band EQ (tone shaping)",
    keywords: [
      "equalizer",
      "5-band eq",
      "eq my recording",
      "boost the bass",
      "cut the mud",
      "too much bass",
      "too much treble",
      "tone controls",
      "warm narrator eq",
      "voice clarity eq",
    ],
    answer:
      "The 5-band EQ on the Studio Sound page (/enhance, under the Effects rack) shapes a recording's tone, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip), then move five sliders — Low 100 Hz (bass weight), Low-mid 300 Hz (mud), Mid 1 kHz (voice body), High-mid 3.5 kHz (clarity) and High 10 kHz (air) — from -12 to +12 dB each, or start from a preset: Flat, Voice clarity, Warm narrator, Bright/airy, Bass boost, De-mud or Podcast. The graph shows the real computed response curve. A/B the original against the render, then save to My Library labelled like 'EQ · Voice clarity' (or 'EQ · custom'), download WAV/MP3, or send it to Timeline. Honest limits: boosts raise the level and can clip, so the render is limited to a -1 dB ceiling and heavy boosts sound squashed rather than distorted — cutting is often cleaner than boosting. Flat is an exact copy. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "reverse-loop",
    title: "Reverse & loop maker",
    keywords: [
      "reverse my clip",
      "play it backwards",
      "loop my recording",
      "seamless loop",
      "ping-pong loop",
      "repeat this clip",
    ],
    answer:
      "The Reverse & loop maker on the Studio Sound page (/enhance, under the 5-band EQ) plays a recording backwards or repeats it as a loop, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip). Reverse is sample-exact backwards. Loop repeats it 2 to 20 times with a join crossfade (0 to 500 ms) so joins don't click, an optional auto-trim that removes silent head/tail first, optional fade in/out on the finished loop, and a ping-pong mode that alternates forward and reversed passes — good for ambient beds. The readout shows the exact new duration. A/B the original against the render, then save to My Library labelled like 'Loop x4', 'Ping-pong x2' or 'Reversed', download WAV/MP3, or send it to Timeline. Honest limits: auto-trim is a loudness threshold, not speech-aware, so very quiet starts can be trimmed; a crossfade hides clicks but can't make mismatched music harmonize. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "stereo-tools",
    title: "Stereo tools",
    keywords: [
      "stereo width",
      "widen stereo",
      "swap channels",
      "mono compatibility",
      "phase correlation",
      "balance left right",
    ],
    answer:
      "The Stereo tools on the Studio Sound page (/enhance, under the Reverse & loop maker) shape a recording's stereo image, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip). Width runs 0% (mono) to 200% (extra wide) with 100% unchanged, balance moves the image left or right, and channel modes keep, swap L/R, take the left or right channel only, or mix to mono. Before/after meters show left/right peak and RMS plus phase correlation: near +1 is nearly mono, near 0 is very wide, and negative means content cancels in mono playback (phone speakers, some radios) — the panel warns you. A/B the original against the render, then save to My Library labelled like 'Stereo · width 150%', download WAV/MP3, or send it to Timeline; renders are limited to a -1 dB ceiling. Honest limits: a mono recording renders as dual mono — balance can position it, but width and swap have no second channel to work on; extra width can hollow out the centre. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "vocal-remover",
    title: "Vocal remover / centre extractor",
    keywords: [
      "remove vocals",
      "karaoke backing",
      "extract vocals",
      "isolate the vocal",
      "centre extractor",
      "instrumental version",
    ],
    answer:
      "The Vocal remover / centre extractor on the Studio Sound page (/enhance, under the Stereo tools) makes a karaoke backing from a stereo song or pulls the centred vocal out on its own, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load a stereo recording (upload, record, or My Library clip). Remove centre keeps what differs between left and right and drops the centred vocal, with a Centre remaining blend if you want some back; Extract centre keeps the centred signal as dual mono, optionally band-limited 200 Hz–8 kHz to drop centred bass/kick and cymbals, with a blend that mixes some stereo side back in. The panel shows centre vs side energy before and predicted after, plus phase correlation. A/B the original against the render, then save to My Library labelled like 'Karaoke · centre removed' or 'Centre extracted', download WAV/MP3, or send it to Timeline; renders are limited to a -1 dB ceiling. Honest limits: this is mid/side arithmetic, not AI separation — it only works when the vocal is centred in a stereo mix, centred bass and kick are removed along with it, stereo reverb vocals remain, a centre-removed backing largely cancels on a mono phone speaker, and a mono recording can't be separated at all (remove mode is disabled rather than rendering silence). Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "compressor",
    title: "Compressor",
    keywords: [
      "compressor",
      "compression settings",
      "even out levels",
      "dynamics",
      "gain reduction",
      "makeup gain",
      "threshold ratio attack release",
    ],
    answer:
      "The Compressor on the Studio Sound page (/enhance, under the Vocal remover) evens out loud and quiet parts, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip), then start from a preset — Gentle levelling, Podcast voice, Punchy, Limiter-ish or Glue — or set threshold, ratio (1:1 to 20:1), attack, release, soft knee and makeup gain yourself (auto makeup adds half the reduction a full-scale peak would get, capped at +12 dB). The panel measures this clip: maximum and average gain reduction, a reduction-over-time graph, and loudness in LUFS before and after rendering. That last one matters — makeup makes B louder and louder sounds better in an A/B even when it isn't, so compare at matched loudness. A/B the original against the render, then save to My Library labelled like 'Compressed · Podcast voice', download WAV/MP3, or send it to Timeline; renders are limited to a -1 dB ceiling. Honest limits: peak detection with no lookahead, so very fast attacks can dull consonants and heavy settings pump — the graph warns past about 12 dB of reduction. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "deesser-breath",
    title: "De-esser & breath control",
    keywords: [
      "de-esser",
      "de-ess",
      "sibilance",
      "harsh s sounds",
      "breath control",
      "reduce breaths",
      "loud breaths",
    ],
    answer:
      "The De-esser & breath control panel on the Studio Sound page (/enhance, under the Compressor) tames harsh 's' and 'sh' sounds and turns down breaths between sentences, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip). The de-esser is split-band: reduction applies only above the split frequency (around 5 kHz) and only while that band is loud, so the voice body stays untouched; start from Gentle, Standard or Strong, or set amount, threshold and split frequency yourself. The readout measures this clip: maximum and average sibilance reduction and how much of the clip is active. Breath control detects likely breaths — quiet broadband bursts between louder speech — lists their timestamps, and turns them down by the amount you choose (reduced, never removed, so speech still sounds human). The two stages have separate toggles and combine in one render. A/B the original against the render, then save to My Library labelled like 'De-essed · Breaths -6dB', download WAV/MP3, or send it to Timeline; renders are limited to a -1 dB ceiling. Honest limits: this is classic DSP plus a heuristic, not AI — too much de-essing dulls consonants toward a lisp, quiet words can be mistaken for breaths, and breaths overlapping speech are missed, so check the timestamps and preview before saving. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "voice-isolation",
    title: "AI voice isolation (paid)",
    keywords: [
      "voice isolation",
      "isolate voice",
      "ai isolate",
      "remove background music",
      "voice isolator",
      "extract voice",
    ],
    answer:
      "AI voice isolation is the one paid Studio Sound panel (/enhance, under Noise reduction; also its own page at /tools/voice-isolation): 20 credits per started minute, minimum 20, exact cost shown before you approve, up to 10 minutes and 25 MB per run. Sign-in is required to run it, trial credits and credit-pack credits spend on it, and it does not count against the premium-voice cap. Unlike the free tools it is not browser-local — your audio is sent to ElevenLabs for processing when you approve, and the isolated voice comes back for A/B against the original, WAV/MP3 download, Save to My Library labelled 'Voice isolated · AI', or Send to Timeline. If ElevenLabs fails, the credits refund automatically. Honest limits: AI isolation is not magic — overlapping speakers and loud music bleed can leave artefacts or a watery voice. For light steady hiss, the free Noise reduction panel does the job on-device for no credits; room echo is Dereverb.",
    actions: ["/enhance", "/pricing", "/library"],
  },
  {
    id: "noise-reduction",
    title: "Noise reduction",
    keywords: [
      "noise reduction",
      "background noise",
      "fan noise",
      "hiss",
      "room tone",
      "air conditioning noise",
      "spectral gating",
      "noise profile",
    ],
    answer:
      "The Noise reduction panel on the Studio Sound page (/enhance, under the De-esser) turns down steady background noise underneath speech — fan, hiss, air conditioning, room tone — free and entirely in your browser, nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip), then start from Gentle, Standard or Strong, or set the reduction amount and sensitivity yourself. It measures a noise profile from the quietest frames of the clip, or from a sample at the start if you point it there (keep speech out of that stretch), and the readout estimates the noise floor before and after plus how much of the clip is treated. Render B, A/B it against the original, and listen to 'What's removed' — that should sound like noise only; clear voice in it means the settings are eating speech, so back them off. Then save to My Library labelled like 'Noise reduced · Standard', download WAV/MP3, or send it to Timeline; renders are limited to a -1 dB ceiling. Honest limits: this is classic spectral gating, not AI — it works best when the noise stays the same, changing noise (traffic, other voices) separates poorly, and strong settings can make speech watery. Mains hum is a narrow tone — the Hum remover panel below Audio joiner notches it more cleanly. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "audio-joiner",
    title: "Audio joiner",
    keywords: [
      "audio joiner",
      "join clips",
      "merge clips",
      "combine clips",
      "stitch clips",
      "join recordings",
      "merge audio",
      "concatenate",
    ],
    answer:
      "The Audio joiner panel on the Studio Sound page (/enhance, under Noise reduction) combines clips end to end, free and entirely in your browser — nothing leaves your device until you tap Save, and the originals are never overwritten. Add clips from multi-file upload, the recording loaded above, or My Library picks, reorder them with the up/down buttons, and set each join to a silence gap (0–10 seconds) or an equal-power crossfade (0–5 seconds), with a global default you can apply to all joins. The joined length is exact — clips plus gaps minus crossfade overlaps — and each clip shows its duration and measured loudness. Turn on Match clip loudness to gain every clip toward a common LUFS target before joining (gain capped at ±24 dB, -1 dB limiter still applies, so a very quiet clip may not fully reach the target). Mixed sample rates are resampled to the highest rate present and mono clips are duplicated when any clip is stereo. Preview the joined render, then save to My Library labelled like 'Joined · 3 clips', download WAV/MP3, or send it to Timeline. Signed out you can join and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "hum-remover",
    title: "Hum remover",
    keywords: [
      "hum remover",
      "remove hum",
      "mains hum",
      "60hz hum",
      "50hz hum",
      "buzzing noise",
      "electrical hum",
      "notch filter",
      "ground loop",
    ],
    answer:
      "The Hum remover panel on the Studio Sound page (/enhance, under Audio joiner) cuts mains hum and buzz with narrow notch filters at the fundamental and its harmonics, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip). It measures energy at the 50 and 60 Hz harmonic series against neighbouring frequencies and suggests which mains frequency you have (Canada/US is 60 Hz, most of Europe 50 Hz) — an estimate, with the estimated hum level and per-harmonic readings shown. Start from Gentle, Standard or Strong, or set harmonics (buzz lives at 120/180/240 Hz and up), notch width (Q) and depth yourself. Render B, A/B against the original, then save to My Library labelled like 'Hum removed · 60Hz', download WAV/MP3, or send it to Timeline; renders pass a -1 dB limiter. Honest limits: notches also cut voice content sitting on those exact frequencies, buzz with many harmonics needs more notches (and each one takes a slice of voice), and very narrow notches can ring — preview first. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "tone-generator",
    title: "Tone & metronome generator",
    keywords: [
      "tone generator",
      "test tone",
      "440 hz",
      "tuning tone",
      "frequency sweep",
      "metronome",
      "click track",
      "pink noise",
      "white noise",
      "brown noise",
      "sine wave",
    ],
    answer:
      "The Tone & metronome generator (/tone-generator) makes test tones, sweeps, noise and click tracks free and entirely in your browser — nothing leaves your device until you tap Save, and it costs no credits. Tones: sine, square, triangle or sawtooth from 20 Hz to 20 kHz with a log slider, exact frequency box, or musical note picker (A440 tuning and 1 kHz test presets included), duration, volume, fades and mono/stereo. Sweep mode glides logarithmically between two frequencies for speaker checks. Noise mode renders white, pink or brown noise. Metronome mode renders an exact click track — 30–300 BPM, beats per bar, accented downbeat, beep/wood/tick/cowbell clicks, bar count and an optional count-in bar. Preview the render, then save to My Library labelled like 'Tone · 440 Hz sine' or 'Metronome · 120 BPM 4/4', download WAV/MP3, or send it to Timeline; renders pass a -1 dB limiter. Safety: volume defaults to a modest -18 dB and loud or high-frequency settings warn — start quiet, especially on headphones, because high tones can damage hearing and tweeters. Signed out you can render and download; saving needs sign-in.",
    actions: ["/tone-generator", "/enhance", "/library"],
  },
  {
    id: "spectrogram",
    title: "Spectrogram & audio analysis",
    keywords: [
      "spectrogram",
      "frequency analysis",
      "spectral centroid",
      "analyse my recording",
      "analyze my recording",
      "audio analysis",
      "is my audio clipping",
      "dc offset",
      "frequency content",
    ],
    answer:
      "The Spectrogram & audio analysis panel on the Studio Sound page (/enhance, under the Hum remover) pictures where the energy in your recording lives — frequency on a log scale (20 Hz–20 kHz) against time, brighter is louder — free and entirely in your browser. It is analysis only: nothing is changed, saved or sent anywhere, and it costs no credits. Load the recording the same way as Studio Sound (upload, record, or My Library clip), pick an FFT size (bigger shows finer frequency detail but smears short sounds in time; smaller does the opposite), and set the colour floor/ceiling in dB to reveal faint detail or hide background. Click the picture to play from that point — the yellow cursor follows playback and the peak-frequency-at-cursor readout follows it. Readouts include peak, RMS, integrated LUFS loudness, crest factor, estimated dynamic range, strongest frequency, spectral centroid, bandwidth, 85% rolloff, zero crossings, DC offset, clipping count and stereo correlation. Download the picture as a PNG with axes. Honest limits: these are estimates from a windowed FFT of the mono mix, averaged over the clip for the spectral numbers; long clips trade time detail to fit the picture, and a spectrogram shows energy, not quality — pair it with your ears. Signed out works too; no sign-in needed because nothing is saved.",
    actions: ["/enhance", "/library"],
  },
  {
    id: "ringtone",
    title: "Ringtone maker",
    keywords: [
      "ringtone",
      "phone ringtone",
      "iphone ringtone",
      "android ringtone",
      "m4r",
      "notification sound",
      "alarm sound",
    ],
    answer:
      "The Ringtone maker panel on the Studio Sound page (/enhance, under the Spectrogram) cuts a phone-length ringtone from your recording, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip), drag the waveform handles or tap a 15/30/40 second preset — the selection is capped at 40 seconds because that's the iPhone ringtone limit. Add fade in/out, an optional loop crossfade that blends the tail into the head so repeats don't jump (it shortens the file by that much), and loudness normalize to -14 LUFS with a -1 dB peak ceiling. Render B, loop the preview to hear the join, then save to My Library labelled like 'Ringtone · 30s', download, or send it to Timeline. Format honesty: downloads are MP3 (Android: Settings → Sound & vibration → Phone ringtone, wording varies by maker) and WAV. iPhones only accept .m4r (AAC) and browsers here can't encode AAC, so there's no direct .m4r export and renaming an MP3 won't work — import the file into GarageBand and Share → Ringtone, or convert to AAC on a computer, rename .m4a to .m4r and sync via Finder/iTunes; the 40s cap keeps either route valid. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "bpm-key",
    title: "BPM & key detection",
    keywords: [
      "bpm",
      "tempo detection",
      "detect tempo",
      "what key",
      "key detection",
      "tap tempo",
      "beats per minute",
    ],
    answer:
      "The BPM & key detection panel on the Studio Sound page (/enhance, under the Ringtone maker) estimates the tempo and musical key of your recording, free and entirely in your browser — analysis only, nothing is changed, saved or sent anywhere, it costs no credits, and it works signed out. Load the recording the same way as Studio Sound (upload, record, or My Library clip; the first 120 seconds are analysed). Tempo comes from an onset envelope plus autocorrelation over 40–240 BPM, with a confidence percentage, the beat length, an estimated first-beat time, and half-time/double-time alternatives — that half-or-double question is the usual ambiguity, so if the beat feels twice or half as fast, use that number. There's also a tap-tempo button: tap along and it reads your taps (a pause over 2 seconds starts fresh). Key comes from a chromagram matched against Krumhansl–Schmuckler major/minor profiles, showing the top three keys with scores, the relative major/minor, and pitch-class energy bars. Copy results puts a plain-text summary on your clipboard, and 'Open metronome' hands the detected (or tapped) BPM to the Tone generator's metronome. Honest limits: these are estimates that work best on music with a steady beat and clear harmony — speech, rubato and heavily syncopated tracks can read wrong, so trust your ears over the number.",
    actions: ["/enhance", "/tone-generator", "/library"],
  },
  {
    id: "audio-converter",
    title: "Audio converter",
    keywords: [
      "audio converter",
      "convert wav to mp3",
      "convert mp3 to wav",
      "convert audio",
      "change sample rate",
      "24-bit wav",
      "mp3 bitrate",
      "extract audio from video",
    ],
    answer:
      "The Audio converter panel on the Studio Sound page (/enhance, under BPM & key detection) batch-converts recordings free in your browser — nothing is uploaded, it costs no credits, and it works signed out. Add the recording above or upload up to 20 audio/video files (50 MB each; for video only the audio track is kept, and anything your browser can't decode is skipped with a plain message). Output is WAV 16/24-bit or MP3 64–320 kbps at 8, 16, 22.05, 44.1 or 48 kHz, mono or stereo, with optional loudness normalize to -14 LUFS. Each file shows before-specs (the decoded audio your browser hands over, which may already be resampled), the estimated size before converting (exact for WAV, bitrate × duration for MP3) and the actual size after; download files one by one or all as a zip. Honest limits: MP3 is lossy so converting MP3 to WAV makes a bigger file, not a better one; upsampling adds no quality that wasn't there; and AAC/FLAC/OGG aren't offered because there's no verified encoder for them here.",
    actions: ["/enhance", "/library"],
  },
  {
    id: "lrc-maker",
    title: "Karaoke lyrics / LRC maker",
    keywords: [
      "lrc",
      "karaoke lyrics",
      "synced lyrics",
      "lyrics file",
      "stamp lyrics",
      "timed lyrics",
    ],
    answer:
      "The Karaoke lyrics / LRC maker panel on the Studio Sound page (/enhance, under the Audio converter) syncs lyrics to your recording free in your browser — nothing is uploaded, it costs no credits, and it works signed out. Load the recording the same way as Studio Sound (upload, record, or My Library clip), paste the lyrics one line per row (blank rows are section breaks), add title/artist for the file header, then press play and tap Stamp — or Space while the panel has focus — as each line starts. Undo removes the last stamp, every line's time is editable (mm:ss.xx or plain seconds) with ±0.1/±0.5 second nudges, and Auto-distribute evenly spreads lines across the recording as a rough start. The current line highlights during playback and clicking a timed line plays from there. Import an existing .lrc/.srt/.vtt to adjust it. Exports: standard .lrc ([mm:ss.xx] stamps with title/artist/album header), SRT and VTT captions, or send the captions straight to the Timeline Captions track (sign-in needed for that one). Optional enhanced LRC adds word-by-word tags, but those word timings are estimated by spreading words across each line — not measured — and the file says so; line stamps you tap yourself are the accurate part.",
    actions: ["/enhance", "/timeline", "/library"],
  },
  {
    id: "tag-editor",
    title: "Metadata tag editor",
    keywords: [
      "id3",
      "metadata tags",
      "edit tags",
      "mp3 tags",
      "cover art",
      "album art",
      "tag editor",
      "strip tags",
    ],
    answer:
      "The Metadata tag editor panel on the Studio Sound page (/enhance, under the Karaoke lyrics / LRC maker) edits an MP3 or WAV file's tags free in your browser — nothing is uploaded, it costs no credits, and it works signed out. Upload the file and its existing tags are read first (ID3v2 on MP3, INFO tags on WAV, old ID3v1 tags too), then edit title, artist, album, track, year, genre and comment, add JPEG/PNG cover art on MP3 (up to 5 MB), and download the tagged file — the audio itself is preserved byte-exact, only the tag changes, and the download is named from artist and title when you set them. Strip all tags downloads the same audio with every tag removed. Honest limits: only MP3 and WAV — MP3 gets a standard ID3v2.3 tag with cover art, WAV gets INFO tags with no cover art and some players ignore WAV tags entirely, so MP3 is the safer choice when the picture matters.",
    actions: ["/enhance", "/library"],
  },
  {
    id: "loudness-timeline",
    title: "Loudness timeline & true-peak meter",
    keywords: [
      "loudness timeline",
      "true peak",
      "short-term lufs",
      "momentary lufs",
      "loudness range",
      "lra",
      "dbtp",
      "intersample peak",
    ],
    answer:
      "The Loudness timeline & true-peak meter panel on the Studio Sound page (/enhance, under the Metadata tag editor) measures your recording free in your browser — nothing is uploaded, it costs no credits, and it works signed out. Load the recording the same way as Studio Sound (upload, record, or My Library clip) and you get a graph of short-term (3 second) and momentary (400ms) LUFS over time with dashed YouTube/TikTok/Reels -14, podcast -16 and broadcast-ish -23 target lines, plus integrated gated BS.1770 loudness, a loudness-range (LRA) estimate, sample peak, crest factor, and an estimated true peak. Pick a target and it gives a plain verdict: on target (within 1 LU and true peak under -1 dBTP), too quiet, louder than target (platforms turn it down), or true peak over the ceiling. Click the graph to play from that point with the cursor following playback, and download the loudness-over-time CSV or the graph PNG. Honest limit: true peak is estimated by 4x oversampling interpolation, not a certified BS.1770 true-peak meter, so treat readings right at the ceiling as approximate. To fix the level, use the loudness presets on export or Studio Sound normalize.",
    actions: ["/enhance", "/library"],
  },
  {
    id: "declipper",
    title: "De-clipper / clip repair",
    keywords: [
      "de-clipper",
      "declip",
      "fix clipping",
      "repair clipping",
      "clipped recording",
      "flat-topped peaks",
      "distorted peaks",
      "crunchy recording",
    ],
    answer:
      "The De-clipper / clip repair panel on the Studio Sound page (/enhance, under the Loudness timeline meter) repairs recordings that clipped — flat-topped peaks that buzz and crunch — free and entirely in your browser, nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip): the panel counts the clipped runs, shades them red on the waveform, and estimates severity. Start from Gentle, Standard or Strong, or set strength, detection threshold and headroom yourself — headroom turns the render down so rebuilt peaks have room instead of re-clipping. It rebuilds each flat top with a rounded curve interpolated from the unclipped shoulders either side. Render B, A/B against the original, listen to 'What changed' (the difference — short peak bursts are normal), then save to My Library labelled like 'De-clipped · standard', download WAV/MP3, or send it to Timeline; renders pass a -1 dB limiter. Honest limits: this is an estimate, not recovery — the waveform above the clip point was never recorded, light clipping repairs well, severe clipping stays distorted, and re-recording quieter is the real fix. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "declicker",
    title: "Click & pop remover",
    keywords: [
      "declick",
      "de-clicker",
      "remove clicks",
      "clicks and pops",
      "mouth clicks",
      "vinyl crackle",
      "pops in my recording",
      "clicking sounds",
    ],
    answer:
      "The Click & pop remover panel on the Studio Sound page (/enhance, under the De-clipper) removes short clicks and pops — mouth clicks, vinyl crackle, edit ticks, mic bumps — free and entirely in your browser, nothing leaves your device until you tap Save, and the original is never overwritten. Load the recording the same way as Studio Sound (upload, record, or My Library clip): the panel counts the clicks, lists their timestamps, and marks them red on the waveform. Start from Gentle, Standard or Strong, or set sensitivity and max click length yourself — events longer than the max are kept as real sound. Each click is rebuilt by interpolation from the clean audio either side. Render B, A/B against the original, and check 'What changed' (the difference — ideally just the clicks; drums or consonants in there mean sensitivity is too high), then save to My Library labelled like 'De-clicked · standard', download WAV/MP3, or send it to Timeline. Honest limits: detection is statistical, so drums, percussion and sharp consonants can be mistaken for clicks, and long or severe damage like dropouts can't be interpolated away. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "repair-chain",
    title: "One-click repair chain",
    keywords: [
      "repair chain",
      "one click fix",
      "one-click repair",
      "podcast rescue",
      "fix my recording in one click",
      "voice note cleanup",
      "vinyl transfer cleanup",
      "gentle polish",
    ],
    answer:
      "The One-click repair chain panel on the Studio Sound page (/enhance, first tool under the recording picker) fixes a rough recording in one pass, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Pick a preset chain — Podcast rescue (full chain to -16 LUFS), Voice note cleanup, Vinyl transfer (strong declick + hum, -14 LUFS), or Gentle polish — then tick or untick stages: de-clipper, click & pop remover, hum remover, noise reduction, de-esser & breaths, optional silence trimmer (off by default; it changes duration), and loudness normalize last. Order is fixed on purpose: repair first so clipping and clicks don't fool later detectors, loudness last so the final level is measured on the finished audio. You get measured before/after stats (LUFS, peak, noise floor estimate, clipped %, click count) and a per-stage report saying exactly what each stage did — or plainly 'no change' when it found nothing. A/B original vs repaired, then save to My Library labelled like 'Repair chain · Podcast rescue', download WAV/MP3, or send to Timeline. Honest limits: it's convenience, not magic — the individual panels below give finer control, strong settings can harm already-good audio, and each stage keeps its own limits (declip/declick are interpolation estimates, noise reduction is spectral gating, not AI), so preview before saving. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "acx-check",
    title: "ACX / Audible audiobook checker",
    keywords: [
      "acx",
      "audible requirements",
      "audiobook check",
      "audiobook compliance",
      "acx specs",
      "rms for audiobook",
      "noise floor audiobook",
    ],
    answer:
      "The ACX / Audible audiobook checker panel on the Studio Sound page (/enhance, under the Click & pop remover) measures a chapter against ACX's published technical specs, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. The specs it checks: RMS -23 to -18 dB, peak no higher than -3 dB, noise floor no higher than -60 dB RMS, 44.1 kHz, MP3 CBR 192 kbps or higher for submission, 0.5-1 seconds of room tone at the head, 1-5 seconds at the tail, each file no longer than 120 minutes, and consistent levels. Every check shows pass, warn or fail with your measured value next to the required one, plus LUFS and clipping for reference. 'Fix to ACX' resamples to 44.1 kHz, sets head silence to 0.75 s and tail to 2 s, and gains to -20.5 dB RMS (mid-range) through a -3 dB peak ceiling, then re-measures so you see the new verdict. A/B original vs fixed, save to My Library labelled 'ACX-ready', download MP3 at 192/256/320 kbps for submission (WAV is a working file), or send it to Timeline. Honest limits: this is a measurement aid, not official ACX certification — the noise floor is estimated from the quietest frames, the silence pads are digital silence rather than recorded room tone, room-tone consistency isn't judged, and performance/content rules aren't checked. Signed out you can check, fix and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "batch-normalize",
    title: "Batch loudness normalizer",
    keywords: [
      "batch normalize",
      "batch normalise",
      "normalize all my files",
      "same loudness",
      "consistent levels across",
      "episodes same volume",
      "chapters same volume",
      "level matching",
    ],
    answer:
      "The Batch loudness normalizer panel on the Studio Sound page (/enhance, under the ACX checker) brings up to 20 files to one loudness target, free and entirely in your browser — nothing is uploaded, and originals are never overwritten. Add files by upload, the recording above, or My Library picks; each row is measured first (integrated LUFS, peak, RMS, duration). Pick a target — Podcast -16 LUFS, YouTube/streaming -14, Broadcast -23, ACX audiobook -20.5 dB RMS with a -3 dB peak ceiling, or a custom LUFS between -30 and -8 — then Normalize all. Every file gets one static gain through a peak ceiling (-1 dB, or -3 for ACX), is re-measured, and the table shows before → after with the gain applied; the level spread across the batch (loudest minus quietest) is shown before and after so you can see the consistency improve. Download files individually as WAV or MP3 (ACX mode exports 192 kbps MP3), zip them all, or save them all to My Library labelled like 'Normalized · Podcast -16 LUFS' behind a confirm, with progress and an honest count if any save fails. Honest limits: one static gain per file, so dynamics inside a file don't change — a file with huge peaks and a quiet body may land short of target because the ceiling stops it without squashing, and those files are flagged with the reason rather than hidden; silent files are copied unchanged. Signed out you can normalize and download; saving needs sign-in.",
    actions: ["/enhance", "/library"],
  },
  {
    id: "teleprompter",
    title: "Teleprompter",
    keywords: [
      "teleprompter",
      "autocue",
      "auto cue",
      "scrolling script",
      "read my script on camera",
      "beam splitter",
      "prompting",
    ],
    answer:
      "The Teleprompter (/teleprompter) scrolls your script at exactly your reading pace, free and entirely in your browser — no credits. Paste a script (works signed out) or load one from My Scripts when signed in; word count and reading time update live. Set speed from 80 to 220 words per minute, font size and side margins — scroll speed is computed from the measured script height, so the whole read takes the stated time at any size. Play/pause, restart, speed +/-, optional 3-2-1 countdown, a focus-line highlight band, dark or light background, and fullscreen. Mirror horizontal/vertical flips the text for beam-splitter teleprompter rigs so it reads correctly in the glass. Keyboard: Space play/pause, arrow keys change speed, R restarts. Progress bar with elapsed and remaining time runs under the stage. You can record your voice while prompting (mic only, up to 30 minutes, nothing leaves the device until you save), play the take back, and save it to My Library labelled 'Teleprompter take' — saving and My Scripts need sign-in. Honest limit: it paces to your chosen WPM, it does not listen and follow your actual voice.",
    actions: ["/teleprompter", "/library", "/editor"],
  },
  {
    id: "saturation",
    title: "Saturation & warmth",
    keywords: [
      "saturation",
      "tape warmth",
      "tube glow",
      "exciter",
      "console drive",
      "add warmth",
      "analog warmth",
      "harmonic warmth",
    ],
    answer:
      "The Saturation & warmth panel on the Studio Sound page (/enhance, under the Batch loudness normalizer) adds harmonic colour on purpose, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Four modes: Tape warmth (symmetric tanh soft clipping with a low-end lift), Tube glow (asymmetric shaping favouring even harmonics), Exciter (saturates only the high band for air and presence), and Console drive (cubic soft-knee with a presence lift). Drive 0-100 pushes the waveshaper, Mix blends wet against dry, Tone tilts the wet path dark or bright, and Output trims the level under a -1 dB ceiling. Auto level-match (on by default) gains the render back to your recording's integrated LUFS so the A/B compares tone, not loudness — with it off, the panel warns when B is more than 1 LU louder than A. Oversampling 2x or 4x reduces aliasing fizz from the waveshaper (4x renders slower). After rendering you get an added-distortion estimate, loudness before and after, and band-energy shares showing harmonics moving into presence and air. Save to My Library labelled like 'Saturation · Tape warmth', download WAV/MP3, or send to Timeline. Honest limits: this is distortion by design, so subtle settings (drive 20-40) usually win; the distortion figure is an estimate from the difference signal, not a lab THD measurement; and oversampling is simple interpolation, not a mastering-grade filter. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "multiband",
    title: "Multiband compressor",
    keywords: [
      "multiband",
      "multiband compressor",
      "compress the bass",
      "boomy lows",
      "harsh highs",
      "broadcast compression",
    ],
    answer:
      "The Multiband compressor panel on the Studio Sound page (/enhance, under Saturation & warmth) compresses lows, mids and highs separately, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. The recording is split at 250 Hz and 4 kHz (low below 250 Hz, mid 250 Hz to 4 kHz, high above 4 kHz), and each band gets its own threshold, ratio and band gain, plus Solo (hear only that band) and Bypass (band passes uncompressed) buttons. Presets: Podcast voice, Broadcast, Gentle glue and Bass control. Per-band gain-reduction meters show max and average reduction and how much of the clip is reducing, so you can see which band is working. Overall makeup gain plus auto level-match (on by default) gains the render back to your recording's integrated LUFS so the A/B compares balance, not loudness — with it off, the panel warns when B is more than 1 LU louder than A, and everything lands under a -1 dB ceiling. Save to My Library labelled like 'Multiband · Podcast voice', download WAV/MP3, or send to Timeline. Honest limits: multiband compression is easy to overdo (pumping lows, hollowed mids), the crossover bands are phase-shifted against each other so heavy band gains can colour the joins at 250 Hz and 4 kHz, and attack/release are fixed per band — for one full-range envelope with full control, use the Compressor panel instead. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "voice-leveller",
    title: "Voice leveller",
    keywords: [
      "voice leveller",
      "voice leveler",
      "level rider",
      "gain riding",
      "quiet guest",
      "one voice quieter",
      "interview levels",
      "even out voices",
    ],
    answer:
      "The Voice leveller panel on the Studio Sound page (/enhance, under the Multiband compressor) is a slow automatic fader for speech, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. It measures short-term loudness and rides the gain toward your target (Podcast preset -16 LUFS), up to the gain range you allow (plus/minus 12 dB max), with lookahead smoothing so the fader starts moving before a quiet or loud passage arrives. Pauses and room tone are frozen: the gain holds through gaps instead of swelling the noise floor. Presets: Podcast, Interview (two voices at different levels, wider range and brisker fader), Gentle and Strong, plus target, range and fader-speed sliders. The gain-curve graph shows exactly what the fader will do before you render, and after rendering you get integrated loudness and loudness range before and after — a smaller range means steadier speech. Save to My Library labelled like 'Levelled · Podcast', download WAV/MP3, or send to Timeline. Honest limits: this rides overall level over seconds, it is not compression — peaks and within-word dynamics are untouched, so use the Compressor panel for punch — and background noise in quiet passages rises with the voice, so a noisy room wants noise reduction first or a gentler range. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "mp3-chapters",
    title: "MP3 chapter markers (embedded chapters)",
    keywords: [
      "mp3 chapters",
      "embedded chapters",
      "chapter markers",
      "id3 chapters",
      "podcast chapters",
      "chapters in one file",
      "chap ctoc",
    ],
    answer:
      "The MP3 chapter markers panel on the Studio Sound page (/enhance, under the Voice leveller) embeds chapters inside one MP3 file — ID3 CHAP frames with a CTOC table of contents — free and entirely in your browser, nothing uploaded, works signed out. Upload your own MP3 (existing embedded chapters and tags are read and shown) or render the recording above to MP3 first. Build the list by hand with start times and titles, paste YouTube-format timestamp lines (00:00 Intro), import a chapters.txt, or auto-detect breaks at long pauses. The list is validated before anything writes: first chapter at 00:00, starts strictly increasing and inside the file. Embed, and the panel re-reads the finished file and lists the chapters it finds there as proof, with a player, before you download the chaptered MP3. Existing title/artist/cover tags are preserved and the audio itself is byte-exact — only the tag changes. Apple Podcasts, Overcast, Pocket Casts and most audiobook players show the chapters; honest limit: some players ignore embedded chapters entirely, and YouTube still wants the timestamp lines in your description (the Chapter splitter on the same page makes those).",
    actions: ["/enhance", "/library"],
  },
  {
    id: "dynamic-eq",
    title: "Dynamic EQ",
    keywords: [
      "dynamic eq",
      "de-harsh",
      "harshness when loud",
      "cut mud only when loud",
      "boom control",
      "eq that moves",
      "problem frequency",
    ],
    answer:
      "The Dynamic EQ panel on the Studio Sound page (/enhance, under MP3 chapter markers) is EQ that moves only when a problem frequency gets loud, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Three bands: Boom around 100 Hz, Mud around 300 Hz and Harshness around 3.5 kHz. Each has an on/off switch, a threshold and a signed max move (negative cuts, positive boosts, up to 12 dB either way): while that region stays under its threshold the recording passes untouched, and the further over it goes, the more the band ducks, up to your max. Presets: De-harsh (default), Podcast polish, Bass tame and Gentle. Movement meters show each band's max and average move and how much of the clip it is working — a band that never moves is set too high, one that never rests is set too low. Auto level-match (on by default) gains the render back to your recording's integrated LUFS so the A/B compares tone, not loudness; with it off, the panel warns when B is more than 1 LU from A, and everything lands under a -1 dB ceiling. Save to My Library labelled like 'Dynamic EQ · De-harsh', download WAV/MP3, or send to Timeline. How it differs from its neighbours: the static 5-band EQ cuts all the time, quiet passages included; the de-esser targets sibilance above its split; the multiband compressor squeezes whole low/mid/high ranges with ratios. Dynamic EQ is the narrow tool for one region that only misbehaves when loud. Honest limits: attack and release are fixed per band (lows slower), and very deep moves can colour the region because the extracted band is phase-shifted against the original. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "noise-gate",
    title: "Noise gate / downward expander",
    keywords: [
      "noise gate",
      "gate",
      "expander",
      "downward expander",
      "quiet the gaps",
      "silence between phrases",
      "gate threshold",
    ],
    answer:
      "The Noise gate / expander panel on the Studio Sound page (/enhance, under Dynamic EQ) quiets the gaps between phrases, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Above threshold your recording passes untouched; below it the gain drops by up to the range you set. Hard gate mode switches between open and reduced; downward expander mode sinks gradually (ratio 2:1 means the output falls 2 dB for every 1 dB under threshold, capped by the range). Full control: threshold, range, ratio, attack, hold (stays open through short pauses so word tails survive), release, hysteresis (closes a few dB lower than it opens, stopping chatter) and lookahead (opens just before a word starts). Presets: Podcast gate, Gentle expander, Strong silence and Room cleanup, plus an auto-threshold button that suggests a threshold from your measured noise floor. The gain-reduction graph shows exactly when and how much it gates, with percent of clip gated and noise floor before and after, and the residual preview plays what the gate removed — mostly room noise is right, clear voice there means the threshold is too high. Save to My Library labelled like 'Gated \u00b7 Podcast gate', download WAV/MP3, or send to Timeline. Honest limits: a gate only quiets gaps — noise underneath speech passes with the speech, so steady fan or hiss wants the Noise reduction panel — and a threshold set too high chops quiet word tails and breaths. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "stereo-imager",
    title: "Stereo imager (multiband width)",
    keywords: [
      "stereo imager",
      "multiband width",
      "mono bass",
      "mono compatibility",
      "vectorscope",
      "haas",
      "widen the highs",
    ],
    answer:
      "The Stereo imager panel on the Studio Sound page (/enhance, under Noise gate / expander) shapes width per frequency band, free and entirely in your browser \u2014 nothing leaves your device until you tap Save, and the original is never overwritten. Low (120\u2013250 Hz), mid (250 Hz\u20134 kHz) and high (above 4 kHz) widths each run 0% (that band mono) to 200% (side doubled), with 100% unchanged. Mono bass forces everything below 120 Hz to mono so the low end survives phone speakers and mono playback, and centre/side gains trim the whole image. The mono-compatibility meter shows how much level a mono fold-down keeps before and after, next to phase correlation and a vectorscope (vertical is centre, sideways spread is width). Presets: Podcast safe (mono bass, slight width), Wide music, Narrow / centre, and Mono check for hearing exactly what fold-down loses. Save to My Library labelled like 'Imager \u00b7 Podcast safe', download WAV/MP3, or send to Timeline; renders land under a -1 dB ceiling. How it differs from Stereo tools: that panel is one width knob plus balance and channel swap/mono modes; the imager is per-band width with mono bass and the compatibility meter. Honest limits: a mono recording has no side signal to widen \u2014 the optional Haas widener fakes width with a short right-channel delay and sounds phasey, losing level in mono, which the meter shows. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "transient-shaper",
    title: "Transient shaper (attack & sustain)",
    keywords: [
      "transient shaper",
      "transients",
      "soften plosives",
      "plosive",
      "attack sustain",
      "sharpen attacks",
      "punch",
    ],
    answer:
      "The Transient shaper panel on the Studio Sound page (/enhance, under Stereo imager) shapes the starts of sounds separately from their body, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. It compares a fast envelope with a slow one: where the fast jumps above the slow, a transient is starting (a consonant, a plosive pop, a drum hit); where it sinks below is the sustain. Attack runs -100 to +100 — negative softens plosives and harsh consonants, positive sharpens dull speech or adds drum snap. Sustain does the same for the body that follows: positive fattens and lengthens, negative dries and tightens. Sensitivity sets how big an envelope difference counts, and there is no threshold to dial in. Presets: Soften plosives, Speech clarity, Punch and Gentle. The envelope graph shows fast vs slow with the gain curve, plus how many transients were detected and how strong they are. Auto level-match (on by default) gains the render back to your recording's integrated LUFS so the A/B compares shape, not volume; renders land under a -1 dB ceiling. Save to My Library labelled like 'Transients · Soften plosives', download WAV/MP3, or send to Timeline. Honest limits: this is level-based envelope maths, not source separation — it cannot tell a plosive from a door slam, so every sharp start gets the same treatment, and a big sustain boost also lifts room tone and reverb tails. For sibilant s-sounds specifically, the de-esser is the narrower tool; for overall dynamics, the compressor. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "dereverb",
    title: "Dereverb (room echo reducer)",
    keywords: [
      "dereverb",
      "de-reverb",
      "room echo",
      "remove reverb",
      "echoey room",
      "reverb tail",
      "too much reverb",
      "rt60",
    ],
    answer:
      "The Dereverb panel on the Studio Sound page (/enhance, under Transient shaper; also its own page at /tools/dereverb) reduces room echo after the fact, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. It tracks the direct voice in each frequency band and turns down the decaying tail the room adds after it, so words stop smearing into the gaps. Controls: Amount (how far the tail can be turned down, up to 24 dB), Sensitivity (how much of the decay counts as tail) and Tail length (match your room — about 1s for a small room, 2s for a hall). Presets: Gentle, Small room and Hall. The panel estimates your room decay (RT60) from level decays after peaks — labelled an estimate, not a laboratory measurement — and the residual preview plays what was removed: echoey wash is right, clear voice there means the amount is too high. Save to My Library labelled like 'Dereverbed · Small room', download WAV/MP3, or send to Timeline; renders land under a -1 dB ceiling. Honest limits: classic spectral suppression, not AI — early reflections fused with the voice stay, strong settings sound watery or thin, and recording closer to the mic in a softer room beats any repair. Steady fan or hiss is the Noise reduction panel instead. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "spectral-repair",
    title: "Spectral repair (paint out beeps/rings)",
    keywords: [
      "spectral repair",
      "remove a beep",
      "beep in my recording",
      "phone ring",
      "chair squeak",
      "whistle",
      "spectrogram edit",
    ],
    answer:
      "The Spectral repair panel on the Studio Sound page (/enhance, under Dereverb; also its own page at /tools/spectral-repair) paints out one unwanted sound, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Drag a box around the sound on the spectrogram (time across, pitch up): a beep is a thin bright line, a phone ring repeats in bursts, a chair squeak sweeps in pitch. The panel interpolates that time-and-frequency patch from the audio around it — magnitude from neighbouring frames and bins, original phase — with strength and feather controls so the edges do not click. Guides for beep/whistle, phone ring and chair squeak set sensible starting values; add several regions for repeated rings, undo or remove regions individually. The residual preview plays what was removed: mostly the noise is right, clear voice there means a box is too big. Save to My Library labelled like 'Spectral repair · 2 regions', download WAV/MP3, or send to Timeline; renders land under a -1 dB ceiling. Honest limits: it works on narrowband or short sounds that stand out from their surroundings — it cannot remove a voice or music overlapping the wanted sound, and a big box leaves a dull patch. Steady fan or hiss across the whole clip is the Noise reduction panel instead. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "wind-remover",
    title: "Wind & rumble remover (dynamic high-pass)",
    keywords: [
      "wind remover",
      "wind noise",
      "remove wind",
      "wind rumble",
      "rumble",
      "outdoor recording",
      "wind buffeting",
      "gusts",
    ],
    answer:
      "The Wind & rumble remover panel on the Studio Sound page (/enhance, under Spectral repair; also its own page at /tools/wind-remover) tames wind buffeting in outdoor recordings, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Wind lives below about 120 Hz, under the voice, so the panel compares low-frequency energy against the voice band and only rides its high-pass cutoff up while a gust is actually blowing, then settles back to a gentle static rumble cut — calm passages keep their warmth instead of being thinned by a fixed steep filter. Controls: Strength, Maximum cutoff (deep voices stay nearer 200 Hz), Sensitivity, and the always-on Static rumble cut. Presets: Gentle, Outdoor interview and Strong gusts. It lists detected gusts with timestamps and peak cutoff, shows low-frequency energy before and after, and the residual preview plays what was removed: mostly low rumble is right, clear voice there means the settings are too hot. Save to My Library labelled like 'Wind removed · Outdoor interview', download WAV/MP3, or send to Timeline; renders land under a -1 dB ceiling. Honest limits: classic DSP, not AI — wind that clipped the microphone leaves distortion in the voice band that cannot be undone, and a furry windscreen or sheltering the mic beats any repair. Steady fan or hiss is the Noise reduction panel instead; mains hum is the Hum remover. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "plosive-remover",
    title: "Plosive (p-pop) remover",
    keywords: [
      "plosive remover",
      "p pop",
      "mic pops",
      "remove pops",
      "plosive pops",
      "popping p",
      "pop filter",
    ],
    answer:
      "The Plosive (p-pop) remover panel on the Studio Sound page (/enhance, under Wind & rumble remover; also its own page at /tools/plosive-remover) removes the low thump when a p or b puff hits the microphone, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. A pop is a short burst of low-frequency energy, so the panel compares the lows against the voice band and attenuates the low band only during those brief bursts; sustained low energy (wind, a deep voice) is deliberately ignored, and the rest of the recording is untouched. Controls: Strength, Sensitivity and the Low band cutoff (deep voices stay lower). Presets: Gentle, Standard and Strong pops. It lists detected pops with timestamps, shows low-frequency energy before and after, and the residual preview plays what was removed: mostly low thumps is right, clear voice there means the settings are too hot. Save to My Library labelled like 'Pops removed · Standard', download WAV/MP3, or send to Timeline; renders land under a -1 dB ceiling. Honest limits: classic DSP, not AI, and detection is threshold-based — soft pops can be missed, a pop that clipped the mic may need a second pass, and a pop filter or angling the mic beats any repair. Sustained wind rumble is the Wind & rumble remover instead. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "auto-eq-voice",
    title: "Auto EQ for voice",
    keywords: [
      "auto eq",
      "auto equalizer",
      "voice eq",
      "boomy voice",
      "dull voice",
      "muddy voice",
      "harsh voice",
      "balance my voice",
    ],
    answer:
      "The Auto EQ for voice panel on the Studio Sound page (/enhance, under Plosive (p-pop) remover; also its own page at /tools/auto-eq-voice) measures your recording's long-term tone in the same five bands as the 5-band EQ and proposes a correction toward a balanced-voice target, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. You get a plain-language diagnosis (boomy lows, muddy low-mids, harsh presence, dull top end) only where the measurement supports it, a response-curve graph, and sliders that start at the proposal — capped at ±6 dB per band so it can't go wild — and stay adjustable. A/B original vs corrected, save to My Library labelled 'Auto EQ · voice', download WAV/MP3, or send to Timeline; boosts land under a -1 dB ceiling. Honest limits: classic DSP, not AI — a long-term average tuned for speech, so on music the target is the wrong reference, and EQ only partly fixes a bad room or mic position; judge by ear. Near-silent or very short clips get an honest 'not enough signal' instead of a fake diagnosis. Manual shaping with presets is the 5-band EQ; bands that move only when a frequency gets loud are Dynamic EQ. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "room-tone-matcher",
    title: "Room tone matcher",
    keywords: [
      "room tone",
      "room tone matcher",
      "ambience bed",
      "fill silence",
      "patch edits",
      "dead silence",
      "background tone",
    ],
    answer:
      "The Room tone matcher panel on the Studio Sound page (/enhance, under Plosive (p-pop) remover; also its own page at /tools/room-tone-matcher) builds matching room tone for patching edits, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. When you cut audio out, the hole drops to dead digital silence and the ear hears it; this panel finds the quietest clean stretch of your recording (or a start/end you pick) and tiles that actual room sound — alternating forward and reversed passes with crossfaded joins — into a seamless loopable bed of 5–120 seconds at the same level, with a level trim if it sits too loud or quiet. It also fills near-silent gaps in the clip itself with that tone, leaving everything else untouched. Save the bed to My Library labelled like 'Room tone · 30s', download WAV/MP3, or send it to the Timeline. Honest limits: generated from your recording's quiet section, not AI — if there's no clean quiet stretch the bed carries whatever was in it (the panel warns you), and recording 5–10 seconds of plain room tone each session beats any repair; matching is approximate, judge by ear. Shortening long pauses is the Silence trimmer instead; removing steady noise is Noise reduction. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "dc-offset-fixer",
    title: "DC offset & balance fixer",
    keywords: [
      "dc offset",
      "remove dc offset",
      "channel balance",
      "one side louder",
      "polarity inverted",
      "waveform off centre",
    ],
    answer:
      "The DC offset & balance fixer panel on the Studio Sound page (/enhance, under Room tone matcher; also its own page at /tools/dc-offset-fixer) measures whether your waveform sits centred on zero, whether left and right match in level, and whether one channel is polarity-inverted — free and entirely in your browser, nothing leaves your device until you tap Save, and the original is never overwritten. DC offset (a constant shift from cheap interfaces or faulty transfers) wastes headroom and makes edits click; removing it subtracts the measured offset exactly. Balance correction turns the louder channel down to match, never boosting into clipping, and renders land under a -1 dB ceiling. A strongly negative L/R correlation suggests an inverted channel, but flipping polarity is opt-in only because it can be intentional in music. A healthy recording honestly says so and rendering changes nothing; mono gets DC only, balance doesn't apply. Save to My Library labelled like 'DC fixed · balanced', download WAV/MP3, or send to Timeline. Honest limits: classic measurement, not AI — balance correction can't fix mic placement, so judge by ear. Width and mono-compatibility shaping is the Stereo imager; just picturing the spectrum is the Spectrogram panel. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "vocal-pitch-tracker",
    title: "Vocal pitch tracker",
    keywords: [
      "pitch tracker",
      "vocal pitch",
      "what note am i singing",
      "pitch contour",
      "singing pitch",
      "voice range",
    ],
    answer:
      "The Vocal pitch tracker panel on the Studio Sound page (/enhance, under DC offset & balance fixer; also its own page at /tools/vocal-pitch-tracker) draws the pitch contour of a single voice — singing, humming or spoken pitch — free and entirely in your browser, nothing leaves your device. Autocorrelation detection per frame with a confidence/voicing gate gives you a log-frequency contour graph with note gridlines, the median note with cents deviation, the reliable range (5th–95th percentile), percent voiced, most-common notes, and a CSV export of time/frequency/note/cents/confidence. Range presets cover voice, bass, soprano and wide, and a smoothing toggle tames single-frame octave blips. Analysis only — nothing is rendered or saved. Honest limits: monophonic only, so polyphonic music, backing tracks and harmony confuse it, and octave errors are possible on breathy or very harmonic voices — treat exact-octave jumps with suspicion. The key and tempo of a full song is BPM & key detection; actually shifting pitch is the Pitch shifter. Signed out works fully, CSV included.",
    actions: ["/enhance"],
  },
  {
    id: "mid-side-eq",
    title: "Mid/side EQ",
    keywords: [
      "mid side eq",
      "mid/side",
      "centre vocal",
      "center vocal",
      "mono safe bass",
      "stereo width eq",
    ],
    answer:
      "The Mid/side EQ panel on the Studio Sound page (/enhance, under Vocal pitch tracker; also its own page at /tools/mid-side-eq) EQs the centre and the stereo edges separately, free and entirely in your browser — nothing leaves your device until you tap Save, and the original is never overwritten. Stereo is split into mid (what left and right share — usually the vocal and bass) and side (what differs — reverb, chorus, wide backing), each with low shelf 150 Hz, mid 1 kHz and high shelf 8 kHz bands at ±12 dB. Presets: Centre vocal clarity, Wider chorus, Mono-safe bass (cuts side lows so bass survives mono playback), Flat is an exact copy. Mid-only and side-only diagnostic solos let you hear each half; saving and downloading always render the full mix. Save to My Library labelled like 'Mid/side EQ · Mono-safe bass', download WAV/MP3, or send to Timeline. Honest limits: centre content is not perfectly isolated — panned elements leak into both halves — so this is tone shaping, not stem separation, and big side boosts deserve a mono check on a phone speaker. Mono recordings have no side signal and honestly say so. Overall tone is the 5-band EQ; width and mono-compatibility shaping without EQ is the Stereo imager. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "clip-sync-finder",
    title: "Two-clip sync finder",
    keywords: [
      "sync two recordings",
      "clip sync",
      "align recordings",
      "double ender",
      "clap sync",
      "sync offset",
      "clock drift",
    ],
    answer:
      "The Two-clip sync finder panel on the Studio Sound page (/enhance, under Mid/side EQ; also its own page at /tools/clip-sync-finder) finds where a second recording sits on the first one's timeline, free and entirely in your browser — clip B is decoded on your device and nothing leaves it until you tap Save. The recording above is clip A; upload clip B (double-ender podcast guest track, camera audio, backup recorder) and envelope cross-correlation of the shared audio — a clap, headphone bleed, room sound — gives the offset to the millisecond with a confidence score, plus a drift check comparing the offset at each end of the overlap. Download clip B padded or trimmed so it drops onto your timeline in sync, listen to the aligned A+B mix preview, save it labelled like 'Synced · +1.250 s', or send it to Timeline. Honest limits: the clips need shared audible content (two perfectly isolated tracks have nothing to correlate and get a low-confidence result, not a fake offset), analysis covers the first 3 minutes of each clip, and drift over 20 ms needs a Speed changer stretch, not just a pad. Syncing camera angles inside a Timeline project is the multicam tools there. Signed out you can analyse and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "loudness-match",
    title: "Loudness match",
    keywords: [
      "loudness match",
      "match loudness",
      "match two clips volume",
      "guest track level",
      "match reference level",
      "same volume as",
    ],
    answer:
      "The Loudness match panel on the Studio Sound page (/enhance, under Two-clip sync finder; also its own page at /tools/loudness-match) gains one clip to another clip's loudness, free and entirely in your browser — clip B is decoded on your device and nothing leaves it until you tap Save. The recording above is clip A; upload clip B (guest track, new intro, second recorder), choose which clip moves, and both are measured with gated BS.1770 integrated LUFS — the measure podcast platforms use — before one static gain is applied through a -1 dB limiter. You get before/after LUFS and peak for both clips, A/B players, WAV/MP3 download, save labelled like 'Loudness matched · -16.0 LUFS', or send to Timeline. Honest limits: dynamics inside a clip don't change, a peaky clip may land short of the target because the limiter ceiling stops it (the shortfall is reported in LU, not hidden — compress or de-clip first, or match the other direction), matching loudness isn't matching quality, and very short clips measure less reliably. For many files to one platform target use the Batch loudness normalizer; for a platform level on export, the export loudness presets. Signed out you can match and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "eq-match",
    title: "EQ match",
    keywords: [
      "eq match",
      "match eq",
      "tone match",
      "match tone",
      "sound like the reference",
      "guest tone",
    ],
    answer:
      "The EQ match panel on the Studio Sound page (/enhance, under Loudness match; also its own page at /tools/eq-match) EQs one clip so its average tone matches a reference clip, free and entirely in your browser — clip B is decoded on your device and nothing leaves it until you tap Save. The recording above is reference clip A; upload clip B (guest track, pickup line, second recorder) and both long-term spectra are measured in the 5-band EQ's bands, then B is corrected toward A with a strength slider (70% default, corrections capped at ±8 dB per band, overall level roughly preserved), a per-band diagnosis and a response-curve graph. A/B B's original against the matched render with the reference alongside, download WAV/MP3, save labelled like 'EQ matched · 70%', or send to Timeline. Honest limits: it matches average tone, not mic, room or voice identity, and different content in the two clips skews the measurement — similar material, ideally the same voice, works best, and full strength can sound forced. Fixing one clip's tone toward a balanced-voice target is Auto EQ for voice; matching levels instead of tone is Loudness match. Signed out you can match and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "vocal-doubler",
    title: "Vocal doubler (ADT)",
    keywords: [
      "vocal doubler",
      "double track",
      "double tracking",
      "adt",
      "artificial double",
      "thicken my voice",
      "thicken vocal",
      "chorus voice",
      "wide vocal",
    ],
    answer:
      "The Vocal doubler (ADT) panel on the Studio Sound page (/enhance, under EQ match; also its own page at /tools/vocal-doubler) does classic artificial double-tracking, free and entirely in your browser — nothing leaves your device until you tap Save. A copy of your voice is delayed 8–40 ms (18 ms default), slowly wobbled so it never sits still, mixed under the dry take, and offset left against right for stereo spread; mono recordings render stereo out with the dry voice centre, stereo keeps its dry image. Presets: Subtle thicken, Classic ADT, Wide chorus-voice, and Slapback-ish — honestly a longer single delay with no repeats, not a true slapback echo (that's the Echo & delay maker). A/B original vs doubled, download WAV/MP3, save labelled like 'Doubled · Classic ADT', or send to Timeline. Honest limits: it's a fake double, not a second take — a real double-track still beats it — and short delays comb-filter, sounding hollow or phasey summed to mono, so check phone-speaker playback. Widening an already-stereo mix is the Stereo imager; reverb and echo spaces are the Effects rack. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "harmony-maker",
    title: "Harmony maker",
    keywords: [
      "harmony maker",
      "add harmony",
      "harmony vocals",
      "vocal harmony",
      "third above",
      "fifth above",
      "octave harmony",
      "harmonizer",
      "backing vocals",
      "choir effect",
    ],
    answer:
      "The Harmony maker panel on the Studio Sound page (/enhance, under Vocal doubler; also its own page at /tools/harmony-maker) adds harmony voices to a vocal, free and entirely in your browser — nothing leaves your device until you tap Save. Pick up to three fixed intervals (octave down, fifth below, third below, third above, fifth above, octave up); each is a pitch-shifted copy of the voice mixed under the dry take at your level and spread across the stereo field — mono recordings render stereo out with the dry voice centre, stereo keeps its dry image. Presets: Octave double, Third above, Fifth stack, and Choir-ish (honestly an approximation, not real voices). A/B original vs harmonies, download WAV/MP3, save labelled like 'Harmony · +3rd + +5th', or send to Timeline. Honest limits: the interval is fixed, so the harmony follows the melody and lands on wrong notes where it moves against the key — not a key-aware harmonizer, not autotune — and formants shift with pitch, so octaves sound smaller or bigger, not like another singer; a clean single vocal works best. Shifting the whole voice instead of adding harmonies is the Pitch shifter; thickening without new notes is the Vocal doubler. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "reverse-swell",
    title: "Reverse swell maker",
    keywords: [
      "reverse swell",
      "reverse reverb",
      "swell into",
      "ghost intro",
      "cinematic rise",
      "pre reverb",
      "whoosh into",
    ],
    answer:
      "The Reverse swell maker panel on the Studio Sound page (/enhance, under Harmony maker; also its own page at /tools/reverse-swell) makes the classic reverse-reverb swell, free and entirely in your browser — nothing leaves your device until you tap Save. Your recording is reversed, convolved with a generated stereo impulse, and reversed back, so the reverb tail rises INTO each sound instead of trailing it; the dry take stays on top and the output runs longer by the swell length (0.5–6 seconds) so the first rise has room. Mono renders stereo out, stereo keeps its image. Presets: Vocal swell, Ghost intro, Cinematic rise, and Subtle glue, plus a trim for clips whose first phrase starts late. A/B original vs swell, download WAV/MP3, save labelled like 'Reverse swell · Ghost intro', or send to Timeline. Honest limits: the impulse is generated noise, not a real room, and it works best on sparse phrases — dense, continuous audio turns to wash. Plain backwards playback and loops are Reverse & loop; ordinary trailing reverb is the Reverb maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "freeze-drone",
    title: "Freeze drone maker",
    keywords: [
      "freeze drone",
      "spectral freeze",
      "freeze reverb",
      "ambient pad",
      "drone maker",
      "sustained pad",
      "freeze a note",
      "freeze a moment",
    ],
    answer:
      "The Freeze drone maker panel on the Studio Sound page (/enhance, under Reverse swell maker; also its own page at /tools/freeze-drone) turns one moment of a recording into a sustained pad, free and entirely in your browser — nothing leaves your device until you tap Save. Pick the freeze point (or auto-pick the loudest moment) and that instant's spectrum is held and resynthesised for 2–30 seconds with fades and slow phase-drift movement, so it breathes instead of buzzing. Presets: Ambient pad, Dark drone (octave-down layer), and Bright shimmer (octave-up layer), plus an option to mix the original over its own drone. Mono renders stereo out, stereo keeps each channel's spectrum. A/B original vs drone, download WAV/MP3, save labelled like 'Freeze drone · 12s', or send to Timeline. Honest limits: it is a frozen spectrum, not new notes — it holds that instant's harmony and noise, so tonal moments (a held note, chord or vowel) freeze best and a noisy moment makes a noisy drone. A swell that rises into each phrase is the Reverse swell maker; ordinary reverb is the Effects rack. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "stutter-glitch",
    title: "Stutter & glitch maker",
    keywords: [
      "stutter effect",
      "glitch maker",
      "vocal chop",
      "trance gate",
      "beat repeat",
      "slice repeat",
      "stutter edit",
      "glitch hop",
    ],
    answer:
      "The Stutter & glitch maker panel on the Studio Sound page (/enhance, under Freeze drone maker; also its own page at /tools/stutter-glitch) cuts a recording into rhythmic slices and repeats some of them, free and entirely in your browser — nothing leaves your device until you tap Save. Slices are a musical division (1/4 to 1/32) at 60–180 BPM or a fixed 30–500 ms; density sets how often a slice is captured and repeated 1–3 times; gate shape cuts each slice to silence partway; repeats can pitch-drop per repeat, play reversed, or ping-pong left-right. Presets: Vocal chop, Glitch hop, Trance gate, and Random chaos (labelled). The pattern is seeded — same seed, same glitches — with a reroll button for a new pattern. Wet/dry mix, A/B original vs stutter, download WAV/MP3, save labelled like 'Stutter · Vocal chop', or send to Timeline. Honest limits: the seeded pattern does not listen to the music, so repeats can land on ugly transients — reroll, lower density, or match the BPM to your track. A sustained pad from one moment is the Freeze drone maker; ordinary echo/reverb is the Effects rack. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "tape-stop",
    title: "Tape stop & spin-up",
    keywords: [
      "tape stop",
      "spin up",
      "record stop",
      "turntable stop",
      "vinyl stop",
      "pitch dive",
      "tape start",
      "slow down effect",
    ],
    answer:
      "The Tape stop & spin-up panel on the Studio Sound page (/enhance, under Stutter & glitch maker; also its own page at /tools/tape-stop) slows a recording to a halt like a record player losing power, free and entirely in your browser — nothing leaves your device until you tap Save. Honest varispeed: pitch dives with speed by design, not pitch-preserved. Modes: Stop only (ends at the halt), Stop + spin-up (held silence, then back to full speed resuming exactly where it stopped), and Spin-up intro (starts from a standstill). Stop point, ramp time 0.2–3 seconds, held silence up to 2 seconds, linear or exponential curve; output length is computed and shown. A/B original vs render, download WAV/MP3, save labelled like 'Tape stop · Stop + spin-up', or send to Timeline. Honest limits: the slowest moment is rumble, and it is not a DJ scratch. A constant faster/slower speed is the Speed changer; slice repeats are the Stutter & glitch maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "vinyl-lofi",
    title: "Vinyl & lo-fi maker",
    keywords: [
      "vinyl effect",
      "lo-fi",
      "lofi",
      "vinyl crackle",
      "cassette effect",
      "old radio",
      "wow and flutter",
      "dusty vinyl",
      "age my recording",
    ],
    answer:
      "The Vinyl & lo-fi maker panel on the Studio Sound page (/enhance, under Tape stop & spin-up; also its own page at /tools/vinyl-lofi) ages a recording like old media, free and entirely in your browser — nothing leaves your device until you tap Save. Ingredients, each with a slider: seeded crackle/pops and surface hiss (same seed, same pops, reroll for new dust), wow/flutter pitch wobble, warmth (low-pass dulling plus rumble cut), saturation glue, mono-ize blend, and wet/dry mix. Presets: Dusty vinyl, Cassette tape, Old radio, and Lo-fi chill. A/B original vs aged, download WAV/MP3, save labelled like 'Vinyl · Dusty vinyl', or send to Timeline. Honest limits: the crackle is synthesized, not a real pressing, and pitch wobbles with the wow because it is varispeed. A pitch-diving stop is Tape stop; plain saturation without the aging is the Saturation/exciter tool; echo/reverb is the Effects rack. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "8d-audio",
    title: "8D audio maker",
    keywords: [
      "8d audio",
      "8d effect",
      "rotating stereo",
      "audio orbit",
      "circling sound",
      "auto pan",
      "spinning audio",
    ],
    answer:
      "The 8D audio maker panel on the Studio Sound page (/enhance, under Vinyl & lo-fi maker; also its own page at /tools/8d-audio) makes a recording circle the listener, free and entirely in your browser — nothing leaves your device until you tap Save. Equal-power auto-pan swings the sound left and right while the far side is delayed a fraction of a millisecond and darkened like a head shadow. Controls: orbit speed (shown as seconds per orbit), depth (0% is the original), starting side, and presets Slow orbit, Classic 8D, Fast spin and Gentle sway. Mono in becomes a moving stereo image; stereo keeps its content. A/B original vs render, download WAV/MP3, save labelled like '8D audio · Classic 8D', or send to Timeline. Honest limits: it is a stereo rotation trick, not true binaural/HRTF — no front/back or height cues — and it needs headphones; on speakers it reads as slow panning. Static width shaping is the Stereo tools; a fixed pan is also Stereo tools. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "slowed-reverb",
    title: "Slowed + reverb maker",
    keywords: [
      "slowed reverb",
      "slowed + reverb",
      "slowed down reverb",
      "sped up reverb",
      "nightcore",
      "dreamy reverb",
      "underwater effect",
    ],
    answer:
      "The Slowed + reverb maker panel on the Studio Sound page (/enhance, under 8D audio maker; also its own page at /tools/slowed-reverb) makes the viral slowed-down edit, free and entirely in your browser — nothing leaves your device until you tap Save. It is honest varispeed: the speed slider (0.6x–1.4x) moves pitch with tempo like slowing a record, because that deepened pitch is the sound. Add generated-impulse convolution reverb (amount and decay sliders) and a bass shelf. Presets: Slowed + reverb, Sped up + reverb, Dreamy, and Underwater. Output length changes with speed and extends by the reverb tail, shown before rendering. A/B, download WAV/MP3, save labelled like 'Slowed + reverb · 0.85x', or send to Timeline. Honest limits: the reverb is a generated impulse, not a real hall, and pitch follows speed — for slower at the original pitch use the Speed changer keep-pitch mode; plain reverb without the slowdown is the Reverb maker. Only transform audio you have the rights to. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "robot-voice",
    title: "Robot voice maker",
    keywords: [
      "robot voice",
      "robot effect",
      "ring modulation",
      "metallic voice",
      "cyborg voice",
      "sci-fi voice",
      "intercom voice",
    ],
    answer:
      "The Robot voice maker panel on the Studio Sound page (/enhance, under Slowed + reverb maker; also its own page at /tools/robot-voice) makes a classic sci-fi robot voice, free and entirely in your browser — nothing leaves your device until you tap Save. Ring modulation (carrier 30–200 Hz) creates the metallic sidebands, with a tin-can bandpass, bitcrush grit and drive, each with its own amount, plus a dry/wet mix. Presets: Classic robot, Sci-fi villain, Cyborg, Retro sci-fi, and Intercom. A/B original vs render, download WAV/MP3, save labelled like 'Robot voice · Classic robot', or send to Timeline. Honest limits: it is a free DSP effect, not a vocoder and not the AI voice changer — it does not flatten pitch or change who you sound like, and high ring mix destroys intelligibility fast, so back the mix off if words disappear. For re-voicing a performance as another person, that is the paid Voice changer. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "deep-voice",
    title: "Deep voice maker",
    keywords: [
      "deep voice",
      "deeper voice",
      "movie trailer voice",
      "villain voice",
      "anonymous voice",
      "voice disguise",
      "bass voice",
    ],
    answer:
      "The Deep voice maker panel on the Studio Sound page (/enhance, under Robot voice maker; also its own page at /tools/deep-voice) makes a movie-trailer deep voice, free and entirely in your browser — nothing leaves your device until you tap Save. Pitch down up to 12 semitones, bass shelf weight, saturation glue, an optional octave-down layer, and a bandpass narrowing. Presets: Movie trailer, Deep narrator, Villain, and Anonymous. A/B original vs render, download WAV/MP3, save labelled like 'Deep voice · Movie trailer', or send to Timeline. Honest limits: formants shift with pitch (no true formant preservation), extreme settings turn unintelligible, and Anonymous is a disguise effect, not identity protection — voice recognition may still match you. For re-voicing as another person, that is the paid Voice changer; a plain pitch shift without the weight is the Pitch shifter. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "chipmunk-voice",
    title: "Chipmunk voice maker",
    keywords: [
      "chipmunk voice",
      "chipmunk effect",
      "cartoon voice",
      "fairy voice",
      "squeaky voice",
      "helium voice",
      "high pitched voice",
    ],
    answer:
      "The Chipmunk voice maker panel on the Studio Sound page (/enhance, under Deep voice maker; also its own page at /tools/chipmunk-voice) makes the classic squeaky chipmunk voice, free and entirely in your browser — nothing leaves your device until you tap Save. Pitch up to 12 semitones with a brightness shelf, or flip on speed-up varispeed so pitch and tempo rise together and the clip gets shorter. Presets: Chipmunk, Cartoon, Fairy, and Nightcore-ish (an approximation of the genre edit). A/B original vs render, download WAV/MP3, save labelled like 'Chipmunk · Cartoon', or send to Timeline. Honest limits: formants shift up with pitch (no true formant preservation), so extreme settings squeak and can turn unintelligible. For a plain pitch shift without the character, that is the Pitch shifter; the deep counterpart is the Deep voice maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "echo-delay",
    title: "Echo & delay maker",
    keywords: [
      "echo effect",
      "delay effect",
      "ping pong delay",
      "dub echo",
      "dotted eighth delay",
      "bpm delay",
      "echo maker",
    ],
    answer:
      "The Echo & delay maker panel on the Studio Sound page (/enhance, under Chipmunk voice maker; also its own page at /tools/echo-delay) is the dedicated feedback delay, free and entirely in your browser — nothing leaves your device until you tap Save. Time in milliseconds or synced to BPM (quarter, dotted eighth, eighth, sixteenth), feedback for how many repeats, mix, darkening so each repeat loses top end, and ping-pong so echoes bounce left-right-left (mono renders stereo out, dry centre). Presets: Slapback, Dotted eighth, Dub echo, and Canyon (dedicated short bounce is the Slapback delay maker). The render extends past the clip end for the tail, capped at 10 seconds. A/B original vs render, download WAV/MP3, save labelled like 'Echo · Dub echo', or send to Timeline. Honest limits: classic feedback delay, not a modelled tape machine or a real space, and high feedback on dense audio turns to wash. Quick preset echoes also live in the Effects rack, and ordinary reverb is the Reverb maker; a single thickening bounce with no repeats is the Vocal doubler. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "reverb-maker",
    title: "Reverb maker",
    keywords: [
      "add reverb",
      "reverb effect",
      "reverb maker",
      "cathedral reverb",
      "hall reverb",
      "room reverb",
      "plate reverb",
      "spring reverb",
      "convolution reverb",
    ],
    answer:
      "The Reverb maker panel on the Studio Sound page (/enhance, under Echo & delay maker; also its own page at /tools/reverb-maker) is the dedicated convolution reverb, free and entirely in your browser — nothing leaves your device until you tap Save. Space presets: Small room, Hall, Cathedral, Plate-ish and Spring-ish (approximations, labelled as such), with decay, pre-delay so words stay clear of the wash, damping for a darker tail, mix and stereo width (mono renders stereo out, dry centre). The render extends past the clip end for the tail. A/B original vs render, download WAV/MP3, save labelled like 'Reverb · Hall', or send to Timeline. Honest limits: the impulses are generated, not recordings of real spaces, so it is a smooth wash rather than a recognisable room. Reverb that swells INTO each sound is the Reverse swell maker; slowed-down genre reverb is Slowed + reverb; quick preset spaces also live in the Effects rack. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "chorus-maker",
    title: "Chorus maker",
    keywords: [
      "chorus effect",
      "chorus maker",
      "add chorus",
      "ensemble effect",
      "detune widen",
      "80s chorus",
      "shimmer effect",
    ],
    answer:
      "The Chorus maker panel on the Studio Sound page (/enhance, under Reverb maker; also its own page at /tools/chorus-maker) is modulated-delay chorus, free and entirely in your browser — nothing leaves your device until you tap Save. Up to four copies drift slowly in and out of tune against the dry sound (mono renders stereo out), with rate, depth, voices, mix and light feedback. Presets: Gentle chorus, 80s chorus, Ensemble (four voices), and Detune widen (very slow and shallow, size without wobble). A/B original vs render, download WAV/MP3, save labelled like 'Chorus · Ensemble', or send to Timeline. It differs from the Vocal doubler, which is one fixed-offset copy — chorus keeps moving, and that movement is the shimmer. Honest limits: classic modulated delay, not modelled hardware, and deep or fast settings smear speech. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "phaser-flanger",
    title: "Phaser & flanger maker",
    keywords: [
      "phaser effect",
      "flanger effect",
      "jet flanger",
      "funk phaser",
      "add phaser",
      "add flanger",
      "phase shifter",
    ],
    answer:
      "The Phaser & flanger maker panel on the Studio Sound page (/enhance, under Chorus maker; also its own page at /tools/phaser-flanger) holds both sweeping-notch classics, free and entirely in your browser — nothing leaves your device until you tap Save. Flanger mode mixes a very short modulated delay (0.1–10 ms) with the dry sound so a comb of notches sweeps through it; with feedback that is the jet-plane whoosh. Phaser mode runs 4, 6 or 8 allpass stages so a few notches glide instead — subtler and chewier. Presets: Jet flanger, Slow phaser, Funk phaser, and Underwater, with rate, depth, feedback and mix to tune (50% mix gives the deepest notches; mono renders stereo out). A/B original vs render, download WAV/MP3, save labelled like 'Phaser/Flanger · Jet flanger', or send to Timeline. Honest limits: classic DSP, not modelled hardware, and high feedback can whistle on steady tones. Chorus is the neighbouring shimmer effect; echo and reverb have their own makers. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "tremolo-autopan",
    title: "Tremolo & auto-pan maker",
    keywords: [
      "tremolo effect",
      "tremolo maker",
      "add tremolo",
      "auto pan",
      "autopan",
      "surf tremolo",
      "chopper effect",
      "volume pulse",
    ],
    answer:
      "The Tremolo & auto-pan maker panel on the Studio Sound page (/enhance, under Phaser & flanger maker; also its own page at /tools/tremolo-autopan) runs one LFO two ways, free and entirely in your browser — nothing leaves your device until you tap Save. Tremolo mode pulses the volume up and down; auto-pan mode swings the sound left and right across the stereo field (mono renders stereo out); Both does the two at once. Rate in Hz or BPM-synced at quarter, eighth or sixteenth notes, sine, triangle or soft-square LFO, depth, and a left/right phase offset so stereo tremolo can alternate sides. Presets: Gentle tremolo, Surf tremolo, Chopper (sixteenths at 120 BPM) and Wide auto-pan. A/B original vs render, download WAV/MP3, save labelled like 'Tremolo · Surf tremolo', or send to Timeline. Honest limits: classic modulation, not modelled hardware; deep fast settings chop speech up, and auto-pan needs stereo playback. Sound circling your head is the 8D audio maker; a fixed pan or static width is Stereo tools. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "distortion-maker",
    title: "Distortion & overdrive maker",
    keywords: [
      "distortion effect",
      "overdrive effect",
      "add distortion",
      "fuzz effect",
      "bit crush",
      "waveshaper",
      "grit effect",
    ],
    answer:
      "The Distortion & overdrive maker panel on the Studio Sound page (/enhance, under Tremolo & auto-pan maker; also its own page at /tools/distortion-maker) adds waveshaper grit on purpose, free and entirely in your browser — nothing leaves your device until you tap Save. Presets: Warm overdrive (soft clipping, harmonic body), Tube-ish (asymmetric shaping, even harmonics), Fuzz (hard clipping toward a square wave), and Bit-crush-ish (quantization plus sample-rate reduction for retro digital crunch). Drive, tone and mix sliders, with bit depth and sample-rate reduction on the crush side; drive 0 is the original unchanged. A/B original vs render, download WAV/MP3, save labelled like 'Distortion · Fuzz', or send to Timeline. Honest limits: classic DSP, not modelled amps, tubes or pedals — preset names are approximations, and heavy drive wrecks speech intelligibility. Subtle warmth is the Saturation & warmth neighbour; a robot voice is its own maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "wah-maker",
    title: "Wah & auto-wah maker",
    keywords: [
      "wah effect",
      "auto wah",
      "autowah",
      "wah pedal",
      "envelope filter",
      "funk wah",
      "talk box",
      "telephone voice",
    ],
    answer:
      "The Wah & auto-wah maker panel on the Studio Sound page (/enhance, under Distortion & overdrive maker; also its own page at /tools/wah-maker) sweeps a resonant bandpass like a wah pedal, free and entirely in your browser — nothing leaves your device until you tap Save. Presets: Funky auto-wah (envelope follower — loud notes kick the filter open), Slow sweep (LFO drift), Talk-box-ish (high-resonance vowel-ish honk), and Telephone-ish (parked narrow midrange). Position, depth, sensitivity or rate, resonance and mix sliders; mix 0 is the original unchanged. A/B original vs render, download WAV/MP3, save labelled like 'Wah · Funky auto-wah', or send to Timeline. Honest limits: classic DSP, not a modelled pedal, and Talk-box-ish is a filter approximation — not a vocoder or a real talk box. A robot voice is its own maker; phaser/flanger sweep notches instead. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "ring-modulator",
    title: "Ring modulator maker",
    keywords: [
      "ring modulator",
      "ring modulation",
      "ring mod",
      "dalek voice",
      "metallic effect",
      "bell effect",
    ],
    answer:
      "The Ring modulator maker panel on the Studio Sound page (/enhance, under Wah & auto-wah maker; also its own page at /tools/ring-modulator) multiplies your audio by a carrier oscillator, free and entirely in your browser — nothing leaves your device until you tap Save. Presets: Dalek-ish (30 Hz sine, the famous sci-fi recipe), Robot bell (triangle carrier clang), Metallic (high carrier steel sheen), and Tremolo-ish low (a few Hz pulsing). Sine or triangle carrier, log frequency slider 1-2000 Hz, and mix; mix 0 is the original unchanged. A/B original vs render, download WAV/MP3, save labelled like 'Ring mod · Dalek-ish', or send to Timeline. Honest limits: classic DSP — Dalek-ish is a labelled approximation, not the BBC effect, and inharmonic sidebands hurt speech intelligibility at high mix, so blend dry back in if words disappear. A finished robot voice (bandpass, grit and drive included) is its own maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "frequency-shifter",
    title: "Frequency shifter maker",
    keywords: [
      "frequency shifter",
      "frequency shift",
      "freq shift",
      "barbershop phaser",
      "alien voice",
      "single sideband",
    ],
    answer:
      "The Frequency shifter maker panel on the Studio Sound page (/enhance, under Ring modulator maker; also its own page at /tools/frequency-shifter) moves every frequency in your audio up or down by the same number of hertz — single-sideband shifting, free and entirely in your browser, nothing leaves your device until you tap Save. Presets: Subtle detune-ish (+6 Hz beating), Barbershop phaser-ish (+18 Hz one-way swirl, no LFO), Alien (+120 Hz inharmonic slide), and Deep shift (-250 Hz rumble). Shift slider -500 to +500 Hz and mix; shift 0 or mix 0 is the original unchanged. A/B original vs render, download WAV/MP3, save labelled like 'Freq shift · Alien', or send to Timeline. Honest limits: this is not pitch shifting — harmonics stop being harmonics, so voices turn alien rather than higher or lower; for a clean higher/lower voice use the Pitch shifter, and for carrier sidebands use the Ring modulator maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "vibrato-maker",
    title: "Vibrato maker",
    keywords: [
      "vibrato",
      "vibrato effect",
      "pitch wobble",
      "leslie effect",
      "seasick effect",
      "warped tape",
    ],
    answer:
      "The Vibrato maker panel on the Studio Sound page (/enhance, under Frequency shifter maker; also its own page at /tools/vibrato-maker) wobbles pitch up and down through a modulated delay line, free and entirely in your browser — nothing leaves your device until you tap Save. Presets: Gentle vocal (5 Hz, ±25 cents, fully wet true vibrato), Wide chorus-vibrato (slow drift at half mix), Seasick (slow, deep warped-tape sway), and Leslie-ish (fast triangle wobble). Rate 0.1-12 Hz, depth up to ±200 cents, sine or triangle LFO, and mix; depth 0 or mix 0 is the original unchanged. A/B original vs render, download WAV/MP3, save labelled like 'Vibrato · Gentle vocal', or send to Timeline. Honest limits: classic modulated delay, not a modelled Leslie (no rotating speaker or stereo swirl) and not a real singer's vibrato — deep, slow settings go seasick on speech; multi-voice shimmer is the Chorus maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "slapback-delay",
    title: "Slapback delay maker",
    keywords: [
      "slapback",
      "slapback delay",
      "slapback echo",
      "rockabilly echo",
      "elvis echo",
      "short echo",
    ],
    answer:
      "The Slapback delay maker panel on the Studio Sound page (/enhance, under Vibrato maker; also its own page at /tools/slapback-delay) adds one short echo that bounces straight back, free and entirely in your browser — nothing leaves your device until you tap Save. Presets: Rockabilly (120 ms classic slap), Elvis-ish (90 ms bright Sun Studio-style approximation), Thickener (45 ms, no feedback, fattens invisibly), and Dub slap (210 ms dark trailing repeats). Echo time 30-250 ms, feedback to 60%, tone darkens each repeat, mix against the full dry signal; choose extend-for-tail so repeats ring out or same-length to cut them; mix 0 is the original unchanged. A/B original vs render, download WAV/MP3, save labelled like 'Slapback · Rockabilly', or send to Timeline. Honest limits: classic feedback delay line, not a modelled tape machine or studio room; long BPM-synced repeats and ping-pong are the Echo & delay maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "spring-reverb",
    title: "Spring reverb maker",
    keywords: [
      "spring reverb",
      "spring tank",
      "surf reverb",
      "surf drip",
      "drip reverb",
      "amp reverb",
    ],
    answer:
      "The Spring reverb maker panel on the Studio Sound page (/enhance, under Slapback delay maker; also its own page at /tools/spring-reverb) adds the splashy, chirpy spring-tank sound of surf guitar and combo amps, free and entirely in your browser — nothing leaves your device until you tap Save. Presets: Surf drip (long, bright, drippy), Amp tank-ish (shorter, darker, tucked under), Dub spring (long dark splashes for throws), and Subtle room-spring (gentle reflective sheen). Decay, drip (the chirpy splash on attacks), tone and mix against the full dry signal; choose extend-for-tail so the tank rings out or same-length to cut it; mix 0 is the original unchanged. A/B original vs render, download WAV/MP3, save labelled like 'Spring · Surf drip', or send to Timeline. Honest limits: classic allpass approximation, not a modelled spring tank or amp — natural rooms, halls and cathedrals are the Reverb maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "plate-reverb",
    title: "Plate reverb maker",
    keywords: [
      "plate reverb",
      "vocal plate",
      "snare plate",
      "studio plate",
      "emt plate",
      "ambient wash",
    ],
    answer:
      "The Plate reverb maker panel on the Studio Sound page (/enhance, under Spring reverb maker; also its own page at /tools/plate-reverb) adds the dense, bright studio-plate wash behind classic vocals and snares, free and entirely in your browser — nothing leaves your device until you tap Save. Presets: Vocal plate (bright, tucked behind the voice), Snare plate (short and snappy), Vintage dark plate (longer, darker, further back), and Ambient wash (very long and washy). Decay, pre-delay so words stay clear of the wash, tone and mix against the full dry signal; choose extend-for-tail so the plate rings out or same-length to cut it; mix 0 is the original unchanged. A/B original vs render, download WAV/MP3, save labelled like 'Plate · Vocal plate', or send to Timeline. Honest limits: classic figure-eight tank approximation, not a modelled plate or studio hardware — natural rooms and halls are the Reverb maker, splashy drip is the Spring reverb maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "gated-reverb",
    title: "Gated reverb maker",
    keywords: [
      "gated reverb",
      "gate reverb",
      "80s snare",
      "gated snare",
      "nonlinear reverb",
    ],
    answer:
      "The Gated reverb maker panel on the Studio Sound page (/enhance, under Plate reverb maker; also its own page at /tools/gated-reverb) adds the 80s gated burst — dense reverb chopped off by a noise gate instead of fading — free and entirely in your browser, nothing leaves your device until you tap Save. Presets: 80s snare (classic drum burst), Phil-ish (longer, brighter labelled flavour approximation, no artist claim), Vocal gate (phrases end clean), and Short room gate (tight thickening). Gate time, hold, release, tone and mix against the full dry signal; mix 0 is the original unchanged. A/B, download WAV/MP3, save labelled like 'Gated · 80s snare', or send to Timeline. Honest limits: classic DSP approximation, gate is level-triggered so quiet hits may not open it — natural fading tails are the Reverb or Plate maker. Signed out you can render and download; saving needs sign-in.",
    actions: ["/enhance", "/library", "/timeline"],
  },
  {
    id: "privacy-terms",
    title: "Privacy policy and terms",
    keywords: [
      "privacy policy",
      "privacy",
      "terms of use",
      "terms of service",
      "delete my account",
      "delete my data",
      "who processes",
      "my information",
      "personal information",
    ],
    answer:
      "The Privacy Policy (/privacy) and Terms of Use (/terms) are linked in the footer of every page, in plain language. Short version: Vocalis is run by Verolane Digital Solutions (Canada); your scripts, recordings and saved media are private to your account; free Studio Sound tools run in your browser and upload nothing until you save or generate. Processors are Stripe (payments — Vocalis never sees your full card number), ElevenLabs (premium/copied voices), Google Gemini (stock voices, translation, images), fal.ai (images and video), Anthropic Claude (writing help and my signed-in answers), and Lovable/Supabase (hosting, sign-in, storage). Delete individual items in My Library, delete a copied voice in My Voices (that also removes it from ElevenLabs), or email support@verolane.ca from your sign-in address to delete your account and its content. Creator is CA$39/month + tax through Stripe, cancel anytime effective at the end of the paid period; failed generations refund their credits automatically.",
    actions: ["/privacy", "/terms"],
  },
  {
    id: "support-contact",
    title: "Contact support",
    keywords: [
      "contact support",
      "support email",
      "email support",
      "report a bug",
      "report bug",
      "talk to a human",
      "talk to someone",
      "customer support",
      "get help from a person",
      "feature request",
      "billing question",
    ],
    answer:
      "You can reach Vocalis support on the Support page (/support — also linked as 'Support' in the footer of every page). Fill in the short form — topic (bug, tool not working, account & billing, feature request, other), the page or tool, and what happened — and it opens your own email app with the message ready to send to support@verolane.ca; nothing is submitted to a server, and there's a copy-message fallback if you have no email app set up. You can also just email support@verolane.ca directly with 'Vocalis support' in the subject. Support is run by Maren at Verolane Digital Solutions, a person reads every message, and we aim to reply within a couple of business days. For a bug, include the tool/page, what happened vs what you expected, and your browser/device; for account or billing, include the email you sign in with. Never send your password or payment card details — support will never ask for them. Many how-to questions I can answer right here, free and instantly.",
    actions: ["/support"],
  },
  {
    id: "vera-help",
    title: "About Vera",
    keywords: ["vera", "who are you", "help agent", "assistant", "chatbot", "ask vera", "co-editor", "co editor", "right panel", "side panel", "new chat", "chat history", "what can i help you with"],
    answer:
      "I'm Vera, the agent built into Vocalis. I know every studio, the credit costs, the trial/Creator limits and the common failure states. I can also DO work: say 'make my podcast intro', 'write an ad for my shop' or 'set up a two-host dialogue' and I'll show a plan card with the exact credit estimate — nothing spends until you tap Approve & do it. Approved plans can write and save a script, generate short stock-voice speech (up to 2,000 characters) into My Library, cast a dialogue, or open a studio prefilled. In editor surfaces (Recording Editor, Timeline, Voice, Multi-voice, Video, Batch, Dubbing, Studio Sound, Voice changer) I dock as a persistent right-side co-editor panel — use New chat (+) and Chat history at the top of my panel; threads live in this browser session only. On the homepage, the 'What can I help you with?' prompt and outcome chips (Clean up recording, Rough cut, Create clips, Translate & dub, Script to episode) feed the same action mode, and Upload recording loads your file into Studio Sound's free tools on this device. My co-editor tools add Improve this episode (paste a transcript, I scan locally and propose selectable fixes with exact estimates), slash skills (type / — Add chapters, Create clips, Draft show notes, Clean up, Dub, plus your own saved skills), @ context mentions (chapters with timestamps, media, voices, brand kit), and an AI Tools catalogue grouped Sound good / Repurpose / Publish / Write with intensity, exact estimate and balance. Asking me is always free, even signed out. I only use text you give me in this panel, and only for actions you approve — I don't read your saved scripts or projects.",
    actions: ["/voice", "/pricing"],
  },
];

export type VeraPlan = {
  id: string;
  title: string;
  keywords: string[];
  steps: string[];
  actions: VeraRoute[];
};

/** Goal → ordered workflow plans, using only tools that exist. */
export const VERA_PLANS: VeraPlan[] = [
  {
    id: "podcast",
    title: "Make a podcast episode",
    keywords: ["make a podcast", "podcast episode", "podcast", "episode", "interview show"],
    steps: [
      "Record in the Editor (screen/camera/mic) or upload your recording (up to 25 MB) — it transcribes with speakers labelled.",
      "AI filler cleanup: review timestamped fillers/retakes, toggle categories, A/B preview, apply. Free and undoable.",
      "Edit like text: cut mistakes on the transcript; patch any wrong word by re-speaking it in your saved or a stock voice.",
      "Optional: Social clips → Suggest moments → export captioned clips to promote the episode.",
      "Final assembly in Timeline Studio: add a free built-in music bed (ducked under voice), a whoosh into the intro, and captions on tracks.",
      "Export/save the finished episode to My Library; download MP3/WAV and .srt/.vtt captions where offered.",
    ],
    actions: ["/editor", "/timeline", "/library"],
  },
  {
    id: "audiobook",
    title: "Narrate an audiobook or long script",
    keywords: ["audiobook", "long narration", "book narration", "long script", "chapter"],
    steps: [
      "Batch Studio: paste the whole book or import .txt/.md — 'Chapter 1:' headings split into chapters automatically.",
      "Pick one voice for the batch or per chapter: stock (4 credits/1,000 chars), premium or your copied voice (12/1,000); emotion tags direct delivery free.",
      "Check the exact estimate (credits, premium characters, duration) — over-budget batches are blocked with a trim option, never partial-spent.",
      "Add names/places to Pronunciations once so every chapter says them right, then Approve & generate; keep the tab open while the queue runs.",
      "Download the numbered zip, one combined MP3 + chapters.txt, or send the chapters to Timeline; every chapter also lands in My Library.",
    ],
    actions: ["/batch", "/pronunciation", "/library"],
  },
  {
    id: "product-ad-plan",
    title: "Make a product video ad",
    keywords: ["video ad", "product ad", "advertise", "sell my product", "commercial for"],
    steps: [
      "Product Ad: paste the product link (page read is free) or type the details and add photos.",
      "Set length (15/30/60s), tone, voice and price badge; the ad script costs 2 credits.",
      "Edit scenes — narration, picture, AI lifestyle shot or your photo — and preview.",
      "Export ad: 9:16 vertical, karaoke captions, brand kit and AI label; download + .srt captions.",
    ],
    actions: ["/ad", "/brand"],
  },
  {
    id: "narrated-video",
    title: "Make a narrated video",
    keywords: ["narrated video", "youtube video", "explainer video", "video from script"],
    steps: [
      "Video Studio: paste the script, describe the visual style, pick a voice.",
      "Scene planning (2 credits) splits it into scenes; edit narration/picture per scene.",
      "Make all scenes (images 20 credits each + narration at speech rate); draft autosaves as you go.",
      "Choose format (16:9 YouTube, 9:16 Shorts/Reels, 1:1 square), captions, brand, AI label.",
      "Export video — free — it downloads and saves to My Library; send a client review link if needed.",
      "Optional: finish in Timeline Studio — add B-roll, music ducked under narration, and caption clips on tracks, then export.",
    ],
    actions: ["/video", "/timeline", "/library"],
  },
  {
    id: "dub-video",
    title: "Dub a video or recording",
    keywords: [
      "dub a video",
      "dub my",
      "translate my video",
      "other language version",
      "localize",
      "localise",
    ],
    steps: [
      "Open the Dubbing studio: upload/record/pick the clip (or paste a transcript to skip transcription), approve transcription, review the translation segment by segment, then approve revoicing — exact estimate per stage.",
      "Pick your copied voice to keep your identity; stock/premium voices speak all 10 languages but sound like themselves. No lip-sync; segment timing is approximate.",
      "A/B original vs dub, save labelled AI-generated, download SRT/VTT, or send to Timeline with translated captions. Translation is 1 credit per 2,000 characters plus normal speech cost.",
    ],
    actions: ["/dubbing", "/timeline"],
  },
  {
    id: "talking-presenter",
    title: "Make a talking presenter video",
    keywords: [
      "talking presenter",
      "presenter video",
      "avatar video",
      "face video",
      "spokesperson",
    ],
    steps: [
      "Talking Avatar: choose an animated face or upload a photo portrait (stylized, never photorealistic).",
      "Set video size, paste the script, pick a voice (stock or your copied voice).",
      "Generate — mouth shapes sync to word timings, expressions/gestures are automatic; scrub the preview.",
      "Export and download the video; add brand/AI label options where offered.",
    ],
    actions: ["/avatar", "/voices"],
  },
  {
    id: "dialogue-scene",
    title: "Make a multi-voice scene",
    keywords: [
      "dialogue scene",
      "two characters",
      "conversation scene",
      "radio drama",
      "characters talking",
    ],
    steps: [
      "Multi-voice: write lines with a speaker per line.",
      "Cast a distinct voice per speaker; set emotion and pace per line.",
      "Re-voice single lines until each lands; then download the mixed MP3/WAV.",
      "Download .srt/.vtt captions for video platforms.",
    ],
    actions: ["/dialogue"],
  },
  {
    id: "own-voice-everywhere",
    title: "Use your own voice everywhere",
    keywords: [
      "my own voice everywhere",
      "clone my voice and",
      "voice clone setup",
      "copy my voice first",
    ],
    steps: [
      "My Voices: Add a voice — name it, record/upload a clear sample, record the spoken consent sentence (Creator plan; 50 credits).",
      "Pronunciations: teach names/brand words once; they apply to your cloned speech too.",
      "Voice/Video/Avatar/Dialogue/Editor: choose your saved voice wherever a voice picker appears (12 credits/1,000 chars, premium cap applies).",
      "Save favourite delivery settings as a voice preset for repeatable results.",
    ],
    actions: ["/voices", "/pronunciation", "/voice"],
  },
];

const STOP = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "to",
  "of",
  "in",
  "on",
  "for",
  "with",
  "how",
  "do",
  "does",
  "i",
  "my",
  "me",
  "is",
  "it",
  "can",
  "what",
  "why",
  "when",
  "where",
  "please",
  "want",
  "need",
]);

export function normalizeQuery(q: string): string {
  return q
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Light stemming so "captions/captioning", "voices/voice" match alike. */
export function stemWord(w: string): string {
  return w
    .replace(/'s$/, "")
    .replace(/(ing|edly|ed|es|s)$/, (m) => (w.length - m.length >= 3 ? "" : m));
}

/** Slang / synonym cues mapped to the words the knowledge base uses. */
const SYNONYMS: Record<string, string[]> = {
  cheap: ["cost", "credits"],
  cheaper: ["cost", "credits"],
  expensive: ["cost", "credits"],
  pricey: ["cost", "credits"],
  costly: ["cost", "credits"],
  subtitle: ["captions"],
  subtitles: ["captions"],
  narrator: ["narrate", "voiceover"],
  narration: ["narrate"],
  cloning: ["clone"],
  broke: ["failed"],
  broken: ["failed"],
  error: ["failed"],
  errors: ["failed"],
  stuck: ["failed"],
  crashed: ["failed"],
  beginner: ["getting started", "first project"],
  newbie: ["getting started", "first project"],
  ads: ["ad"],
  commercial: ["video ad"],
  sell: ["product ad"],
  clean: ["cleanup"],
  cleaner: ["cleanup"],
  cleanest: ["cleanup"],
  noisy: ["noise", "cleanup"],
  robot: ["sound natural"],
  robotic: ["sound natural"],
  monotone: ["delivery", "tone"],
  boring: ["delivery", "tone"],
  mispronounces: ["pronunciations"],
  mispronounced: ["pronunciations"],
};

function expandQuery(query: string): string {
  const norm = normalizeQuery(query);
  const extra: string[] = [];
  for (const token of norm.split(" ")) {
    const syn = SYNONYMS[token] ?? SYNONYMS[stemWord(token)];
    if (syn) extra.push(...syn);
  }
  return extra.length ? `${norm} ${extra.join(" ")}` : norm;
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length]!;
}

/** Typo tolerance: "captins", "voiseover", "podcst" still find their topic. */
function fuzzyTokenMatch(token: string, keyword: string): boolean {
  if (token.length < 5 || keyword.length < 5) return false;
  // Adjacent-letter transposition ("credtis") is one typo, not two edits.
  if (token.length === keyword.length) {
    for (let i = 0; i < token.length - 1; i++) {
      if (token.slice(0, i) + token[i + 1] + token[i] + token.slice(i + 2) === keyword) return true;
    }
  }
  const allowed = keyword.length >= 8 ? 2 : 1;
  return editDistance(token, keyword) <= allowed;
}

function scoreText(query: string, keywords: string[], title: string): number {
  const expanded = expandQuery(query);
  const norm = ` ${expanded} `;
  const tokens = expanded.split(" ").filter(Boolean);
  const stems = new Set(tokens.map(stemWord));
  let score = 0;
  for (const kw of keywords) {
    const k = normalizeQuery(kw);
    if (!k) continue;
    if (k.includes(" ")) {
      if (norm.includes(k)) score += 5 + k.split(" ").length;
      else {
        const meaningful = k.split(" ").filter((w) => !STOP.has(w));
        if (meaningful.length && meaningful.every((w) => stems.has(stemWord(w)))) score += 4;
      }
    } else if (norm.includes(` ${k} `)) {
      score += 3;
    } else if (stems.has(stemWord(k))) {
      score += 2.5;
    } else if (tokens.some((t) => fuzzyTokenMatch(t, k))) {
      score += 4;
    }
  }
  const titleWords = normalizeQuery(title)
    .split(" ")
    .filter((w) => w.length > 2 && !STOP.has(w));
  for (const w of titleWords)
    if (
      norm.includes(` ${w} `) ||
      stems.has(stemWord(w)) ||
      tokens.some((t) => fuzzyTokenMatch(t, w))
    )
      score += 1;
  return score;
}

export type VeraMatch = { topic: VeraTopic; score: number };

export function searchKnowledge(query: string, pathname = "/", limit = 4): VeraMatch[] {
  const page = pageForPath(pathname);
  return VERA_TOPICS.map((topic) => {
    let score = scoreText(query, topic.keywords, topic.title);
    if (topic.actions.includes(page.route)) score += 0.5;
    return { topic, score };
  })
    .filter((m) => m.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function matchPlan(query: string): { plan: VeraPlan; score: number } | null {
  let best: { plan: VeraPlan; score: number } | null = null;
  for (const plan of VERA_PLANS) {
    const score = scoreText(query, plan.keywords, plan.title);
    if (!best || score > best.score) best = { plan, score };
  }
  return best && best.score >= 4 ? best : null;
}

export function planAnswer(plan: VeraPlan): string {
  const lines = plan.steps.map((s, i) => `${i + 1}. ${s}`);
  return `${plan.title} — here's the workflow:\n${lines.join("\n")}`;
}

export type VeraInstant = {
  text: string;
  actions: VeraAction[];
  topicId: string | null;
  planId: string | null;
  confident: boolean;
  /** Tappable clarifying replies when the cue is genuinely ambiguous. */
  chips: string[];
};

function topicById(id: string): VeraTopic {
  return VERA_TOPICS.find((t) => t.id === id) ?? VERA_TOPICS[0]!;
}

function topicInstant(topic: VeraTopic, confident = true, prefix = ""): VeraInstant {
  return {
    text: prefix ? `${prefix}\n\n${topic.answer}` : topic.answer,
    actions: topic.actions.map(veraAction),
    topicId: topic.id,
    planId: null,
    confident,
    chips: [],
  };
}

function clarifyInstant(text: string, chips: string[]): VeraInstant {
  return { text, actions: [], topicId: null, planId: null, confident: true, chips };
}

const COST_SAVING_TEXT = `Cheapest way to work in Vocalis:\n1. Stock voices cost 4 credits per 1,000 characters; your copied voice and premium voices cost more (your-voice speech 12/1,000) and count toward the premium cap.\n2. Preview the first line free (up to ${FREE_PREVIEW_CHARS} characters, ${FREE_PREVIEWS_PER_DAY} a day) before generating anything full-length.\n3. Fix one line at a time with line takes / re-voicing a single dialogue line — you only pay for that line.\n4. Cleanup, export, saving to My Library and asking me are free.\nUsage & credits shows exactly where credits went.`;

const TROUBLE_CHIPS = [
  "Generation failed — what do I do?",
  "I hear no sound when I play a clip",
  "I can't sign in",
  "My upload or product link failed",
];

/**
 * Deterministic instant answer. Confident matches (a workflow plan or a
 * strong topic hit) answer fully with no AI spend. Weak matches return the
 * best topic as a starting point but are marked not confident so the UI can
 * offer the signed-in AI path / sign-in prompt.
 */
export function instantAnswer(
  query: string,
  pathname = "/",
  history: VeraHistoryItem[] = [],
): VeraInstant | null {
  const q = query.trim();
  if (!q) return null;
  const norm = normalizeQuery(q);
  const page = pageForPath(pathname);
  const lastUser = [...history].reverse().find((h) => h.role === "user")?.content ?? "";
  const priorPlan = lastUser ? matchPlan(lastUser) : null;

  // Exact topic-title taps (clarifying chips) resolve deterministically.
  const titled = VERA_TOPICS.find((t) => normalizeQuery(t.title) === norm);
  if (titled) return topicInstant(titled);

  // --- Follow-up cues resolved against the conversation ---
  const isFollowUp =
    /^(and|what about|how about|ok|okay|yes|yeah|sure)\b/.test(norm) || norm.split(" ").length <= 3;
  if (history.length && isFollowUp) {
    if (/\b(cheap|cheaper|cost|price|expensive)\b/.test(norm)) {
      return {
        text: priorPlan
          ? `For that ${priorPlan.plan.title.toLowerCase()} workflow, here's how to keep it cheap:\n\n${COST_SAVING_TEXT}`
          : COST_SAVING_TEXT,
        actions: [veraAction("/usage"), veraAction("/pricing")],
        topicId: "credits",
        planId: priorPlan?.plan.id ?? null,
        confident: true,
        chips: [],
      };
    }
    if (/\b(caption|captions|subtitle|subtitles|srt|vtt)\b/.test(norm)) {
      return topicInstant(
        topicById("export-captions"),
        true,
        priorPlan ? `Captions for that workflow:` : "",
      );
    }
    if (lastUser && norm.split(" ").length <= 4) {
      // "and video?", "shorter?", "with my voice?" — search prior goal + cue.
      const combined = instantAnswer(`${lastUser} ${q}`, pathname, []);
      if (combined?.confident) return combined;
    }
  }

  // --- Vague intent cues ---
  if (/\b(too expensive|cheaper|save credits|lower the cost|costs too much|pricey)\b/.test(norm)) {
    return {
      text: COST_SAVING_TEXT,
      actions: [veraAction("/usage"), veraAction("/pricing")],
      topicId: "credits",
      planId: null,
      confident: true,
      chips: [],
    };
  }
  if (
    /\b(sound better|sounds bad|sound bad|make it better|improve the sound|fix the sound)\b/.test(
      norm,
    )
  ) {
    if (page.route === "/editor") return topicInstant(topicById("cleanup"));
    if (["/voice", "/dialogue", "/avatar", "/video"].includes(page.route))
      return topicInstant(topicById("creative-direction"));
    return clarifyInstant("Happy to help it sound better — which one do you mean?", [
      "Make my recording sound cleaner",
      "Make the voice delivery sound more natural",
      "Help me pick a better voice",
    ]);
  }
  if (
    /\b(how do i start|where do i start|where to start|im new|i am new|just starting|get started)\b/.test(
      norm,
    ) &&
    !matchPlan(q)
  ) {
    return topicInstant(topicById("first-project"));
  }
  // Emotion-tag cues: "make it whisper the last line", "add a pause".
  if (
    /\b(whisper|whispers|excited|calm|serious|cheerful|sad|angry|pause)\b/.test(norm) &&
    /\b(make|add|put|use|tag|last line|first line|ending|beginning)\b/.test(norm)
  ) {
    return topicInstant(topicById("emotion-tags"));
  }
  // Privacy/terms cues — before support, so "delete my account" and
  // "privacy policy" get the policy answer with both page links.
  if (
    /\b(privacy( policy)?|terms of (use|service)|delete my (account|data|information)|who processes|personal information|my data)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("privacy-terms"));
  }
  // Dubbing cost cues — before support, so "what does a 10-minute
  // French dub cost and are failures refunded" gets the exact stage
  // maths from costs.ts plus the refund policy, not contact-support.
  if (
    /\b(dub|dubbing|dubbed)\b/.test(norm) &&
    /\b(cost|costs|price|pricing|credits|how much|refund|refunded|charge|charged)\b/.test(norm)
  ) {
    const minutes = dubMinutesAsked(norm) ?? 1;
    const language =
      Object.entries(DUB_LANGUAGES_ASKED).find(([word]) =>
        new RegExp(`\\b${word}\\b`).test(norm),
      )?.[1] ?? "";
    return {
      text: dubCostAnswer(minutes, language),
      actions: [veraAction("/dubbing"), veraAction("/usage")],
      topicId: "dubbing",
      planId: null,
      confident: true,
      chips: [],
    };
  }
  // Failure-refund cues without a dub: policy answer, not support.
  if (
    /\b(failures?|generation|provider|attempts?)\b[^.?!]{0,40}\b(refund|refunded|charged)\b/.test(
      norm,
    ) ||
    /\b(refund|refunded)\b[^.?!]{0,40}\b(failures?|generation|provider|attempts?)\b/.test(norm)
  ) {
    return topicInstant(topicById("generation-failed"));
  }
  // Support cues: "contact support", "report a bug", "talk to a
  // human" — explicit human-contact intent only, so tool questions
  // ("the wind remover is broken, how do I...") still route to tools.
  // Bare "refund" is NOT a support cue (see above); only money-back
  // requests for a purchase/subscription/pack are.
  if (
    /\b(contact (support|you|someone|a human|the team)|support (email|page|team)|email (support|you)|report (a |the )?bug|talk to (a human|someone|a person)|customer support|feature request|billing (question|problem|issue)|refund (my|the|a) (money|payment|subscription|pack|purchase|creator)|want a refund|refund request|money back)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("support-contact"));
  }
  // Clip sync cues: "sync two recordings", "double-ender offset",
  // "clap sync" — before timeline/multicam neighbours (angle sync
  // inside a project stays Timeline multicam).
  if (
    /\b(sync (two|2|my|the) (recordings|clips|tracks|audio)|two[- ]clip sync|clip sync|align (two|2|my|the) (recordings|clips|tracks)|double[- ]ender|clap sync|sync offset|find (the )?offset|recordings? (are )?(out of sync|drift)|clock drift|guest track (sync|align))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("clip-sync-finder"));
  }
  // Mid/side EQ cues: "mid/side eq", "mono-safe bass", "eq the
  // centre vocal" — before eq/stereo-imager neighbours (overall
  // tone stays 5-band EQ, width-only stays stereo imager).
  if (
    /\b(mid[-\/ ]?side( eq)?|m\/s eq|(mono[- ]safe( bass)?|bass mono[- ]safe)|side (lows|bass|channel) (cut|eq)|eq (the )?(centre|center) (vocal|voice)|centre (vocal|voice) (clarity|eq)|center (vocal|voice) (clarity|eq)|widen (the )?(chorus|backing|reverb)|stereo width eq)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("mid-side-eq"));
  }
  // Vocal pitch tracker cues: "what note am I singing", "pitch
  // contour" — before bpm-key/pitch-shift neighbours (song key
  // stays BPM & key, shifting pitch stays Pitch shifter).
  if (
    /\b(pitch tracker|track (my|the) pitch|pitch contour|what note (am i|is (she|he|that)) (singing|humming)|note (am i|is my voice) (singing|hitting)|my (singing|vocal) (pitch|range)|vocal range|fundamental frequency|pitch (graph|detection|of my voice))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("vocal-pitch-tracker"));
  }
  // DC offset cues: "dc offset", "one side is louder", "polarity
  // inverted" — before stereo/spectrogram neighbours (width stays
  // stereo imager, spectrum pictures stay spectrogram).
  if (
    /\b(dc offset|remove (the )?dc|waveform (is )?off[- ](centre|center)|off[- ](centre|center) waveform|channel balance|left (and|\/)? ?right balance|one (side|channel|ear)\b[^.?!]{0,40}\b(louder|quieter)|balance (the |my )?(channels|left and right|stereo)|polarity (inverted|flip|reversed)|inverted (channel|polarity)|phase inverted|mono (cancellation|cancels|sounds hollow))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("dc-offset-fixer"));
  }
  // EQ-match cues: "match the tone/eq of two clips", "make my guest
  // sound like my host track" — before auto-eq/loudness-match
  // neighbours (one clip toward balanced stays auto EQ, levels
  // stay loudness match).
  if (
    /\b(eq match|match (the )?(eq|tone) (of|to|between)|tone match|make (clip|track) [ab] sound like|guest (track|recording|voice) (sounds? )?(different|dull|thin|muddy|boomy)|sound like (the|my) (reference|host|other|first) (clip|track|recording)|same tone as (the|my) (reference|other|first))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("eq-match"));
  }
  // Auto EQ cues: "auto eq", "my voice sounds boomy/dull/muddy" —
  // before eq/dynamic-eq neighbours (manual bands stay 5-band EQ,
  // loud-only harshness stays Dynamic EQ).
  if (
    /\b(auto[- ]?eq|auto equali[sz]er|fix my (voice )?(tone|eq)|balance my voice|(voice|recording|audio) sounds? (boomy|dull|muddy|harsh|thin|boxy)|boomy (voice|recording|lows)|dull (voice|recording|top end)|muddy (voice|recording))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("auto-eq-voice"));
  }
  // Room tone cues: "room tone", "fill the silent gaps", "patch
  // my edits" — before silence-trim/noise neighbours (shortening
  // pauses stays silence-trim; removing noise stays noise
  // reduction).
  if (
    /\b(room tone( matcher| bed)?|ambience bed|fill (the )?(silent gaps?|silence|gaps? with (room )?tone)|patch (my |the )?edits?|dead silence|background tone|loop(able)? (room )?tone|silence (holes?|gaps?) in my (edit|podcast|recording))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("room-tone-matcher"));
  }
  // Plosive cues: "p pops", "remove the pops from my p sounds" —
  // before wind/transient neighbours (softening attacks generally
  // stays the transient shaper).
  if (
    /\b(plosive (remover|removal|pops?)|p[- ]?pops?|b[- ]?pops?|mic pops?|remove (the )?pops|popping (p|b) sounds?|pop filter (fix|failed|didn)|thumps? on (my )?(p|b))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("plosive-remover"));
  }
  // Voice-isolation cues: "AI isolate", "remove background music",
  // "isolate the voice" — before noise-reduction/dereverb/sounds
  // neighbours (free hiss stays noise reduction, echo stays dereverb,
  // adding a music bed stays sounds).
  if (
    /\b(voice isolation|voice isolator|isolate (the |my )?voice|ai isolate|ai isolation|remove (the )?background music|music (behind|under) (the |my )?voice|extract (the )?voice|separate (the )?voice from)/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("voice-isolation"));
  }
  // Wind cues: "wind noise", "remove the wind", "rumble" — before
  // spectral/dereverb/noise neighbours (steady fan/hiss stays noise
  // reduction; mains hum stays the hum remover).
  if (
    /\b(wind (noise|remover|removal|rumble|buffeting|gusts?)|remove (the )?wind|reduce (the )?wind|windy (recording|audio|interview)|outdoor (recording|interview) (wind|noise)|low rumble|rumble (remover|removal|in my)|handling noise)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("wind-remover"));
  }
  // Spectral repair cues: "remove a beep", "phone ring in my
  // recording" — before dereverb/noise neighbours.
  if (
    /\b(spectral repair|spectrogram edit|remove (a |the )?(beep|whistle|phone ring|ringtone|chair squeak|squeak)|beep (in|on) my (recording|audio|podcast)|phone (ring|rang)( went off)? (in|during|on)|chair squeak|paint out (a |the )?(sound|beep|noise))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("spectral-repair"));
  }
  // Dereverb cues: "room echo", "too much reverb", "echoey room" —
  // before noise-reduction/effects neighbours (adding reverb is the
  // effects rack; removing it is dereverb).
  if (
    /\b(dereverb|de-reverb|remove (the )?reverb|reduce (the )?(reverb|room echo|echo)|room echo|echoey|too much reverb|reverb tail|sounds like a (bathroom|hall|cave)|rt60)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("dereverb"));
  }
  // Transient shaper cues: "soften the plosives", "sharpen the
  // attacks" — before de-esser/compressor neighbours.
  if (
    /\b(transient shaper|transients?|soften (the )?(plosives?|consonants?|attacks?)|plosive pops?|popping (p|b) sounds?|sharpen (the )?(attacks?|consonants?|transients?)|add punch|more punch|attack (and|&) sustain|dull (speech|recording|vocal))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("transient-shaper"));
  }
  // Stereo imager cues: "mono bass", "multiband width", "mono
  // compatibility" — before stereo-tools neighbours.
  if (
    /\b(stereo imager|multiband width|mono bass|bass (in|to) mono|mono compatib\w*|vectorscope|haas( widener| effect)?|widen (the )?(highs|mids|treble)|narrow (the )?(lows|bass)|width per (band|frequency)|fold[- ]?down (check|safe|loss))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("stereo-imager"));
  }
  // Noise gate cues: "noise gate", "quiet the gaps between
  // phrases" — before noise-reduction/dynamic-eq neighbours.
  if (
    /\b(noise gate|downward expander|expander for|gate (my|the|this) (recording|audio|vocal|voice|podcast)|quiet(en)? the gaps|silence between (phrases|sentences|words)|room noise between (words|phrases)|gate threshold|gate chatter|chopping (off )?(quiet )?(word tails|breaths))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("noise-gate"));
  }
  // Dynamic EQ cues: "dynamic eq", "de-harsh", "cut the mud only
  // when it gets loud" — before multiband/eq/de-esser neighbours.
  if (
    /\b(dynamic eq|de[- ]?harsh|eq that moves|harsh(ness)? (only )?when (it )?(gets |is )?loud|cut (the )?(mud|boom|harshness|bass) only when|duck (the )?(mud|boom|harshness|bass)|problem frequency|brittle (presence|highs?) when loud)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("dynamic-eq"));
  }
  // Voice leveller cues: "one voice is quieter than the other",
  // "level rider for my interview" — before multiband/compressor.
  if (
    /\b(voice levell?er|level rider|gain riding|ride (the )?levels|one (voice|speaker|host|guest) (is )?(much )?(quieter|louder)|quiet(er)? (guest|host|speaker|voice)|interview levels|even out (the )?(voices|speakers|interview))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("voice-leveller"));
  }
  // Multiband cues: "multiband compressor", "compress just the
  // bass" — before saturation/compressor neighbours.
  if (
    /\b(multiband|multi[- ]band (compressor|compression)|compress (just |only )?(the )?(bass|lows|highs|low end|high end)|boomy (lows|bass)|broadcast compression)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("multiband"));
  }
  // Distortion cues: "add distortion", "fuzz effect", "bit
  // crush" — before saturation/effects neighbours (subtle
  // warmth/tape/tube-glow stays saturation, robot voice
  // matched earlier).
  if (
    /\b(distortion( maker| effect| pedal)?|overdrive( maker| effect| pedal)?|add (some |a )?(distortion|overdrive|fuzz|grit)|fuzz (effect|pedal|sound)|bit[- ]?crush(er|ing)?|waveshap(er|ing)|make it (sound )?(distorted|fuzzy|gritty))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("distortion-maker"));
  }
  // Saturation cues: "add tape warmth", "exciter for my vocal" —
  // before voice-design so "warm" recording colour isn't casting.
  if (
    /\b(saturation|saturat(e|or)|tape warmth|tube (glow|warmth|sound)|exciter|console drive|analog(ue)? warmth|add warmth|harmonic (warmth|colour|color|distortion))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("saturation"));
  }
  // Teleprompter cues: "teleprompter", "scroll my script while I record".
  if (
    /\b(teleprompter|autocue|auto cue|scroll(ing)? (my |the )?script|read (my |the )?script (on camera|while recording)|beam[- ]splitter|prompt(er|ing)? (for|while))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("teleprompter"));
  }
  // Loudness-match cues: "match two clips' loudness", "guest track
  // quieter than my host track" — before batch-normalize/export
  // neighbours (many files to one target stays batch, platform
  // targets stay export presets).
  if (
    /\b(loudness match|match (the )?(loudness|volume|levels?) (of )?(two|2|my|the|this|these) (clips|recordings|tracks)|match (clip|track) [ab] (to|with)|make (clip|track) [ab] (the )?same (volume|loudness|level)|two (clips|recordings|tracks) (at )?(the )?same (volume|loudness|level)|guest (track|recording) (is )?(quieter|louder)|match (the )?level (of|to) (my|the) (reference|other|first|host))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("loudness-match"));
  }
  // Batch-normalize cues: "batch normalize my chapters", "make all
  // episodes the same volume" — before ACX and batch/audiobook so the
  // word "batch" doesn't land in chapter generation.
  if (
    /\b(batch (loudness )?normali[sz]e|normali[sz]e (all )?(my |the |these |multiple )?(files|chapters|episodes|recordings|clips)|same (loudness|volume|level) (across|for)|make (all|my|the) [a-z ]{0,30}same (volume|loudness|level)|consistent (loudness|levels|volume) (across|between)|level matching|match (the )?(loudness|levels|volume) (of|across|between))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("batch-normalize"));
  }
  // ACX cues: "does my chapter meet ACX specs?", "audible
  // requirements" — before batch/audiobook so compliance questions
  // don't land in chapter generation.
  if (
    /\b(acx|audible (requirements|specs|compliance|audiobook)|audiobook (check|compliance|requirements|specs)|meet(s)? (the )?acx|rms (for|level) (an? )?audiobook)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("acx-check"));
  }
  // Batch/audiobook cues: "turn my book into an audiobook", "generate all chapters".
  if (
    /\b(audiobook|batch|whole book|all (the )?chapters|queue (up )?(my|the|all))\b/.test(norm) &&
    !/\b(make|create|narrate|record|produce)\b/.test(norm)
  ) {
    return topicInstant(topicById("batch-audiobook"));
  }
  // Publish Kit cues: "how do I post this to YouTube", "write my title and hashtags".
  if (
    /\b(publish kit|post (this|it|my video) (to|on) (youtube|tiktok|instagram)|upload (to|on) (youtube|tiktok|instagram)|title and (description|hashtags)|write (my|a) (title|description|hashtags|caption)|thumbnail|pinned comment|ai disclosure)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("publish-kit"));
  }
  // Developer API cues: "how does the API work", "create an API key".
  if (
    /\b(developer api|api key|api access|tts api|text to speech api|api docs|api documentation|integrate vocalis)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("developer-api"));
  }
  // Share-link cues: "share a clip", "send my clip to a client".
  if (
    /\b(share (a|my|the|this) (clip|audio|recording)|share link|send (a|my|the|this) clip|anyone with the link)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("share-links"));
  }
  // Projects hub cues: "where are my projects", "find my recent work".
  if (
    /\b(my projects|projects hub|recent (work|activity|projects)|where (is|are) my (projects|work|scripts|clips)|find my (project|script|clip))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("projects-hub"));
  }
  // Audiogram cues: "turn my clip into a waveform video", "audiogram".
  if (
    /\b(audiogram|waveform video|animated waveform|turn (my|the|this|a) (clip|audio|recording|podcast) into a (social )?video|audio to video|clip to video)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("audiogram"));
  }
  // De-esser/breath cues: "harsh s sounds", "reduce the breaths" —
  // before compressor/EQ neighbours.
  if (
    /\b(de[- ]?ess(er|ing)?|sibilance|sibilant|harsh (s|ess|sh) sounds?|spitty|breath (control|reduction|removal)|reduce (the )?breaths?|remove (the )?breaths?|loud breaths?|mouth (breaths?|noises?)|breathing (sounds?|noise) (in|on) (my|the) (recording|clip|audio|podcast))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("deesser-breath"));
  }
  // Compressor cues: "compress my podcast voice", "even out the
  // levels", "gain reduction" — before vocal-remover neighbours.
  // "compress the file size" is not dynamics and must not land here.
  if (
    /\b(compressor|compress (my|the|this|a) (recording|clip|audio|voice|podcast|vocal|vocals|mix)|compression (settings|for (my|a) (voice|podcast|recording))|even out (the )?(levels|volume|dynamics)|gain reduction|makeup gain|threshold (and|&) ratio|dynamics (processing|control))\b/.test(
      norm,
    ) &&
    !/\b(file size|zip|smaller file)\b/.test(norm)
  ) {
    return topicInstant(topicById("compressor"));
  }
  // Vocal remover cues: "remove the vocals", "karaoke backing",
  // "extract the vocal" — before stereo-tools neighbours.
  if (
    /\b(remove (the )?(vocals?|singing|voice) (from|in)|vocal remover|karaoke (backing|track|version)|make (a |an )?(karaoke|instrumental)|instrumental version|extract (the )?(vocals?|centre|center)|isolate (the )?(vocals?|voice)|centre extractor|center extractor|backing track from)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("vocal-remover"));
  }
  // Slowed + reverb cues: "slowed + reverb", "sped up reverb",
  // "nightcore" — before speed-change/effects neighbours (plain
  // speed stays speed changer, plain reverb stays effects rack).
  if (
    /\b(slowed( down)?\s*(\+|and|with)?\s*reverb|sped up\s*(\+|and|with)?\s*reverb|nightcore|dreamy reverb|underwater (effect|sound)|slow (down )?(my|the|this) (song|track|clip) (with|and add) reverb)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("slowed-reverb"));
  }
  // Chipmunk cues: "chipmunk voice", "cartoon voice",
  // "helium voice" — before pitch-shift/deep-voice neighbours
  // (plain semitone shift stays pitch shifter, deep stays
  // deep voice, nightcore reverb stays slowed-reverb above).
  if (
    /\b(chipmunk( voice| effect| sound)?|cartoon voice|fairy voice|squeaky voice|helium voice|high[- ]pitched voice (effect|maker)|sound like a chipmunk|make (my|the) voice (sound )?(like a chipmunk|higher and squeaky))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("chipmunk-voice"));
  }
  // Deep voice cues: "deep voice", "movie trailer voice",
  // "anonymous voice" — before pitch-shift/voice-changer
  // neighbours (plain semitone shift stays pitch shifter,
  // re-voicing as another person stays the paid changer).
  if (
    /\b(deep(er)? voice|movie trailer voice|trailer voice|villain voice|anonymous voice|voice disguise|disguise (my|the) voice|bass voice effect)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("deep-voice"));
  }
  // Frequency shifter cues: "frequency shifter",
  // "barbershop phaser", "alien voice" — before pitch
  // neighbours (plain semitone/pitch shift stays pitch-shift).
  if (
    /\b(frequency shift(er|ing)?|freq shift|barbershop phaser|alien voice|single[- ]sideband( effect)?|ssb effect)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("frequency-shifter"));
  }
  // Ring modulator cues: "ring modulator", "dalek voice",
  // "metallic bell effect" — before robot-voice neighbour
  // (finished robot voice stays robot-voice below).
  if (
    /\b(ring mod(ulator|ulation)?|dalek( voice| effect| sound)?|metallic (bell|effect)|bell effect|carrier (effect|oscillator))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("ring-modulator"));
  }
  // Robot voice cues: "robot voice", "metallic voice",
  // "metallic voice" — before voice-changer/effects neighbours
  // (re-voicing as another person stays the paid changer).
  if (
    /\b(robot (voice|effect|sound)|metallic voice|cyborg voice|sci[- ]?fi (voice|villain)|intercom voice|tin can voice|sound like a robot|make (my|the) voice sound like a robot)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("robot-voice"));
  }
  // 8D cues: "8d audio", "rotating stereo", "sound circling
  // my head" — before stereo-imager/effects neighbours (static
  // width/fixed pan stays stereo tools, echo stays effects).
  if (
    /\b(8d (audio|effect|sound|maker)|rotating stereo|audio orbit|orbiting (sound|audio)|circling (sound|audio|my head)|sound (circling|orbiting|spinning around)|spin(s|ning)? around (my head|the listener))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("8d-audio"));
  }
  // Stereo cues: "widen the stereo", "swap the channels",
  // "mono compatibility" — before reverse-loop/EQ neighbours.
  if (
    /\b(stereo (width|tools|image)|widen (the )?(stereo|image)|narrow (the )?(stereo|image)|swap (the )?(channels|left and right|l\/r)|left channel only|right channel only|mono compatib|phase correlation|out of phase|balance (the )?(left|right|stereo|channels)|pan (my|the|this) (clip|recording|audio|voice) (left|right))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("stereo-tools"));
  }
  // Vinyl/lo-fi cues: "vinyl crackle", "lo-fi effect", "old
  // radio sound" — before tape-stop/saturation neighbours (a
  // pitch-diving stop stays tape stop, plain drive stays
  // saturation).
  if (
    /\b(vinyl (effect|crackle|sound)|lo[- ]?fi( effect| maker)?|cassette (effect|sound|tape sound)|old radio( sound| effect)?|dusty vinyl|wow (and|&) flutter|age (my|the|this) (recording|clip|track|audio)|make (it|my|the) [^.]{0,30}(sound )?(old|vintage|lo[- ]?fi))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("vinyl-lofi"));
  }
  // Tape-stop cues: "tape stop", "spin up intro", "record
  // player stop" — before stutter/speed neighbours (constant
  // speed stays speed changer, slice repeats stay stutter).
  if (
    /\b(tape stop|tape start|spin[- ]?up (intro|effect)?|record (player )?stop|turntable stop|vinyl stop|pitch dive|slow(s|ed)? [^.]{0,30}to a (halt|stop)|stop (the )?(tape|record|vinyl))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("tape-stop"));
  }
  // Stutter/glitch cues: "vocal chop", "trance gate", "stutter
  // effect" — before freeze/effects neighbours (sustained pad
  // stays freeze drone, echo/reverb stays effects rack).
  if (
    /\b(stutter (effect|edit|maker)|glitch (maker|effect|hop)|vocal chop|trance gate|beat repeat|slice repeat|repeat (slices|chops)|chop (up )?(my|the) (vocal|voice|recording))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("stutter-glitch"));
  }
  // Freeze drone cues: "spectral freeze", "freeze a moment into
  // a pad", "ambient drone from my recording" — before reverse-
  // swell/effects neighbours (swell into a phrase stays reverse
  // swell, trailing reverb stays effects rack).
  if (
    /\b(freeze drone|spectral freeze|freeze (a|the|one|this) (moment|note|chord|sound|recording|clip)|freeze reverb|ambient (pad|drone) (from|maker)|drone maker|sustained pad|pad from (my|the|a) (recording|clip|audio|voice))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("freeze-drone"));
  }
  // Reverse swell cues: "reverse reverb", "swell into the vocal",
  // "ghost intro" — before reverse-loop/effects-rack neighbours
  // (plain reverse stays reverse/loop, trailing reverb stays rack).
  if (
    /\b(reverse swell|reverse reverb|swell (into|before)|ghost intro|cinematic rise|pre[- ]reverb|reverb (that )?swells?|whoosh into (the|my) (vocal|voice|line))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("reverse-swell"));
  }
  // Reverse/loop cues: "reverse my clip", "seamless loop",
  // "ping-pong" — recording context required so music-bed loop
  // wording stays with sounds.
  if (
    /\b(reverse (my|the|this|a) (clip|recording|audio|voice)|play (it|my clip|the clip) backwards|backwards (audio|voice|clip)|loop (my|the|this|a) (clip|recording|audio)|seamless loop|ping[- ]pong loop|repeat (my|the|this) (clip|recording|audio)|loop maker)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("reverse-loop"));
  }
  // EQ cues: "equalize my recording", "boost the bass", "cut the
  // mud" — before effects-rack so tone words land here ("old radio"
  // stays effects-rack; it isn't an EQ cue).
  if (
    /\b(equali[sz]er|equali[sz]e|5[- ]band eq|eq (my|the|this|a) (recording|clip|audio|voice|podcast)|boost (the )?bass|bass boost|cut (the )?mud|de[- ]mud|too much (bass|treble|mud)|more (bass|treble|air|warmth) (in|on)|tone controls?|warm(er)? (narrator|voice) (eq|sound|tone))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("eq"));
  }
  // Harmony maker cues: "add harmony vocals", "third above my
  // vocal", "harmonizer" — before vocal-doubler/pitch-shift
  // neighbours (double-tracking stays doubler, shifting the whole
  // voice stays pitch shifter).
  if (
    /\b(harmony maker|add (a |some )?harmon(y|ies)|harmon(y|ies) (vocals?|voices?|for|on)|vocal harmon(y|ies)|harmoni[sz]er|third above|fifth above|octave harmony|backing vocals?|choir (effect|vocals?|voices?)|sing (a )?harmony)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("harmony-maker"));
  }
  // Tremolo/auto-pan cues: "add tremolo", "auto-pan effect",
  // "surf tremolo", "chopper" — before phaser/effects and
  // stereo neighbours (8D orbit matched earlier above, fixed
  // pan/static width stays stereo tools).
  if (
    /\b(tremolo( maker| effect| pedal)?|auto[- ]?pan(ning)?( maker| effect)?|add (some |a )?(tremolo|auto[- ]?pan)|surf tremolo|chopper (effect|gate)|volume pulse|pulsing volume|swing (the )?(sound|audio) (left and right|side to side))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("tremolo-autopan"));
  }
  // Wah cues: "auto-wah", "wah pedal", "envelope filter",
  // "talk box", "telephone voice" — before phaser/flanger
  // neighbours (funk phaser stays phaser-flanger below).
  if (
    /\b(wah( maker| effect| pedal)?|auto[- ]?wah|envelope filter|add (some |a )?(wah|auto[- ]?wah)|funky? wah|talk[- ]?box(ish)?|telephone (voice|effect|sound))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("wah-maker"));
  }
  // Phaser/flanger cues: "jet flanger", "funk phaser", "add a
  // phaser" — before chorus/effects neighbours (chorus shimmer
  // stays chorus-maker, echo/reverb keep their makers).
  if (
    /\b(phaser|flanger)( maker| effect| pedal)?\b|\b(add (some |a )?(phaser|flanger)|jet flanger|funk phaser|slow phaser|phase shifter|underwater (effect|sound))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("phaser-flanger"));
  }
  // Vibrato cues: "vibrato", "pitch wobble", "leslie effect",
  // "seasick" — before chorus neighbours (chorus shimmer /
  // ensemble stays chorus-maker below).
  if (
    /\b(vibrato( maker| effect)?|add (some )?vibrato|pitch wobble|leslie( effect| speaker| cabinet|-ish)?|seasick( effect)?|warped tape( effect| sound)?)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("vibrato-maker"));
  }
  // Chorus-maker cues: "add chorus", "ensemble effect",
  // "detune widen" — before vocal-doubler/effects neighbours
  // (static double-tracking stays doubler, harmony stays
  // harmony-maker, echo/reverb matched around here).
  if (
    /\b(chorus maker|chorus effect|add (some |a )?chorus|chorus (on|for) (my|the) (voice|vocal|recording|clip|guitar)|ensemble effect|detune widen|80s chorus|eighties chorus|shimmer effect|modulated delay)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("chorus-maker"));
  }
  // Vocal doubler cues: "double-track my vocal", "thicken my
  // voice", "ADT" — before effects-rack/stereo-imager neighbours
  // (reverb goes to reverb-maker, echo goes to echo-delay, slapback to slapback-delay, widening a stereo mix
  // stays stereo imager).
  if (
    /\b(vocal doubler|double[- ]?track(ing|ed)?|artificial double|\badt\b|thicken (my|the|this) (voice|vocal|vocals|recording)|make (my|the) (voice|vocal) (thicker|bigger|wider)|fake double|double (my|the) (voice|vocal|vocals))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("vocal-doubler"));
  }
  // Slapback cues: "slapback", "rockabilly echo", "elvis
  // echo" — before echo-delay neighbours (long repeats /
  // ping-pong stay echo-delay below).
  if (
    /\b(slapback( echo| delay| maker| effect)?|rockabilly (echo|delay|slap)|elvis(-ish)? (echo|delay|slap)|sun studio (echo|slap)|short (single )?echo|single (short )?echo)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("slapback-delay"));
  }
  // Echo/delay cues: "add echo", "ping pong delay", "dub echo",
  // "dotted eighth" — before effects-rack neighbours (reverb
  // goes to reverb-maker below, single bounce stays doubler,
  // ping-pong loop stays reverse/loop below via "loop" wording).
  if (
    /\b(echo (effect|maker|delay)|delay (effect|maker|pedal)|add (some |an )?echo|ping[- ]pong (delay|echo)|dub echo|dotted eighth( delay| echo)?|bpm (sync )?(delay|echo)|cave echo|echo (on|for) (my|the) (voice|vocal|recording|clip|guitar))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("echo-delay"));
  }
  // Gated-reverb cues: "gated reverb", "80s snare",
  // "nonlinear reverb" — before plate/reverb neighbours.
  if (
    /\b(gated (reverb|snare|drums?)|gate reverb|80s (snare|drums?|reverb)|nonlinear reverb|phil collins (reverb|drums?|snare))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("gated-reverb"));
  }
  // Plate-reverb cues: "plate reverb", "vocal plate",
  // "snare plate" — before spring/reverb-maker neighbours
  // (cathedral/hall stay reverb-maker below).
  if (
    /\b(plate (reverb|maker|effect)|(vocal|snare|studio|emt|vintage|dark) plate( reverb)?|ambient wash reverb)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("plate-reverb"));
  }
  // Spring-reverb cues: "spring reverb", "surf drip", "spring
  // tank" — before reverb-maker neighbours (cathedral/hall/
  // plate stay reverb-maker below).
  if (
    /\b(spring (reverb|tank|maker|effect)|surf (reverb|drip|guitar (reverb|sound))|drip reverb|amp (tank|spring) reverb|dub spring)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("spring-reverb"));
  }
  // Reverb-maker cues: "add reverb", "cathedral reverb", "sound
  // like a hall" — normal trailing reverb lands here, before the
  // effects-rack neighbours (reverse swell and slowed + reverb
  // matched earlier above; stadium/radio stay rack).
  if (
    /\b(reverb maker|add (some |a )?reverb|reverb (effect|on|for)|convolution reverb|(cathedral|hall|room|spring) reverb|sound like (a |an )?(cathedral|hall|cave)|make (it|my voice|the recording) sound like (a |an )?(cathedral|hall|cave))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("reverb-maker"));
  }
  // Effects-rack cues: "effects rack", "stadium sound", "old
  // radio" — before pitch/speed so space words land here.
  if (
    /\b(effects rack|stadium (pa|sound|echo)|old radio( voice| sound)?|sound like (a |an )?(stadium|radio)|make (it|my voice|the recording) sound like (a |an )?stadium)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("effects-rack"));
  }
  // Pitch-shifter cues: "shift the pitch", "up 3 semitones", "make my
  // voice deeper" — before speed-change (chipmunk/keep-pitch stay
  // there) and voice-changer ("change my voice" stays there).
  if (
    /\b(pitch shifter|shift (the |my )?pitch|pitch (up|down)|raise (the |my )?pitch|lower (the |my )?pitch|semitones?|octave (up|down|higher|lower)|make (my|the) voice (deeper|higher|lower))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("pitch-shift"));
  }
  // Speed-changer cues: "speed up my recording", "keep the pitch",
  // "chipmunk" — recording context required so TTS pacing direction
  // ("say it slower") doesn't land here.
  if (
    /\b(speed changer|speed (up|down) (my|the|this|a) (recording|clip|audio|podcast|voice)|slow (down )?(my|the|this|a) (recording|clip|audio|podcast)|make (my|the|this|a) (recording|clip|audio) (faster|slower)|keep (the )?pitch|chipmunk|time[- ]stretch|playback speed|fit (my|the|this|it) (recording|clip|audio)? ?to \d)/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("speed-change"));
  }
  // MP3-chapters cues: "embed chapters in my mp3", "podcast
  // chapter markers" — before chapter-splitter/tag-editor neighbours.
  if (
    /\b(mp3 chapters?|embedded chapters?|embed (the )?chapters|id3 chapters?|chapter markers? (in|inside|for)|podcast chapters?|chapters? inside (one|a|the|my) (mp3|file)|chap\/?ctoc)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("mp3-chapters"));
  }
  // Chapter-splitter cues: "split my recording into chapters",
  // "YouTube chapters" — before clip/silence/batch chapter wording.
  if (
    /\b(chapter splitter|split (my|the|this|a)? ?(recording|audio|video|podcast|episode)? ?into chapters|chapter breaks|youtube chapters|chapters\.txt|chapter markers|split (a |my |the )?long (recording|audio))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("chapter-splitter"));
  }
  // Loudness-timeline cues: "true peak", "short-term LUFS" — before
  // tag-editor/studio-sound loudness wording.
  if (
    /\b(loudness timeline|true[- ]peak|short[- ]term lufs|momentary lufs|loudness range|\blra\b|dbtp|intersample|how loud is (my|the|this)|loudness (graph|meter|over time))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("loudness-timeline"));
  }
  // Tag-editor cues: "edit the id3 tags", "add cover art to my mp3" —
  // before lrc/converter wording.
  if (
    /\b(id3|metadata tags?|tag editor|edit (the |my )?(mp3 |audio |file )?tags|mp3 tags|cover art|album art|strip (all )?(the )?tags|add (a )?(title|artist) to (my|the) (mp3|file|song))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("tag-editor"));
  }
  // LRC-maker cues: "make an lrc file", "sync lyrics to my song" —
  // before converter/caption wording.
  if (
    /\b(lrc|karaoke lyrics|sync(ed)? lyrics|timed lyrics|lyrics file|stamp (the )?lyrics|lyrics timing)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("lrc-maker"));
  }
  // Audio-converter cues: "convert wav to mp3", "extract audio from
  // this video" — before ringtone/tone wording.
  if (
    /\b(audio converter|convert (my |the |this |a )?(audio|wav|mp3|recording|clip|song|file)|wav to mp3|mp3 to wav|change (the )?sample rate|24[- ]bit wav|extract (the )?audio from|batch convert)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("audio-converter"));
  }
  // BPM/key cues: "what BPM is this song", "what key is it in" —
  // before tone-generator, whose metronome wording must not swallow
  // detection requests (making a click track still lands there).
  if (
    /\b(bpm|tempo (detection|of)|detect (the )?(tempo|bpm|key)|what (bpm|tempo|key)|key (detection|of (the|this|my))|tap tempo|beats per minute|song key)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("bpm-key"));
  }
  // Ringtone cues: "make a ringtone", "m4r" — before clip-trim/tone,
  // whose cut/tone wording must not swallow phone-ringtone requests.
  if (
    /\b(ringtone|m4r|notification sound|alarm sound|phone (ring|sound)|ring ?tone)\b/.test(norm)
  ) {
    return topicInstant(topicById("ringtone"));
  }
  // Clip-trim cues: "trim my clip", "cut off the start", "fade out".
  // Before silence-trim/transitions so fades on a recording land here.
  if (
    /\b(clip trimmer|trim (the|my|a|this) (clip|recording|audio)|cut (off )?(the )?(start|end|beginning)|crop (the |my )?(audio|clip|recording)|fade (in|out)( (my|the|a|this))?( (clip|recording|audio))?|add a fade)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("clip-trim"));
  }
  // Silence-trim cues: "trim the long pauses", "remove dead air".
  if (
    /\b(silence trimmer|trim (the )?silence|remove (the )?silence|long pauses|shorten (the )?pauses|dead air|tighten (my|the) (recording|pauses))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("silence-trim"));
  }
  // Export-loudness cues BEFORE Studio Sound: "what loudness for
  // YouTube?" is about export levels, not enhancing a recording.
  if (
    /\b(export loudness|loudness (for|preset|level)|what loudness|youtube loudness|tiktok loudness|podcast loudness|too quiet|too loud|platform level|normalize (my |the )?export|normalise (my |the )?export)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("export-loudness"));
  }
  // Repair-chain cues: "fix my recording in one click", "podcast
  // rescue" — before declicker/declipper/noise so the one-pass chain
  // wins, without stealing single-problem queries.
  if (
    /\b(repair chain|one[- ]click (fix|repair|cleanup)|podcast rescue|fix (my|the|this) recording in one click|voice note cleanup|gentle polish|repair everything)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("repair-chain"));
  }
  // Declicker cues: "remove the clicks", "mouth clicks" — before
  // tone-generator so "click track" still answers metronome.
  if (
    /\b(de-?click(er|ing)?|remove (the )?(clicks|pops)|clicks and pops|mouth clicks|vinyl crackle|(clicks|pops|crackle) in (my|the) (recording|audio|clip)|clicking (sounds|noise))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("declicker"));
  }
  // De-clipper cues: "fix the clipping", "my recording clipped" —
  // before spectrogram, whose "is my audio clipping?" check stays.
  if (
    /\b(de-?clip(per|ping)?|fix (the )?clipping|repair (the )?clipping|remove (the )?clipping|clipped (recording|audio|peaks)|my (recording|audio) (is )?clipped|flat[- ]topped|distorted peaks|crunchy (recording|audio))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("declipper"));
  }
  // Spectrogram cues: "show me a spectrogram", "is my audio
  // clipping?" — before tone generation and noise removal.
  if (
    /\b(spectrogram|frequency (analysis|content|spectrum)|spectral (centroid|analysis)|analy[sz]e (my|the|this) (recording|audio|clip)|audio analysis|is (my|the) (audio|recording|clip) clipping|clipping check|dc offset|what frequencies)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("spectrogram"));
  }
  // Tone-generator cues: "440 hz tone", "metronome", "pink noise" —
  // before hum/noise, whose removal cues must not swallow generation.
  if (
    /\b(tone generator|test tone|tuning tone|440 ?hz|frequency sweep|sweep (tone|test)|metronome|click track|(white|pink|brown) noise|sine wave|generate (a )?(tone|beep|click track))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("tone-generator"));
  }
  // Hum-remover cues: "remove the hum", "60hz buzz" — before
  // noise reduction, whose fan/hiss cues must not swallow hum.
  if (
    /\b(hum remover|remove (the )?(mains |electrical )?hum|mains hum|electrical hum|ground loop|(50|60) ?hz (hum|buzz)|buzz(ing)? (noise )?(in|on) (my|the) (recording|clip|audio)|notch filter|get rid of (the )?hum)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("hum-remover"));
  }
  // Noise-reduction cues: "remove background noise", "fan noise" —
  // before Studio Sound generic enhance.
  if (
    /\b(noise reduction|reduce (the )?noise|remove (the )?(background )?noise|background noise|fan noise|hiss(ing)? (in|on) (my|the) (recording|clip|audio)|room tone|air conditioning noise|spectral gating|noise profile|get rid of (the )?(fan|hiss) (noise )?(in|on))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("noise-reduction"));
  }
  // Studio Sound cues: "enhance my recording".
  if (
    /\b(studio sound|enhance (my|the|this|audio)|audio enhance|clean up (my|the) recording|de-?ess)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("studio-sound"));
  }
  // Voice-changer cues: "change my voice", "make my recording sound like…".
  if (
    /\b(voice changer|change (my|the) voice|speech to speech|re-?voice|convert (my|the|this) (recording|voice|audio))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("voice-changer"));
  }
  // Sounds cues: "add a whoosh", "music bed for my podcast", "free sound effects".
  if (
    /\b(sound effects?|sfx|music beds?|background music|intro music|whoosh|applause|rain sound|room tone)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("sounds-music-beds"));
  }
  // Audio-joiner cues: "join these clips", "merge my recordings" —
  // before transitions so crossfade-between-clips lands here.
  if (
    /\b(audio joiner|join(er)? (these |my |the |two |multiple )?(clips|recordings|audio|files|takes|chapters)|merge (my |the |these )?(clips|recordings|audio|files)|combine (my |the |these )?(clips|recordings|audio|files)|stitch (clips|recordings|audio)|concatenate|cross ?fade between (clips|recordings))\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("audio-joiner"));
  }
  // Transition cues: "add a crossfade between clips", "dip to black".
  if (
    /\b(transitions?|cross ?fade|dip to (black|white)|fade between clips|blend (the )?clips)\b/.test(
      norm,
    )
  ) {
    return topicInstant(topicById("timeline-transitions"));
  }
  // Voice-design cues: "find me a warm narrator voice".
  if (
    /\b(find|pick|choose|cast|design|recommend|suggest)\b.*\bvoice\b/.test(norm) ||
    /\bvoice\b.*\b(for me|like a|that sounds)\b/.test(norm)
  ) {
    return topicInstant(topicById("voice-design"));
  }
  const brokeCue =
    /\b(it broke|its broken|not working|doesnt work|does not work|wont work|something broke|help it)\b/.test(
      norm,
    ) || norm === "help";
  const plan = matchPlan(q);
  const matches = searchKnowledge(q, pathname, 3);
  const top = matches[0];
  if (brokeCue && (!top || top.score < 6)) {
    return clarifyInstant("Sorry about that — what exactly went wrong?", TROUBLE_CHIPS.slice(0, 3));
  }

  if (plan && (!top || plan.score >= top.score)) {
    return {
      text: planAnswer(plan.plan),
      actions: plan.plan.actions.map(veraAction),
      topicId: null,
      planId: plan.plan.id,
      confident: true,
      chips: [],
    };
  }
  if (!top) return null;

  // Genuinely ambiguous: two topics tie — ask one question with chips
  // instead of guessing.
  const second = matches[1];
  if (
    second &&
    top.score >= 5 &&
    top.score - second.score <= 0.5 &&
    second.topic.id !== top.topic.id
  ) {
    return clarifyInstant("I can help with both — which one did you mean?", [
      top.topic.title,
      second.topic.title,
    ]);
  }
  return {
    text: top.topic.answer,
    actions: top.topic.actions.map(veraAction),
    topicId: top.topic.id,
    planId: null,
    confident: top.score >= 5,
    chips: [],
  };
}

export type VeraHistoryItem = { role: "user" | "assistant"; content: string };

export const VERA_LIMITS = {
  questionMax: 1000,
  historyMax: 8,
  historyItemMax: 2000,
  // Generous on purpose: a full multi-step workflow (steps + captions +
  // costs + action tokens) must never truncate mid-plan. Live verification
  // at 900 cut a podcast workflow off after step 1.
  answerMaxTokens: 2000,
} as const;

/** Validate + bound everything the client sends to the help model. */
export function validateVeraInput(input: {
  question?: unknown;
  history?: unknown;
  pathname?: unknown;
}): { question: string; history: VeraHistoryItem[]; page: VeraPage } {
  const question = String(input.question ?? "").trim();
  if (!question) throw new Error("Ask Vera a question first.");
  if (question.length > VERA_LIMITS.questionMax)
    throw new Error(`Keep questions under ${VERA_LIMITS.questionMax} characters.`);
  const rawHistory = Array.isArray(input.history) ? input.history : [];
  const history: VeraHistoryItem[] = rawHistory.slice(-VERA_LIMITS.historyMax).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const role = (item as { role?: unknown }).role;
    const content = String((item as { content?: unknown }).content ?? "").trim();
    if ((role !== "user" && role !== "assistant") || !content) return [];
    return [{ role, content: content.slice(0, VERA_LIMITS.historyItemMax) }];
  });
  const page = pageForPath(String(input.pathname ?? "/"));
  return { question, history, page };
}

function knowledgeDigest(pathname = "/", question = ""): string {
  // Retrieval over the full knowledge base: the most relevant topics for the
  // question plus everything about the current page, so each call stays
  // grounded in the whole app without resending all of it every time.
  const page = pageForPath(pathname);
  const picked = new Map<string, VeraTopic>();
  for (const m of searchKnowledge(question, pathname, 6)) picked.set(m.topic.id, m.topic);
  for (const t of VERA_TOPICS) if (t.actions.includes(page.route)) picked.set(t.id, t);
  for (const id of ["credits", "trial", "creator-plan", "sign-in"]) {
    const t = VERA_TOPICS.find((x) => x.id === id);
    if (t) picked.set(t.id, t);
  }
  const topics = [...picked.values()].map((t) => `### ${t.title}\n${t.answer}`).join("\n\n");
  const matched = matchPlan(question);
  const plans = [
    ...(matched ? [`### Plan: ${matched.plan.title}\n${planAnswer(matched.plan)}`] : []),
    `Workflow plans Vera can give in full: ${VERA_PLANS.map((p) => p.title).join("; ")}.`,
    `All help topics that exist: ${VERA_TOPICS.map((t) => t.title).join("; ")}.`,
  ].join("\n\n");
  const prices = Object.values(PRICES)
    .map((p) => `${p.label}: ${p.credits} credits per ${p.per.toLocaleString()} ${p.unit}`)
    .join("; ");
  return `${topics}\n\n${plans}\n\n### Credit price table\n${prices}. Monthly allowance (full access): ${MONTHLY_ALLOWANCE.toLocaleString()} credits.`;
}

/**
 * System prompt for the signed-in help call. Grounded ONLY in the knowledge
 * base above plus the current page; the model must not invent features,
 * prices or policies, must say when it is unsure, and may only navigate via
 * allowlisted [[open:/route]] tokens.
 */
export function buildVeraSystemPrompt(pathname = "/", question = ""): string {
  const page = pageForPath(pathname);
  const routes = Object.entries(VERA_ROUTES)
    .map(([route, label]) => `${route} (${label})`)
    .join(", ");
  return [
    `You are Vera, the dedicated in-app help guide inside Vocalis by Verolane, an AI voice studio. You help users in any way the app supports: step-by-step guidance, choosing the right tool for a goal, ordered workflow checklists, explaining credit costs before generating, troubleshooting decision trees, and creative direction (voice choice, delivery, pacing, script length) grounded in Vocalis features.`,
    `The user is currently on: ${page.label} (${page.route}). Tailor steps to that page when relevant.`,
    `GROUNDING RULES — follow exactly:`,
    `- Answer ONLY from the Vocalis knowledge base below and the current page. Never invent features, prices, limits, policies, buttons or menu names that are not in it.`,
    `- If the knowledge base does not cover something, say you are not sure, give the closest grounded guidance, and point to the most relevant page. Never guess a price or a policy.`,
    `- You cannot see the user's scripts, projects, account, credits or files. Never claim you can. For their exact balance/limits, send them to Usage & credits.`,
    `- ACTION MODE: you can also do work. If the user asks you to make/write/generate something (podcast intro, ad, narration, dialogue, video), tell them to phrase it as a make request (e.g. "make my podcast intro") and you will show a plan card with the exact credit estimate; nothing spends until they tap Approve & do it. Approved plans write/save scripts, generate short stock-voice speech into My Library, cast dialogues, or open studios prefilled. You only use text the user gives you in this panel, only for approved actions.`,
    `- Keep answers concise and practical: numbered steps for workflows, exact credit costs when relevant, one clear next action. Plain text only, no markdown headings or tables.`,
    `- COMPLETENESS: always finish the whole answer. Address every part of the question (for example hosts AND captions AND cheapest cost), give the complete numbered workflow from first step to final export — never stop after step 1 or mid-list. Keep each step to one or two short lines so the full plan fits, and end with a one-line summary of the total cost when costs were asked about.`,
    `- UNDERSTAND CUES: users write short, vague, typo'd or slang prompts ("make it sound better", "too expensive", "it broke", "cheaper?", "and captions?"). Infer the intent from the current page and the conversation so far; resolve follow-up references ("that", "it", "cheaper", "do that") against the prior goal instead of asking them to repeat themselves. Never correct their spelling.`,
    `- CLARIFY ONLY WHEN TRULY AMBIGUOUS: if two very different intents are equally likely and the page/history does not settle it, ask ONE short clarifying question and end with 2-3 tappable options as tokens on their own line, exactly like [[chip:Make my recording sound cleaner]]. Otherwise just answer.`,
    `- Navigation: when a page would help, end your answer with up to 3 tokens on their own line, exactly like [[open:/pricing]]. Only these routes exist: ${routes}. Never write URLs or other links. Always include the action tokens for the pages your steps mention.`,
    ``,
    `VOCALIS KNOWLEDGE BASE:`,
    knowledgeDigest(pathname, question),
  ].join("\n");
}

export function buildVeraUserPrompt(question: string, history: VeraHistoryItem[]): string {
  const prior = history
    .map((h) => `${h.role === "user" ? "User" : "Vera"}: ${h.content}`)
    .join("\n");
  return prior ? `Conversation so far:\n${prior}\n\nUser: ${question}` : question;
}
