/**
 * Individual landing pages for the Studio Sound tools (/tools/<slug>).
 *
 * Identity (id, name, category, slug, keywords) lives in the tool-finder
 * registry — the single source of truth. This file adds the page content
 * keyed by tool id: SEO title/description, honest intro, how-to steps and
 * FAQs grounded in what each panel actually does (same facts Vera uses).
 * All but one tool are free and browser-local: no credits, no sign-up to
 * use or download, nothing leaves the device until a signed-in user
 * saves. The exception is AI voice isolation (paid, 20 credits/min,
 * audio sent to ElevenLabs) — its page, FAQs, steps and JSON-LD must
 * never claim free or browser-local.
 */
import { STUDIO_TOOLS, toolById, type StudioTool } from "./tool-finder";
import { vocalisCanonical } from "./seo";

export type ToolFaq = { q: string; a: string };

export type ToolPageContent = {
  /** SEO <title>, unique per tool. */
  title: string;
  /** Meta description, unique per tool. */
  description: string;
  /** H1 heading. */
  heading: string;
  /** Short honest intro shown above the working panel. */
  intro: string;
  /** Middle how-to step: what to adjust in this panel. */
  action: string;
  /** Two tool-specific FAQs; shared free/privacy FAQs are appended. */
  faqs: [ToolFaq, ToolFaq];
  /** "analysis" tools measure only; "own-upload" panels take their own files. */
  kind?: "analysis" | "own-upload" | "multi-file";
};

export const toolPagePath = (tool: StudioTool) => `/tools/${tool.slug}`;
export const toolBySlug = (slug: string): StudioTool | undefined =>
  STUDIO_TOOLS.find((t) => t.slug === slug);

const freeFaq = (name: string): ToolFaq => ({
  q: `Is the ${name} really free?`,
  a: "Yes. It runs entirely in your browser, costs no Vocalis credits, and needs no sign-up to use or download. Signing in is only needed if you want to save the result to your Vocalis Library or send it to the Timeline.",
});

const privacyFaq: ToolFaq = {
  q: "Are my files uploaded anywhere?",
  a: "No. The audio is processed on your device in this browser tab. Nothing leaves the device unless you sign in and explicitly tap Save to Library.",
};

const paidFaq: ToolFaq = {
  q: "Is AI voice isolation free?",
  a: "No — this is the one paid Studio Sound tool: 20 credits per started minute, minimum 20, with the exact cost shown before you approve a run. Sign-in is required to run it; trial credits and credit-pack credits spend on it, and it doesn't count against the premium-voice cap. If ElevenLabs fails, the credits are refunded automatically.",
};

const paidPrivacyFaq: ToolFaq = {
  q: "Are my files uploaded anywhere?",
  a: "Yes, for this tool only: when you approve a run, your audio is sent to ElevenLabs for AI processing and the isolated result comes back to your browser. Unlike the free Studio Sound tools, this one does not run on your device. Nothing is sent before you tap approve.",
};

export function toolPageFaqs(tool: StudioTool): ToolFaq[] {
  const page = TOOL_PAGES[tool.id];
  if (!page) return [];
  if (tool.paid) return [...page.faqs, paidFaq, paidPrivacyFaq];
  return [...page.faqs, freeFaq(tool.name), privacyFaq];
}

export function toolPageSteps(tool: StudioTool): string[] {
  const page = TOOL_PAGES[tool.id];
  if (!page) return [];
  const add =
    page.kind === "own-upload"
      ? "Upload your file in the panel below — it is read on this device, not sent to a server."
      : page.kind === "multi-file"
        ? "Add your files in the panel below (or use a recording you add at the top of the page)."
        : "Add a recording at the top of the page: upload audio or video, record with your mic, or pick a clip from your Library if signed in. Up to 15 minutes and 50 MB.";
  if (tool.paid) {
    return [
      "Add a recording at the top of the page: upload audio or video, record with your mic, or pick a clip from your Library if signed in. Isolation runs up to 10 minutes per run.",
      page.action,
      "A/B original against isolated, then download WAV or MP3 — or save to your Library and send it to the Timeline.",
    ];
  }
  const finish =
    page.kind === "analysis"
      ? "Read the measurements, download the report or picture if offered, and fix levels with the related tools below."
      : "Preview the result against the original (A/B), then download WAV or MP3 — or save to your Library and send it to the Timeline when signed in.";
  return [add, page.action, finish];
}

/** Same-category neighbours, deterministic, never itself. */
export function relatedTools(tool: StudioTool, count = 3): StudioTool[] {
  const same = STUDIO_TOOLS.filter((t) => t.category === tool.category && t.id !== tool.id);
  const start = Math.max(
    0,
    same.findIndex((t) => STUDIO_TOOLS.indexOf(t) > STUDIO_TOOLS.indexOf(tool)),
  );
  const rotated = [...same.slice(start), ...same.slice(0, start)];
  const out = rotated.slice(0, count);
  if (out.length < count) {
    for (const t of STUDIO_TOOLS) {
      if (out.length >= count) break;
      if (t.id !== tool.id && !out.includes(t)) out.push(t);
    }
  }
  return out;
}

/** JSON-LD for a tool page: WebApplication (free offer) + FAQ. No ratings. */
export function toolPageJsonLd(tool: StudioTool) {
  const page = TOOL_PAGES[tool.id];
  const url = vocalisCanonical(toolPagePath(tool));
  return [
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: `${tool.name} — Vocalis by Verolane`,
      url,
      description: page?.description ?? tool.blurb,
      applicationCategory: "MultimediaApplication",
      operatingSystem: "Web",
      browserRequirements: "Requires JavaScript and a modern web browser.",
      // Paid tools never claim a free offer; credits have no single CAD price.
      ...(tool.paid ? {} : { offers: { "@type": "Offer", price: "0", priceCurrency: "CAD" } }),
      publisher: {
        "@type": "Organization",
        name: "Verolane Digital Solutions",
        url: "https://verolane.ca/",
      },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: toolPageFaqs(tool).map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];
}

/** Free tools that already have their own pages, listed on /tools too. */
export const EXTRA_FREE_TOOLS = [
  {
    name: "Tone & metronome generator",
    path: "/tone-generator",
    category: "Create",
    blurb: "Test tones, sweeps, noise colours and click tracks",
  },
  {
    name: "Teleprompter",
    path: "/teleprompter",
    category: "Create",
    blurb: "Script scrolling at your reading pace, record while you read",
  },
  {
    name: "Audiogram maker",
    path: "/audiogram",
    category: "Create",
    blurb: "Waveform social videos in 9:16, 1:1 or 16:9",
  },
] as const;

export const TOOL_PAGES: Record<string, ToolPageContent> = {
  enhance: {
    title: "Audio Enhancer — Free Podcast Voice Cleanup | Vocalis",
    description:
      "Enhance a rough recording free in your browser: noise gate, clarity EQ, de-ess, compression and loudness normalize to -16 LUFS podcast or -14 streaming, with measured before/after stats.",
    heading: "Audio enhancer",
    intro:
      "Make a rough voice recording sound finished in one chain: rumble cut, noise gate, presence EQ, de-ess lite, compression and loudness normalization, with measured loudness, peak and noise-floor stats before and after. Honest DSP on your device — not AI magic, and it cannot remove noise underneath speech.",
    action:
      "Pick a preset (Podcast, Voiceover, Cleanup strong or Gentle), then tweak noise reduction, clarity and loudness target, or bypass individual stages. The enhanced version re-renders instantly.",
    faqs: [
      {
        q: "What loudness should a podcast be?",
        a: "Apple Podcasts and most podcast apps target about -16 LUFS integrated for stereo speech; Spotify and YouTube normalize around -14 LUFS. The presets land within 0.1 LU of the target, measured to ITU-R BS.1770, with a -1 dB peak ceiling.",
      },
      {
        q: "Can it remove background noise under my voice?",
        a: "The gate quiets the gaps between phrases; noise underneath speech stays. For steady fan or hiss under speech, use the Noise reduction tool, which uses spectral gating.",
      },
    ],
  },
  "repair-chain": {
    title: "One-Click Audio Repair — Fix a Recording Free | Vocalis",
    description:
      "Fix a damaged recording in one pass, free in your browser: de-clip, de-click, hum removal, noise reduction, de-essing and loudness, with a per-stage report of what changed.",
    heading: "One-click repair chain",
    intro:
      "A preset chain that runs the repair tools in the right order — de-clipper, click remover, hum notches, noise reduction, de-esser, optional silence trim, then loudness last — and reports exactly what each stage found and changed. Convenience, not magic: the individual tools give finer control.",
    action:
      "Choose Podcast rescue, Voice note cleanup, Vinyl transfer or Gentle polish, toggle stages on or off, then render and compare before/after stats (loudness, peak, noise floor, clipped %, clicks).",
    faqs: [
      {
        q: "Which preset should I start with?",
        a: "Podcast rescue for spoken recordings, Voice note cleanup for phone memos, Vinyl transfer for record rips with crackle and hum, and Gentle polish when the recording is already decent.",
      },
      {
        q: "Does it trim silences automatically?",
        a: "No — silence trimming changes duration, so it is off in every preset. Tick that stage if you want long pauses shortened as part of the chain.",
      },
    ],
  },
  "silence-trim": {
    title: "Silence Trimmer — Shorten Pauses in Audio Free | Vocalis",
    description:
      "Shorten long pauses in a recording free in your browser. See every detected gap, exact time saved, and A/B the result before downloading. No sign-up, files stay on your device.",
    heading: "Silence trimmer",
    intro:
      "Tighten a rambling recording by shortening long pauses instead of deleting them outright, so speech still breathes. Every gap is listed with timestamps and shaded on the waveform, with the exact time you will save shown before you apply anything.",
    action:
      "Pick Gentle, Standard or Tight, or set the threshold, minimum pause and kept gap yourself. Preview A/B, then download.",
    faqs: [
      {
        q: "Will it cut quiet words or breaths?",
        a: "It is threshold-based, not speech-aware, so very quiet speech below the threshold can be shortened. Check the gap list and A/B preview first, and raise the kept gap if it feels rushed.",
      },
      {
        q: "Is it good for music?",
        a: "Not really — quiet musical passages look like silence to a threshold. It is built for speech: podcasts, narration, interviews and voice notes.",
      },
    ],
  },
  "clip-trim": {
    title: "Audio Trimmer — Cut a Section with Fades Free | Vocalis",
    description:
      "Trim audio online free: drag start/end handles on the waveform, add equal-power fade in/out, loop the selection, and download WAV or MP3. Runs in your browser, no sign-up.",
    heading: "Audio trimmer with fades",
    intro:
      "Cut exactly the section you want from a recording, with draggable waveform handles, typed times, nudge buttons and smooth fade in/out so the cut does not click. The original is never overwritten.",
    action:
      "Drag the handles or type start/end times, set fades up to 5 seconds, play the selection (loop if you like), then preview the exact render and download.",
    faqs: [
      {
        q: "How precise is the trim?",
        a: "Handles move in 0.1-second nudges (Shift for 1 second) and typed times accept seconds or m:ss.t. The render slices the exact samples you selected.",
      },
      {
        q: "Can I trim a video file?",
        a: "Upload a video and its sound is extracted for trimming; you download audio (WAV/MP3). For video editing with captions, use the Vocalis Timeline instead.",
      },
    ],
  },
  "chapter-splitter": {
    title: "Chapter Splitter — Split Audio at Pauses Free | Vocalis",
    description:
      "Split a long recording into chapters at natural pauses, free in your browser. Download a numbered zip, copy YouTube chapter timestamps, or save chapters to your Library.",
    heading: "Chapter splitter",
    intro:
      "Turn one long recording into chapters by detecting the long pauses between sections. Rename chapters, play each one, download a numbered zip with a chapters.txt, or copy YouTube-format timestamps for a video description.",
    action:
      "Set the minimum pause and minimum chapter length, review the detected chapters and titles, then download the zip or copy the timestamps.",
    faqs: [
      {
        q: "How does it decide where chapters break?",
        a: "Interior pauses at or above your minimum (default 2 seconds) become candidate breaks at the pause midpoint, accepted only when both neighbouring chapters meet the minimum length. It is pause-based, not speech-aware.",
      },
      {
        q: "Can chapters go inside one MP3 instead?",
        a: "Yes — use the MP3 chapter markers tool to embed ID3 chapters that podcast and audiobook apps can jump to, instead of separate files.",
      },
    ],
  },
  "speed-change": {
    title: "Audio Speed Changer — 0.5x to 2x, Keep Pitch | Vocalis",
    description:
      "Speed up or slow down audio free in your browser, keeping pitch or shifting it. Target-length mode computes the exact speed. Download WAV/MP3, no sign-up.",
    heading: "Audio speed changer",
    intro:
      "Make a recording faster or slower from 0.5x to 2x. Keep-pitch mode time-stretches so voices stay natural; pitch-shift mode resamples for the classic chipmunk or deep-voice effect. Or type the length you need and let it compute the speed.",
    action:
      "Drag the speed slider, tap a preset, or enter a target length. The new duration is shown before you render.",
    faqs: [
      {
        q: "Will voices sound natural at 1.5x?",
        a: "Keep-pitch uses overlap-add time-stretching, which is clean at modest changes and gets artefacts past about 1.5x or under 0.7x. The tool says so plainly — preview before you commit.",
      },
      {
        q: "Can I fit audio to an exact length?",
        a: "Yes, target-length mode computes the speed. If the target needs a speed outside 0.5x–2x it clamps and tells you the duration you will actually get.",
      },
    ],
  },
  "pitch-shift": {
    title: "Pitch Shifter — Semitones Up or Down Free | Vocalis",
    description:
      "Shift audio pitch by semitones without changing length, free in your browser. Presets, fine half-step control, frequency multiplier readout, WAV/MP3 download.",
    heading: "Pitch shifter",
    intro:
      "Raise or lower pitch by up to an octave in half-semitone steps while the duration stays exactly the same. Handy for matching a backing track key or making a voice deeper or higher for effect.",
    action:
      "Pick a preset (-5, -2, +2, +5, +12 semitones) or drag the slider; the frequency multiplier and unchanged duration are shown before rendering.",
    faqs: [
      {
        q: "Does it change voice character?",
        a: "Yes — formants shift with pitch, so a voice sounds like a different-sized person, not just a retuned one. Extreme shifts also add stretching artefacts.",
      },
      {
        q: "Is this a voice changer?",
        a: "No. To convert your performance into a different voice identity, use the Vocalis Voice changer, which uses speech-to-speech conversion.",
      },
    ],
  },
  "effects-rack": {
    title: "Reverb & Echo Effects — Free Online Audio FX | Vocalis",
    description:
      "Add reverb (small room to cathedral), echo, slapback or old-radio effect to audio free in your browser, with mix, size and decay controls and WAV/MP3 download.",
    heading: "Effects rack: reverb, echo, old radio",
    intro:
      "Generated spaces and echoes for voice and music: Small room, Hall, Cathedral and Stadium PA reverbs, Cave echo and Slapback delays, and a band-limited Old radio. The tail is rendered past the end of your clip so nothing gets cut off.",
    action:
      "Choose a preset, set the mix, then size/decay for reverb or delay/feedback for echo. A/B against the dry original.",
    faqs: [
      {
        q: "Are these real hall recordings?",
        a: "No — they are generated Freeverb-style spaces, honestly labelled. They sound convincing for voice work but are not convolution recordings of real rooms.",
      },
      {
        q: "Why is the result longer than my clip?",
        a: "Reverb and echo tails ring past the end; the render extends (up to 8 seconds of tail) so the decay finishes naturally instead of chopping off.",
      },
    ],
  },
  eq: {
    title: "5-Band EQ — Free Online Equalizer for Voice | Vocalis",
    description:
      "Shape bass, mud, voice body, clarity and air with a free 5-band equalizer in your browser. Live response curve, voice presets, WAV/MP3 download, no sign-up.",
    heading: "5-band EQ",
    intro:
      "A voice-first equalizer: low shelf for weight, 300 Hz for mud, 1 kHz for body, 3.5 kHz for clarity and a 10 kHz shelf for air, each ±12 dB. The response curve is computed from the same filters that render your audio, so what you see is what you get.",
    action:
      "Start from Voice clarity, Warm narrator, Bright/airy, Bass boost, De-mud or Podcast, then move bands; moving off a preset labels it custom.",
    faqs: [
      {
        q: "How do I fix a muddy voice?",
        a: "Try the De-mud preset, or cut 300 Hz a few dB before boosting clarity. Cutting the problem is usually cleaner than boosting everything else.",
      },
      {
        q: "Will boosting clip my audio?",
        a: "The render passes a -1 dB limiter ceiling, so boosts squash rather than clip — but heavy boosting still changes dynamics. Flat is an exact copy.",
      },
    ],
  },
  "reverse-loop": {
    title: "Reverse & Loop Maker — Backwards Audio Free | Vocalis",
    description:
      "Reverse audio or loop it seamlessly up to 20 times, free in your browser. Ping-pong loops, join crossfades, auto-trim silent edges, WAV/MP3 download.",
    heading: "Reverse & loop maker",
    intro:
      "Play a recording backwards sample-exactly, or loop it 2–20 times with equal-power crossfade joins so repeats do not click. Ping-pong mode alternates forward and reversed passes, and silent head/tail can be auto-trimmed first.",
    action:
      "Choose Loop or Reverse, set repeats and join crossfade, toggle ping-pong and auto-trim, and check the exact output duration before rendering.",
    faqs: [
      {
        q: "How seamless is the loop?",
        a: "Joins crossfade up to 500 ms, which hides clicks. It cannot harmonize mismatched pitches or tempos — pick a section that already loops well for best results.",
      },
      {
        q: "What does auto-trim remove?",
        a: "Near-silent head and tail below -50 dBFS, keeping a 10 ms pad. It is threshold-based, and an all-silent clip is never trimmed away.",
      },
    ],
  },
  "stereo-tools": {
    title: "Stereo Tools — Width, Balance, Channel Modes | Vocalis",
    description:
      "Adjust stereo width and balance, swap channels or extract left/right/mono, free in your browser. Phase correlation meter warns about mono cancellation.",
    heading: "Stereo tools",
    intro:
      "One width knob (0% mono to 200% extra wide), balance, and channel modes — keep, swap, left only, right only, mono mix — with before/after level meters and a phase correlation readout so you can see mono problems coming.",
    action:
      "Set width and balance, pick a channel mode, and watch correlation: negative values warn the mix will partly cancel on mono speakers.",
    faqs: [
      {
        q: "What does phase correlation mean?",
        a: "+1 means both channels are identical (mono), 0 means unrelated, and negative means opposite polarity, which cancels when folded to mono. The meter shows it before and after.",
      },
      {
        q: "My recording is mono — can I widen it?",
        a: "Width needs a stereo difference to work with. The Stereo imager offers an optional Haas delay widener for mono sources, labelled honestly as phasey.",
      },
    ],
  },
  "vocal-remover": {
    title: "Vocal Remover — Karaoke Backing Track Free | Vocalis",
    description:
      "Remove centre vocals for a karaoke backing, or extract the centre vocal, free in your browser. Mid/side processing with honest limits and mono-source protection.",
    heading: "Vocal remover / centre extractor",
    intro:
      "Mid/side arithmetic that removes what sits in the centre of a stereo mix (usually the lead vocal) for a karaoke backing, or extracts that centre as a dual-mono vocal. It is not AI separation, and the page says exactly what that means.",
    action:
      "Choose Remove centre or Extract centre, blend how much centre remains, and check the centre-vs-side energy readout before rendering.",
    faqs: [
      {
        q: "Why is the bass gone too?",
        a: "Bass and kick are usually centred, so they are removed with the vocal. Stereo reverb on the vocal also remains. That is the honest limit of centre removal.",
      },
      {
        q: "It will not let me remove vocals from my file — why?",
        a: "Your source is mono or dual-mono, so removing the centre would cancel everything to silence. The tool blocks that instead of handing you a silent file; extract mode still works.",
      },
    ],
  },
  compressor: {
    title: "Audio Compressor — Even Out Levels Free | Vocalis",
    description:
      "Compress voice recordings free in your browser: threshold, ratio, attack, release, knee and makeup, with measured gain reduction and loudness before/after.",
    heading: "Compressor",
    intro:
      "A feed-forward compressor with soft knee and stereo-linked detection for evening out loud and quiet speech. Presets from Gentle levelling to Limiter-ish, a gain-reduction graph, and a matched-loudness warning so louder does not fool you into thinking better.",
    action:
      "Start with Podcast voice, watch max/average gain reduction, and set makeup gain (or auto). Compare A/B at matched loudness.",
    faqs: [
      {
        q: "How much gain reduction is too much?",
        a: "For speech, peaks of 3–6 dB of reduction with the average near 1–2 dB is a sane starting point. Constant heavy reduction pumps and flattens the voice.",
      },
      {
        q: "Compressor or voice leveller?",
        a: "A compressor reacts in milliseconds to peaks; the Voice leveller rides overall level slowly over seconds. Quiet-guest interviews usually want the leveller first.",
      },
    ],
  },
  deesser: {
    title: "De-Esser & Breath Control — Tame Harsh S Sounds | Vocalis",
    description:
      "Reduce harsh sibilance and loud breaths free in your browser. Split-band de-essing with measured reduction, breath detection with timestamps, WAV/MP3 download.",
    heading: "De-esser & breath control",
    intro:
      "Split-band de-essing that only ducks the sibilant band when s sounds spike, plus heuristic breath detection that lists likely breaths with timestamps and reduces them by an amount you choose — reduced, never removed.",
    action:
      "Pick Gentle, Standard or Strong, set amount/threshold/split frequency, toggle breath control and its reduction, then A/B.",
    faqs: [
      {
        q: "How do I know it is not dulling my voice?",
        a: "The readout shows maximum and average reduction and how much of the clip is active. If reduction is active most of the time, raise the threshold — it should only catch s peaks.",
      },
      {
        q: "Are all detected breaths really breaths?",
        a: "Detection is heuristic: quiet, high-frequency bursts between louder speech. Quiet words can be flagged and overlapping breaths missed, which is why reduction is gentle and adjustable.",
      },
    ],
  },
  "noise-reduction": {
    title: "Noise Reduction — Remove Fan & Hiss Free | Vocalis",
    description:
      "Reduce steady background noise like fans, hiss and air conditioning free in your browser with spectral gating. Residual preview shows exactly what was removed.",
    heading: "Noise reduction",
    intro:
      "Classic spectral gating for steady noise — fans, hiss, air conditioning, traffic hum — with the noise profile learned from your quietest frames or an opening sample you choose. The residual preview plays what was removed, so you can hear if voice is being eaten.",
    action:
      "Pick Gentle, Standard or Strong, or set amount and sensitivity. If clear voice appears in the residual, back the settings off.",
    faqs: [
      {
        q: "Is this AI noise removal?",
        a: "No — it is classic spectral gating, honestly labelled. It works well on steady noise and poorly on changing sounds like passing cars or other voices.",
      },
      {
        q: "My voice sounds watery after — why?",
        a: "Strong settings with wall-to-wall speech poison the automatic noise profile. Use the opening-sample profile from a quiet moment, or lower the amount.",
      },
    ],
  },
  "audio-joiner": {
    title: "Audio Joiner — Merge Clips with Crossfades | Vocalis",
    description:
      "Join up to 50 audio clips into one file free in your browser, with silence gaps or crossfades between joins and optional loudness matching to one target.",
    heading: "Audio joiner",
    kind: "multi-file",
    intro:
      "Combine clips in order with a silence gap or an equal-power crossfade at each join, and optionally loudness-match every clip to the same LUFS target so episodes or chapters sit at one level. Mixed sample rates and mono/stereo are unified automatically.",
    action:
      "Add clips by upload, from the recording above, or from your Library; reorder them, set each join, and check the exact joined duration.",
    faqs: [
      {
        q: "What happens with different sample rates?",
        a: "Clips are resampled to the highest rate present and mono is duplicated if any clip is stereo. The panel states when this happens.",
      },
      {
        q: "How exact is loudness matching?",
        a: "Each clip is measured to BS.1770 LUFS and gained toward the target (clamped ±24 dB). Very quiet clips may hit the -1 dB ceiling before reaching the target, and the applied gains are listed.",
      },
    ],
  },
  "hum-remover": {
    title: "Hum Remover — 50/60 Hz Mains Buzz Fix Free | Vocalis",
    description:
      "Remove electrical hum and buzz free in your browser with notch filters at 50 or 60 Hz and harmonics. Automatic detection suggests which mains frequency you have.",
    heading: "Hum remover",
    intro:
      "A cascade of notch filters at the mains fundamental and its harmonics — 60 Hz for Canada/US, 50 Hz for Europe — with a detection readout that estimates your hum level and suggests the right frequency. Better than broad noise reduction for electrical buzz.",
    action:
      "Check the detection suggestion, pick Gentle/Standard/Strong, and adjust harmonics, Q and depth. A/B to confirm the buzz is gone and the voice is intact.",
    faqs: [
      {
        q: "50 Hz or 60 Hz?",
        a: "North America uses 60 Hz mains; most of Europe uses 50 Hz. The detector measures both harmonic series and suggests one, with a one-tap switch.",
      },
      {
        q: "Will notches hurt my voice?",
        a: "Narrow notches cut whatever sits exactly at those frequencies, including a little voice fundamental. Standard settings keep that inaudible for speech; very wide notches can ring.",
      },
    ],
  },
  spectrogram: {
    title: "Spectrogram & Audio Analysis — Free Online | Vocalis",
    description:
      "See a spectrogram of your audio and measure peak, RMS, LUFS, clipping, DC offset, spectral centroid and stereo correlation, free in your browser.",
    heading: "Spectrogram & audio analysis",
    kind: "analysis",
    intro:
      "A frequency-over-time picture of your recording plus measured readouts: peak, RMS, integrated LUFS, crest factor, strongest frequency, centroid, rolloff, DC offset, clipping count and stereo correlation. Click the picture to seek and play from there.",
    action:
      "Adjust FFT size for time vs frequency detail and the colour floor/ceiling, then click the spectrogram to audition moments. Download the picture as PNG.",
    faqs: [
      {
        q: "What FFT size should I use?",
        a: "Small sizes (512–1024) show timing detail like clicks; large sizes (4096–8192) resolve low frequencies and harmonics. It is a trade-off, and the panel explains it.",
      },
      {
        q: "Is my audio clipping?",
        a: "The analysis counts full-scale samples and their percentage. Any sustained clipping is worth fixing at the source or with the De-clipper.",
      },
    ],
  },
  ringtone: {
    title: "Ringtone Maker — 40-Second Loop, Free | Vocalis",
    description:
      "Make a phone ringtone from any audio free in your browser: pick up to 40 seconds, loop crossfade, loudness normalize, MP3/WAV download with honest install steps.",
    heading: "Ringtone maker",
    intro:
      "Pick the best 40 seconds (the iPhone limit), add fades and a tail-into-head loop crossfade so it repeats cleanly, and normalize loudness so it is actually audible. Exports MP3/WAV with plain install instructions for Android and iPhone.",
    action:
      "Drag the selection or tap 15/30/40-second presets, set fades and loop crossfade, preview looping, then download.",
    faqs: [
      {
        q: "Can I download an .m4r for iPhone?",
        a: "Not directly — there is no AAC encoder in the browser tool, and renaming an MP3 to .m4r does not work. The install card gives the GarageBand and computer routes that do work.",
      },
      {
        q: "Why 40 seconds maximum?",
        a: "That is Apple's ringtone limit; keeping selections at or under 40 seconds means the file stays valid on both Android and iPhone routes.",
      },
    ],
  },
  "bpm-key": {
    title: "BPM & Key Detector — Tempo and Key Free | Vocalis",
    description:
      "Detect tempo (BPM) and musical key from audio free in your browser, with confidence, half/double alternatives, tap tempo, and a metronome handoff.",
    heading: "BPM & key detection",
    kind: "analysis",
    intro:
      "Estimates tempo from onset patterns and key from a chromagram, with confidence scores and honest ambiguity: half/double-time alternatives are named, and the top three key candidates are shown with pitch-class bars. Includes tap tempo and a one-click metronome at the detected BPM.",
    action:
      "Run the analysis (first 120 seconds), check confidence and alternatives, or tap along to measure tempo yourself.",
    faqs: [
      {
        q: "Why does it say 70 BPM when the song feels like 140?",
        a: "Tempo detection has a classic half/double ambiguity. The tool shows both alternatives; pick the one that matches how you count the beat.",
      },
      {
        q: "Does it work on speech?",
        a: "Not reliably — it needs musical onsets and pitched content. Speech, podcasts and ambient recordings will produce low-confidence guesses, labelled as estimates.",
      },
    ],
  },
  "audio-converter": {
    title: "Audio Converter — WAV to MP3 Batch, Free | Vocalis",
    description:
      "Convert up to 20 audio or video files to WAV (16/24-bit) or MP3 (64–320 kbps) free in your browser, with sample-rate, mono/stereo and loudness options.",
    heading: "Audio converter",
    kind: "multi-file",
    intro:
      "Batch-convert files on your device: WAV 16/24-bit or MP3 from 64 to 320 kbps, sample rates from 8 to 48 kHz, mono or stereo, optional -14 LUFS normalization. Video files contribute their audio track. Nothing is uploaded.",
    action:
      "Add up to 20 files, choose format/bitrate/rate, check estimated sizes, convert, then download individually or as a zip.",
    faqs: [
      {
        q: "Can it make AAC, FLAC or OGG?",
        a: "No — only WAV and MP3 are offered, and the page says so. MP3 is lossy; WAV is the safe archival choice.",
      },
      {
        q: "Does converting to a higher sample rate improve quality?",
        a: "No. Upsampling adds no detail that was not captured. Convert down for smaller files, or match the rate your destination expects (44.1 kHz for ACX, 48 kHz for video).",
      },
    ],
  },
  "lrc-maker": {
    title: "LRC Maker — Synced Karaoke Lyrics Free | Vocalis",
    description:
      "Create synced .lrc karaoke lyrics by tapping along to your audio, free in your browser. Import LRC/SRT/VTT, export LRC, SRT or VTT, send captions to Timeline.",
    heading: "Karaoke lyrics / LRC maker",
    intro:
      "Paste lyrics one line per row, play the audio, and stamp each line as it is sung. Edit times, nudge by tenths, preview karaoke highlighting, then export a standard .lrc file (or SRT/VTT subtitles) for players that show synced lyrics.",
    action:
      "Paste lyrics, press play, and tap Stamp (or Space) on each line. Fix any line's time by typing, then export.",
    faqs: [
      {
        q: "Are word-by-word timings included?",
        a: "Enhanced LRC word timings are optional and estimated from line length, labelled as estimates in the file itself — they are not measured from the audio.",
      },
      {
        q: "Can I import existing subtitles?",
        a: "Yes — .lrc, .srt and .vtt files import, repeated LRC stamps expand, and metadata tags are handled instead of becoming lyric lines.",
      },
    ],
  },
  "tag-editor": {
    title: "MP3 Tag Editor — ID3 Title, Artist, Cover Art | Vocalis",
    description:
      "Edit MP3 ID3 tags and WAV INFO metadata free in your browser: title, artist, album, track, year, genre, comment and cover art, with audio frames kept byte-exact.",
    heading: "Metadata tag editor",
    kind: "own-upload",
    intro:
      "Read and rewrite the tags inside an MP3 (ID3v2) or WAV (LIST INFO) file: title, artist, album, track, year, genre, comment and cover art. The audio itself is copied byte-exact — only the tag block changes — and the result is re-parsed to prove it.",
    action:
      "Upload an MP3 or WAV, edit the fields or cover, then download the tagged file or a tag-stripped copy.",
    faqs: [
      {
        q: "Does re-tagging re-encode my audio?",
        a: "No. MP3 audio frames and WAV audio chunks are copied byte-for-byte; only metadata is rewritten, so there is zero quality loss.",
      },
      {
        q: "Why does my WAV cover art not show in some players?",
        a: "WAV INFO tags have no standard cover-art field and some players ignore them. MP3 with ID3 APIC cover is the safer choice for artwork.",
      },
    ],
  },
  "loudness-timeline": {
    title: "LUFS Loudness Meter — True-Peak Estimate Free | Vocalis",
    description:
      "Measure integrated LUFS, momentary/short-term loudness over time, loudness range and estimated true peak against -14/-16/-23 targets, free in your browser.",
    heading: "Loudness timeline & true-peak meter",
    kind: "analysis",
    intro:
      "A loudness graph over time (momentary and short-term LUFS) with gated integrated loudness to BS.1770, loudness-range estimate, sample peak and an estimated true peak from 4x oversampling. A plain verdict tells you if you pass YouTube (-14), podcast (-16) or broadcast (-23) targets.",
    action:
      "Pick a target, read the verdict, click the graph to hear loud moments, and download the CSV or PNG for your records.",
    faqs: [
      {
        q: "What is true peak and why estimate it?",
        a: "True peak is the level between samples after digital-to-analogue conversion, which can exceed the sample peak and clip on playback. The 4x oversampled estimate is labelled an estimate, not a certified meter.",
      },
      {
        q: "My file is louder than -14 LUFS — is that bad?",
        a: "Platforms turn loud audio down to their target, so extra loudness buys nothing and can cost dynamics. The verdict explains the direction to fix.",
      },
    ],
  },
  declipper: {
    title: "De-Clipper — Repair Clipped Audio Free | Vocalis",
    description:
      "Detect and repair flat-topped clipped peaks free in your browser. Clipped spans shaded on the waveform, interpolation rebuild, residual preview, WAV/MP3 download.",
    heading: "De-clipper / clip repair",
    intro:
      "Finds flat-topped runs where the waveform slammed into the ceiling, shades them red, and rebuilds plausible peaks by interpolation between the unclipped shoulders. An estimate, not recovery — severe clipping stays distorted, and re-recording quieter is the real fix.",
    action:
      "Check the severity readout, pick Gentle/Standard/Strong, set strength and headroom, then compare A/B and the residual.",
    faqs: [
      {
        q: "Can clipped audio be fully restored?",
        a: "No — the original peaks were never recorded. Interpolation estimates a believable shape and removes much of the crunch, but heavy clipping remains audible.",
      },
      {
        q: "Why does it flag my loud master?",
        a: "Masters pushed near 0 dBFS contain flat runs that may not be audible distortion. Raise the detection threshold or use Gentle if the readout looks worse than it sounds.",
      },
    ],
  },
  declicker: {
    title: "Click & Pop Remover — Declick Audio Free | Vocalis",
    description:
      "Remove clicks, pops and crackle from recordings and vinyl transfers free in your browser, with detected-click timestamps and a residual preview of what was removed.",
    heading: "Click & pop remover",
    intro:
      "Statistical click detection that finds short spikes — mouth clicks, pops, vinyl crackle — and interpolates over them. The residual preview should contain only clicks; if you hear drums or consonants there, sensitivity is too high.",
    action:
      "Pick Gentle/Standard/Strong, check the click count and timestamps, listen to the residual, then render.",
    faqs: [
      {
        q: "Will it eat drum hits or sharp consonants?",
        a: "It can at high sensitivity, because drums look like clicks to a detector. The max click length keeps longer sounds, and the residual preview lets you verify.",
      },
      {
        q: "What about constant crackle?",
        a: "Dense crackle merges into spans longer than the max click length and is kept. Vinyl preset settings in the repair chain combine declicking with gentle noise reduction for that case.",
      },
    ],
  },
  "acx-check": {
    title: "ACX Audiobook Checker — RMS, Peak, Noise Floor | Vocalis",
    description:
      "Check an audiobook chapter against ACX specs free in your browser: RMS -23 to -18 dB, peak, noise floor, room tone, sample rate — plus one-click level fix.",
    heading: "ACX / Audible audiobook checker",
    intro:
      "Measures your chapter against ACX's published submission specs — RMS between -23 and -18 dB, peak at or below -3 dB, noise floor at or below -60 dB, 44.1 kHz, head/tail room tone — with pass/warn/fail per check and a one-click fix for levels and format. A measurement aid, not official ACX certification.",
    action:
      "Review each check, then use Fix to ACX to resample, trim/pad room tone and set RMS to -20.5 dB, and re-check the verdict before exporting MP3.",
    faqs: [
      {
        q: "Does passing here guarantee ACX acceptance?",
        a: "No. ACX also judges performance, room-tone consistency and other rules a meter cannot. This checks the measurable specs so technical rejection is unlikely.",
      },
      {
        q: "The fix added silence — is that room tone?",
        a: "Pads are digital silence, not recorded room tone, and a strict reviewer could flag the difference. Recording real room tone at the head and tail is better when you can.",
      },
    ],
  },
  "batch-normalize": {
    title: "Batch Loudness Normalizer — Many Files, One Level | Vocalis",
    description:
      "Normalize up to 20 audio files to one loudness target free in your browser: podcast -16, YouTube -14, broadcast -23 LUFS or ACX RMS, with before/after table and zip.",
    heading: "Batch loudness normalizer",
    kind: "multi-file",
    intro:
      "Bring a whole season of episodes or a book of chapters to one loudness target in a single pass. Every file is measured, gained, re-measured, and listed before→after; files that cannot reach the target are flagged with the reason instead of being squashed silently.",
    action:
      "Queue up to 20 files, choose a target, normalize all, then download individually, as a zip, or save all to your Library.",
    faqs: [
      {
        q: "Does it change dynamics?",
        a: "No — it applies one static gain per file through a peak ceiling. Compression and levelling are separate tools if a file needs them.",
      },
      {
        q: "Why did one file miss the target?",
        a: "Peak-bound files hit the ceiling before reaching the loudness target, and silent files are copied unchanged. Both cases are flagged in the table with the reason.",
      },
    ],
  },
  saturation: {
    title: "Saturation & Warmth — Tape, Tube, Exciter Free | Vocalis",
    description:
      "Add tape warmth, tube glow, exciter air or console drive to audio free in your browser, with level-matched A/B, distortion estimate and band-energy readout.",
    heading: "Saturation & warmth",
    intro:
      "Harmonic colour on purpose: Tape warmth, Tube glow (even harmonics), an Exciter that saturates only the top band for air, and Console drive. Auto level-match keeps A/B honest, and a distortion estimate plus band-energy bars show what the drive actually added.",
    action:
      "Pick a mode, set drive and mix, adjust tone, and compare at matched loudness. Subtle settings are usually the right ones for voice.",
    faqs: [
      {
        q: "How much drive is too much?",
        a: "Watch the distortion estimate and trust level-matched A/B. If B only sounds better with level-match off, it is just louder, not warmer.",
      },
      {
        q: "What does oversampling do?",
        a: "Saturation creates harmonics that can alias back as fizz. 2x/4x oversampling reduces that; it is a simple implementation, so it reduces rather than eliminates aliasing.",
      },
    ],
  },
  multiband: {
    title: "Multiband Compressor — Lows, Mids, Highs Free | Vocalis",
    description:
      "Compress low, mid and high bands separately free in your browser, with per-band threshold/ratio/gain, solo, gain-reduction meters and broadcast presets.",
    heading: "Multiband compressor",
    intro:
      "Three bands split at 250 Hz and 4 kHz, each with its own threshold, ratio and gain — tame boomy lows without dulling the voice, or control harsh highs without touching the body. Solo a band to hear exactly what it contains.",
    action:
      "Start from Podcast voice, Broadcast, Gentle glue or Bass control; watch per-band gain reduction and solo bands to check your work.",
    faqs: [
      {
        q: "When is multiband better than a normal compressor?",
        a: "When one frequency range misbehaves — boomy proximity effect, harsh top end — while the rest is fine. For overall level evening, the single-band Compressor or Voice leveller is simpler.",
      },
      {
        q: "Can it make things worse?",
        a: "Yes — crossover bands are phase-shifted, so heavy per-band gains can colour the joins at 250 Hz and 4 kHz. The tool warns when gain reduction gets heavy.",
      },
    ],
  },
  "voice-leveller": {
    title: "Voice Leveller — Even Out Quiet & Loud Speakers | Vocalis",
    description:
      "Automatically ride speech levels to a loudness target free in your browser. Fixes quiet guests and loud hosts, freezes in pauses, shows the gain curve.",
    heading: "Voice leveller",
    intro:
      "Slow automatic gain riding that brings quiet and loud speech toward one loudness target without pumping — the fix for a quiet guest and a loud host. It freezes during pauses so room noise does not swell, and the gain curve is drawn before you render.",
    action:
      "Pick Podcast, Interview, Gentle or Strong, set target and range, and check max gain up/down and the frozen percentage.",
    faqs: [
      {
        q: "Leveller or compressor?",
        a: "The leveller moves a fader slowly over seconds; a compressor reacts to peaks in milliseconds. Interviews with mismatched levels want the leveller; punch and peak control want the compressor.",
      },
      {
        q: "Why did very quiet speech not come up?",
        a: "Speech far below the target is treated like a pause and frozen, to avoid riding up noise. Lower the target or clean the recording first; the frozen percentage readout shows how much was held.",
      },
    ],
  },
  "mp3-chapters": {
    title: "MP3 Chapter Markers — Embed ID3 Chapters Free | Vocalis",
    description:
      "Embed chapter markers inside one MP3 free in your browser. Paste YouTube timestamps or auto-detect from pauses; audio frames stay byte-exact, round-trip verified.",
    heading: "MP3 chapter markers",
    kind: "own-upload",
    intro:
      "Write real ID3 CHAP/CTOC chapter frames into an MP3 so podcast and audiobook apps can jump between chapters in a single file. Paste timestamp lines, import chapters.txt, or auto-detect from long pauses — then the finished file is re-parsed in the panel to prove the chapters stuck.",
    action:
      "Upload an MP3 (or render the recording above), build the chapter list, fix any validation errors, embed, and download.",
    faqs: [
      {
        q: "Which players show embedded chapters?",
        a: "Apple Podcasts, Overcast, Pocket Casts and most audiobook players read ID3 chapters. Some players ignore them entirely; YouTube still wants timestamps in the description.",
      },
      {
        q: "Does embedding re-encode my MP3?",
        a: "No — audio frames are copied byte-exact and existing tags are preserved. Only the ID3 chapter frames are added or replaced.",
      },
    ],
  },
  "dynamic-eq": {
    title: "Dynamic EQ — Cut Harshness Only When Loud | Vocalis",
    description:
      "Dynamic EQ free in your browser: boom, mud and harshness bands that cut or boost only when that frequency gets loud, leaving quiet passages untouched.",
    heading: "Dynamic EQ",
    intro:
      "Three bands — boom, mud and harshness — that move only while that region is loud, then get out of the way. The narrow tool for a voice that is fine until it gets brittle at full volume, where a static EQ cut would dull everything.",
    action:
      "Start with De-harsh, Podcast polish, Bass tame or Gentle; set each band's threshold and maximum move, and watch the movement meters.",
    faqs: [
      {
        q: "Dynamic EQ or de-esser?",
        a: "A de-esser targets sibilance specifically. Dynamic EQ handles broader regions — harsh presence, mud, boom — that only misbehave at higher levels.",
      },
      {
        q: "Why is the cut at the centre frequency smaller than set?",
        a: "The extracted band's magnitude at its exact centre is slightly under unity, so the effective cut there is a little less than the maximum-move figure. Meters report band movement honestly.",
      },
    ],
  },
  "noise-gate": {
    title: "Noise Gate / Expander — Quiet the Gaps Free | Vocalis",
    description:
      "Gate room noise between phrases free in your browser: threshold with auto-suggestion, hold, hysteresis, lookahead, expander mode and residual preview.",
    heading: "Noise gate / expander",
    intro:
      "Quiets the gaps between phrases with a proper gate state machine — attack, hold, release, hysteresis to prevent chatter, and lookahead so word starts are not clipped. Expander mode reduces gradually instead of switching. Auto-threshold reads your measured noise floor.",
    action:
      "Try Podcast gate or Gentle expander, apply the auto-threshold suggestion, and check the reduction graph and percentage gated.",
    faqs: [
      {
        q: "Gate or noise reduction?",
        a: "A gate only quiets gaps; noise under speech passes with the speech. Spectral Noise reduction is the tool for steady noise underneath the voice.",
      },
      {
        q: "Words sound chopped at the ends — why?",
        a: "The threshold is too high, so quiet word tails fall below it. Lower the threshold, lengthen hold/release, or use expander mode for a gentler slope. The residual preview reveals chopped voice.",
      },
    ],
  },
  "stereo-imager": {
    title: "Stereo Imager — Multiband Width & Mono Bass | Vocalis",
    description:
      "Per-band stereo width with mono bass and a mono-compatibility meter, free in your browser. Vectorscope, correlation readout, podcast-safe preset.",
    heading: "Stereo imager",
    intro:
      "Width per band — narrow the lows, widen the highs — with a mono-bass toggle for phone-safe podcasts, centre/side gain, a vectorscope, and a mono-compatibility meter that shows how much level survives folding to one speaker.",
    action:
      "Start from Podcast safe, Wide music, Narrow/centre or Mono check; watch correlation and mono-retained percentage as you move band widths.",
    faqs: [
      {
        q: "Why make the bass mono?",
        a: "Low frequencies carry little stereo information and out-of-phase bass cancels on phones and small speakers. Mono bass keeps podcasts and music solid everywhere.",
      },
      {
        q: "My source is mono — can I widen it?",
        a: "There is no stereo difference to widen. An optional Haas delay widener is offered and labelled phasey, with the meter showing the mono fold-down cost.",
      },
    ],
  },
  "transient-shaper": {
    title: "Transient Shaper — Soften Plosives, Add Punch | Vocalis",
    description:
      "Shape attack and sustain separately free in your browser: soften plosive pops and harsh consonants, or sharpen dull speech and drum hits, level-matched A/B.",
    heading: "Transient shaper",
    intro:
      "Attack and sustain controls driven by fast/slow envelope difference: soften plosive pops and spiky consonants, or sharpen dull speech and add drum punch, while the body of the sound is shaped independently. No threshold to dial in — sensitivity sets how much counts as a transient.",
    action:
      "Try Soften plosives, Speech clarity, Punch or Gentle; check the envelope graph and detected transient count, then A/B level-matched.",
    faqs: [
      {
        q: "Will it fix plosives from a close mic?",
        a: "It softens the spike of p and b pops noticeably, which is often enough. A pop filter and slightly off-axis mic placement prevent them better than any repair.",
      },
      {
        q: "Does it separate drums from voice?",
        a: "No — it is level-based envelope maths, so every sharp start is treated alike. Sibilance specifically belongs to the de-esser.",
      },
    ],
  },
  dereverb: {
    title: "Dereverb — Remove Room Echo Free | Vocalis",
    description:
      "Reduce room echo and reverb tails free in your browser: spectral late-reverb suppression with amount, sensitivity, tail length, RT60 estimate and residual preview.",
    heading: "Dereverb",
    intro:
      "For recordings that sound like a bathroom or hall: the panel tracks the direct voice in each frequency band and turns down the decaying tail the room adds after it, so words stop smearing into the gaps. Presets for gentle cleanup, small rooms and halls, with an estimated room decay (RT60) readout.",
    action:
      "Try Small room first (Hall for big spaces), match tail length to the room, and check the residual preview — it should sound like echoey wash, not clear voice.",
    faqs: [
      {
        q: "Will it make an echoey recording sound dry?",
        a: "It reduces the late tail noticeably, which is most of the smear. Early reflections fused with the voice cannot be separated by spectral suppression, so it will not sound like a treated studio — recording closer to the mic in a softer room still wins.",
      },
      {
        q: "Dereverb or noise reduction?",
        a: "Noise reduction targets steady noise like fans and hiss. Dereverb targets the room's decaying echo after each sound. Echoey and hissy recordings may want gentle amounts of both, dereverb first.",
      },
    ],
  },
  "spectral-repair": {
    title: "Spectral Repair — Remove Beeps & Rings Free | Vocalis",
    description:
      "Paint out a beep, phone ring or chair squeak free in your browser: drag-select it on the spectrogram and interpolate the patch from surrounding audio.",
    heading: "Spectral repair",
    intro:
      "For the one unwanted sound in an otherwise good take: drag a box around the beep, ring or squeak on the spectrogram (time across, pitch up) and the panel interpolates that time-and-frequency patch from the audio around it, feathering the edges so it does not click. Several regions can be repaired in one render, with undo per region.",
    action:
      "Pick a guide (beep, phone ring, chair squeak), drag tight boxes around each unwanted sound, then check the residual preview — it should be mostly the noise, not clear voice.",
    faqs: [
      {
        q: "Can it remove a voice or music in the background?",
        a: "No. It works on narrowband or short sounds that stand out from their surroundings. A voice or music overlapping the wanted sound in time and frequency has nothing clean to interpolate from, and a big box leaves a dull patch.",
      },
      {
        q: "Spectral repair or noise reduction?",
        a: "Noise reduction targets steady noise across the whole clip, like fans and hiss. Spectral repair targets one specific sound at one moment — a beep at 0:42, a ring during one sentence.",
      },
    ],
  },
  "wind-remover": {
    title: "Wind Noise Remover — Dynamic Rumble Cut Free | Vocalis",
    description:
      "Remove wind buffeting and low rumble free in your browser: a dynamic high-pass that rides up only during gusts, with gust timestamps and residual preview.",
    heading: "Wind & rumble remover",
    intro:
      "For outdoor interviews and field recordings: wind lives below about 120 Hz, under the voice, so the panel watches the lows against the voice band and only rides its high-pass cutoff up while a gust is actually blowing. Calm passages keep their warmth instead of being thinned by a fixed steep filter, and a gentle static cut handles steady rumble.",
    action:
      "Try Outdoor interview first (Strong gusts for exposed locations), check the gust list against what you hear, and listen to the residual — mostly low rumble is right, clear voice means the settings are too hot.",
    faqs: [
      {
        q: "Can it fix wind that clipped the microphone?",
        a: "It removes the low-frequency buffeting, which is most of the damage. But wind severe enough to clip creates distortion harmonics up in the voice band that no filter can undo — that part stays. A furry windscreen, sheltering the mic, or turning your back to the wind prevents it next time.",
      },
      {
        q: "Will it thin out a deep voice?",
        a: "Only during gusts, and only as far as the maximum cutoff allows. Deep voices should keep the maximum nearer 200 Hz and use Gentle or Outdoor interview; the residual preview tells you if voice warmth is being removed.",
      },
    ],
  },
  "plosive-remover": {
    title: "Plosive Remover — Fix P-Pop Mic Thumps Free | Vocalis",
    description:
      "Remove p-pop and b-pop mic thumps free in your browser: the low band is attenuated only during detected plosive bursts, with pop timestamps and residual preview.",
    heading: "Plosive (p-pop) remover",
    intro:
      "For speech recorded close to the mic: a plosive pop is a short burst of low-frequency energy when a p or b puff hits the microphone. The panel watches the lows against the voice band and attenuates the low band only during those brief bursts, so the rest of the recording keeps its warmth instead of being thinned by a fixed high-pass.",
    action:
      "Try Standard first (Strong pops for hard thumps), check the detected-pop list against what you hear, and listen to the residual — mostly low thumps is right, clear voice means the settings are too hot.",
    faqs: [
      {
        q: "Can it fix a pop that clipped the microphone?",
        a: "It removes the low-frequency thump, which is most of the damage. A pop severe enough to clip leaves distortion up in the voice band that no low cut can undo — try a second pass, or paint the worst moment out with Spectral repair. A pop filter or angling the mic prevents it next time.",
      },
      {
        q: "Plosive remover or wind remover?",
        a: "Plosive pops are short bursts under about a third of a second. Wind is sustained low rumble over seconds, and this panel deliberately ignores sustained lows — use the Wind & rumble remover for outdoor buffeting.",
      },
    ],
  },
  "auto-eq-voice": {
    title: "Auto EQ for Voice — Balanced Tone Correction Free | Vocalis",
    description:
      "Measure your recording's tone and get a proposed EQ correction toward a balanced voice — boomy, muddy, harsh or dull — free in your browser, sliders adjustable.",
    heading: "Auto EQ for voice",
    intro:
      "Not sure which EQ sliders to move? This panel measures your recording's long-term tone in five bands, compares it with a balanced-voice target, and proposes a correction — with a plain-language diagnosis like boomy lows or a dull top end, only where the measurement supports it. The sliders start at the proposal and stay yours to adjust.",
    action:
      "Read the diagnosis, check the proposed curve, then A/B original against corrected before downloading. If the proposal overshoots your taste, pull the sliders back toward zero — half a correction often sounds more natural than all of it.",
    faqs: [
      {
        q: "Auto EQ or the 5-band EQ?",
        a: "Same five bands and the same rendering underneath. The 5-band EQ is fully manual with presets. Auto EQ measures your actual recording first and proposes where the sliders should go — a starting point, not a verdict. Many people run auto EQ, then fine-tune by ear.",
      },
      {
        q: "Will it fix a bad room or a cheap microphone?",
        a: "Partly. EQ can tame the boomy build-up a corner adds or lift a dull top end, but it cannot remove echo, noise, or distortion that is already recorded — dereverb and noise reduction handle those. It is also tuned for speech; on music the balanced-voice target is the wrong reference.",
      },
    ],
  },
  "room-tone-matcher": {
    title: "Room Tone Matcher — Loopable Ambience Bed Free | Vocalis",
    description:
      "Build a seamless loopable room-tone bed from your recording's quietest section free in your browser, patch edits without dead silence, and fill silent gaps at matched level.",
    heading: "Room tone matcher",
    intro:
      "For podcast and video editors: when you cut a sentence out, the hole drops to dead digital silence and the ear hears it instantly. This panel finds the quietest clean stretch of your recording and tiles that actual room sound into a seamless, loopable bed at the same level, so patches sound like the room between sentences. It can also fill near-silent gaps in the clip itself.",
    action:
      "Check the auto-found quiet section (pick your own start/end if it caught a cough), choose a bed length, render and listen to the looping preview — no click at the join, and it should match the room between sentences. Use the level trim only if the bed sits too loud or quiet under your edit.",
    faqs: [
      {
        q: "What if my recording has no quiet section?",
        a: "The panel uses the quietest stretch it can find and warns you if even that is loud — the bed may then carry faint speech or noise. The reliable fix is recording 5–10 seconds of plain room tone, nobody talking, at the start of every session; run that recording through this panel instead.",
      },
      {
        q: "Room tone matcher or silence trimmer?",
        a: "Different jobs. The silence trimmer shortens long pauses. The room tone matcher creates matching ambience to patch holes where audio was cut out, and fills gaps that dropped to dead silence. Editors often use both: trim the pause, then patch with tone so the join is inaudible.",
      },
    ],
  },
  "dc-offset-fixer": {
    title: "DC Offset Remover & Balance Fixer Free | Vocalis",
    description:
      "Remove DC offset, even out left/right channel balance and check stereo polarity free in your browser, with before/after measurements and A/B preview.",
    heading: "DC offset & balance fixer",
    intro:
      "Some recordings sit off-centre: the whole waveform is shifted away from zero by a constant DC offset, usually from a cheap interface or a faulty transfer. It wastes headroom, makes edits click, and skews loudness meters. This panel measures each channel's offset, peak and RMS, the left/right balance in dB, and the stereo polarity correlation — then subtracts the offset exactly and turns the louder channel down to match.",
    action:
      "Read the diagnosis first — a healthy recording honestly says so and rendering changes nothing. If DC or imbalance is found, leave the fixes ticked, A/B original against corrected, and only tick the polarity flip if the correlation is strongly negative and mono playback sounds hollow.",
    faqs: [
      {
        q: "What causes DC offset, and does removing it change the sound?",
        a: "Usually the recording hardware: a cheap interface, a faulty preamp, or an old transfer can shift the waveform off zero. Removing it subtracts that constant shift, which is inaudible by itself — what you gain is headroom, click-free edits, and honest meters. If you hear a difference, it was probably the balance correction.",
      },
      {
        q: "Should I flip the polarity if the correlation is negative?",
        a: "Only if mono playback sounds thin or hollow, which is the classic symptom of one inverted channel cancelling the other. Some music uses inverted polarity deliberately for width, so the flip is never automatic — it happens only when you tick it, and the A/B lets you judge by ear.",
      },
    ],
  },
  "vocal-pitch-tracker": {
    title: "Vocal Pitch Tracker — Note & Contour Graph Free | Vocalis",
    description:
      "Track the pitch contour of singing or humming free in your browser: median note, reliable range, most-common notes and a CSV export of frequency per frame.",
    heading: "Vocal pitch tracker",
    intro:
      "What note are you actually singing? This panel runs autocorrelation pitch detection over a monophonic recording — a sung line, a hum, or spoken pitch — and draws the contour on a log-frequency graph with note gridlines. You get the median note with its cents deviation, the reliable range, how much of the take was voiced, and the notes you landed on most.",
    action:
      "Use a clean single-voice take with no backing track, pick the range that fits the voice, and read the contour: gaps are unvoiced or unreliable frames. Export the CSV if you want time, frequency, note, cents and confidence for every frame in a spreadsheet.",
    faqs: [
      {
        q: "Why does the contour jump by exactly an octave sometimes?",
        a: "Octave errors are the classic failure of autocorrelation pitch tracking, especially on breathy voices or very harmonic tones where the second harmonic is stronger than the fundamental. The tracker prefers the shortest plausible period and the smoothing filter tames single-frame blips, but a sustained octave jump usually means that stretch really does look like the higher note to the maths — check it against your ear.",
      },
      {
        q: "Can it track a song with instruments, or tell me the key?",
        a: "No — it is monophonic only, so polyphonic music, backing tracks and harmony will confuse it and produce a wandering contour. For the key and tempo of a full song, use the BPM & key detection panel instead; for shifting a recording's pitch, use the Pitch shifter. This tracker answers one question: what pitch is this single voice at, moment by moment?",
      },
    ],
  },
  "mid-side-eq": {
    title: "Mid/Side EQ — Centre & Width Tone Shaping Free | Vocalis",
    description:
      "EQ the centre vocal and the stereo width separately, free in your browser: mid/side 3-band EQ with mono-safe bass and centre clarity presets, solo checks, WAV/MP3 export.",
    heading: "Mid/side EQ",
    intro:
      "A normal EQ treats the whole stereo mix as one sound. Mid/side EQ splits it first: the mid signal is what left and right share — usually the lead vocal and the bass — and the side signal is what differs, the reverb, chorus and wide backing parts. Each gets its own low, mid and high band, so you can lift centre presence without brightening the reverb, or cut wide lows so the bass survives a phone speaker.",
    action:
      "Start from a preset — Centre vocal clarity, Wider chorus or Mono-safe bass — then use the Mid only and Side only diagnostic solos to hear what each half contains before you commit. A/B against the original, check big side boosts in mono, then download or save.",
    faqs: [
      {
        q: "Is this separating the vocal from the music?",
        a: "No — it is tone shaping, not stem separation. Centre content is not perfectly isolated: anything panned partway leaks into both mid and side, so boosting mid presence also lifts whatever else sits near the centre. What it does well is broad balance moves — clearer centre, wider edges, mono-safe lows — without touching the parts you leave flat.",
      },
      {
        q: "Why does the side-only solo sound hollow and phasey?",
        a: "Because the side signal is the difference between left and right, played back anti-phase. On its own it always sounds strange; it is a diagnostic for hearing what lives in the width — reverb tails, backing vocals, stereo effects — not a mix anyone should listen to. Saving and downloading always render the full mix, never the solo.",
      },
    ],
  },
  "clip-sync-finder": {
    title: "Two-Clip Sync Finder — Align Recordings Free | Vocalis",
    description:
      "Find the exact offset between two recordings of the same event, free in your browser: cross-correlation sync, drift check, aligned export and mix preview.",
    heading: "Two-clip sync finder",
    intro:
      "Two recorders, one conversation, and files that start at different moments — the classic double-ender podcast problem. Load your main recording, add the second clip, and this panel cross-correlates the shared audio (a clap, headphone bleed, room sound) to find where clip B sits on clip A's timeline, to the millisecond. It also compares the first and second halves to warn you if the two recorders' clocks drifted apart.",
    action:
      "Add the main recording above, upload clip B in the panel, and tap Find sync. Check the confidence and listen to the aligned mix preview, then download clip B padded or trimmed so it drops straight onto your timeline in sync.",
    faqs: [
      {
        q: "What do the two clips need in common?",
        a: "Shared audible content: a clap both mics heard, bleed from headphones, the same room sound, or both sides of the conversation at different levels. If the clips share nothing audible — two clean, isolated tracks with no bleed — there is nothing to correlate and the finder honestly reports low confidence instead of inventing an offset. Next time, clap once at the start with both recorders running.",
      },
      {
        q: "What does the drift warning mean?",
        a: "Cheap recorders and phones run their clocks slightly fast or slow, so two files can start in sync and end tens of milliseconds apart. The finder measures the offset in each half; if they disagree by more than 20 ms it warns you. A single pad or trim cannot fix drift — stretch the drifting clip with the Speed changer by the reported amount, or re-sync at each edit point.",
      },
    ],
  },
  "loudness-match": {
    title: "Loudness Match — Match Two Clips' Levels Free | Vocalis",
    description:
      "Match one clip's loudness to another, free in your browser: gated BS.1770 LUFS measurement of both clips, static gain through a -1 dB limiter, honest shortfall reporting.",
    heading: "Loudness match",
    intro:
      "A guest track recorded quieter than your host track, a new intro that jumps out against last week's episode — some levels are relative, and no platform target fixes them. Load the reference clip, add the second, and this panel measures both with gated BS.1770 integrated loudness (the LUFS measure podcast platforms use), then gains one to match the other through a -1 dB limiter ceiling.",
    action:
      "Add the reference recording above, upload clip B in the panel, choose which clip moves, and tap Match loudness. Compare the before/after LUFS and peak readouts, A/B the result, then download or save.",
    faqs: [
      {
        q: "Why did it land short of the target loudness?",
        a: "Peaks. The gain is one static move through a -1 dB limiter ceiling: if the clip being raised has loud transients over a quiet body, the limiter ducks around those peaks and the integrated loudness ends up short. The panel reports the shortfall in LU instead of crushing the dynamics to hide it. Compress or de-clip the peaky clip first, then match again — or match in the other direction and bring the louder clip down.",
      },
      {
        q: "How is this different from the batch normalizer or export presets?",
        a: "Those aim every file at a fixed platform target like -16 LUFS podcast or -14 streaming. Loudness match aims one clip at another clip, whatever level that reference happens to be — the right tool when the reference is already finished and must not change. For many files to one target use the Batch loudness normalizer; for a platform level on export, use the export loudness presets.",
      },
    ],
  },
  "eq-match": {
    title: "EQ Match — Match One Clip's Tone to Another Free | Vocalis",
    description:
      "Match one recording's tone to a reference clip, free in your browser: five-band spectrum measurement of both clips, strength control, per-band diagnosis and response curve.",
    heading: "EQ match",
    intro:
      "A guest recorded on a laptop mic next to your studio track, a pickup line cut weeks later on different gear — the levels can match and the tone still gives the edit away. Load the reference clip, add the second, and this panel measures both clips' long-term spectrum in five bands, then EQs the second clip toward the reference's average tone with overall level roughly preserved.",
    action:
      "Add the reference recording above, upload clip B in the panel, and read the per-band diagnosis. Set the strength (70% is a good start), A/B B against the reference and its original, then download or save.",
    faqs: [
      {
        q: "Will this make my guest sound like they used my microphone?",
        a: "Closer in tone, not identical. EQ match moves the average balance of lows, mids and highs toward the reference, but it cannot remove room echo, mic character or a different voice — those are not tone-balance problems. Expect the edit to sit more naturally, not to fool anyone into thinking the setups were the same.",
      },
      {
        q: "Why does similar content matter?",
        a: "The measurement is a long-term average of everything in each clip. If the reference is speech and clip B is mostly music, the correction chases the content difference, not the recording difference. Same voice, similar material and at least a few seconds of clear audio in each clip give the most honest match; the strength slider lets you back off when the result sounds forced.",
      },
    ],
  },
  "vocal-doubler": {
    title: "Vocal Doubler (ADT) — Double-Track One Voice Free | Vocalis",
    description:
      "Artificial double-tracking free in your browser: a modulated delayed copy spread across stereo thickens one vocal take into two, with presets from subtle to wide.",
    heading: "Vocal doubler (ADT)",
    intro:
      "One vocal take that sounds thin next to the track, a chorus that needs width without another performance — artificial double-tracking is the classic fix. This panel delays a copy of your voice by a few milliseconds, wobbles the delay slowly so it never sits still, mixes it under the dry take and offsets left against right, so a single performance sounds like two singers leaning into the same line. Mono recordings come out stereo; stereo keeps its image.",
    action:
      "Add your recording above, pick a preset — Subtle thicken, Classic ADT, Wide chorus-voice or Slapback-ish — then tune delay, wobble depth, mix and width. A/B against the original, check it in mono, then download or save.",
    faqs: [
      {
        q: "Is this the same as recording a real double-track?",
        a: "No — and a real second take still beats it. A true double has tiny differences in timing, pitch and tone that no delay line can invent. ADT fakes the thickness with one performance delayed and modulated; at subtle settings it reads as a bigger voice, at wide settings as an obvious effect. If you can sing or speak the line again, do that and blend the two takes instead.",
      },
      {
        q: "Why does it sound hollow on my phone speaker?",
        a: "Comb filtering. The delayed copy summed back into mono reinforces some frequencies and cancels others, leaving a phasey, hollow tone — worst at longer delays and high mix. Lower the mix or width, shorten the delay, or keep the double for stereo playback only. The panel warns about this because mono is where ADT gives itself away.",
      },
    ],
  },
  "harmony-maker": {
    title: "Harmony Maker — Add Harmony Vocals Free | Vocalis",
    description:
      "Add third, fifth and octave harmony voices to a vocal free in your browser: up to three pitch-shifted harmonies spread across stereo, presets from octave double to choir-ish.",
    heading: "Harmony maker",
    intro:
      "A lead vocal that wants company — a chorus that should lift, a line that begs for a third above. This panel pitch-shifts copies of your voice to fixed musical intervals (octave down, fifth and third below, third and fifth above, octave up — up to three at once), mixes them under the dry take and spreads them across the stereo field. Mono recordings come out stereo; stereo keeps its image. Presets run from a quiet octave double to a wide choir-ish stack.",
    action:
      "Add your recording above, pick a preset or toggle up to three intervals yourself, then set harmony level and stereo spread. A/B against the original, listen for wrong notes where the melody moves against the key, then download or save.",
    faqs: [
      {
        q: "Will the harmonies always fit my song's key?",
        a: "No — honestly, they can't. The interval is fixed, so the harmony follows your melody note-for-note: a third above is always a major third, even where the song wants a minor one, and lines that move against the key produce wrong harmony notes. This is not a key-aware harmonizer and not autotune. It works best on simple, diatonic lines; check each phrase by ear and drop the level where it clashes.",
      },
      {
        q: "Why does the octave harmony sound like a different-sized singer?",
        a: "Formants shift with the pitch. The shifter moves the whole voice up or down, resonances included, so an octave up sounds smaller and brighter (chipmunk-leaning) and an octave down bigger and darker. At low levels under the dry voice it reads as thickness; soloed, nobody would mistake it for a second singer. Thirds and fifths shift formants less and usually sit more naturally.",
      },
    ],
  },
  "reverse-swell": {
    title: "Reverse Swell Maker — Reverse Reverb Free | Vocalis",
    description:
      "Classic reverse reverb free in your browser: the tail swells into each sound instead of trailing it, with presets from subtle glue to a six-second cinematic rise.",
    heading: "Reverse swell maker",
    intro:
      "That ghostly rise before a vocal lands — the sound arriving before it exists — is reverse reverb, and it is simpler than it sounds: reverse the recording, soak it in reverb, reverse it back. The tail that would have trailed each phrase now swells up into it. This panel does exactly that with a generated stereo impulse, mixes the swell under your dry take, and extends the output by the swell length so the first rise has room. Mono recordings come out stereo; stereo keeps its image.",
    action:
      "Add your recording above, pick a preset — Vocal swell, Ghost intro, Cinematic rise or Subtle glue — then tune swell length and mix. A/B against the original, then download or save. Sparse phrases with gaps swell best.",
    faqs: [
      {
        q: "Why does my whole clip sound like wash?",
        a: "Density. Every sound gets its own swell rising into it, so continuous audio — a full mix, non-stop speech, a busy beat — stacks swell on swell until nothing is distinct. The effect was made for sparse material: a single line with silence around it, an intro hit, a reveal. Shorten the swell, drop the mix, or feed it just the phrase you want haunted instead of the whole take.",
      },
      {
        q: "Is this a real room's reverb?",
        a: "No — the impulse is generated decaying noise, darkened so it reads as a smooth wash rather than hiss. It is not a recording of a hall or studio, and nobody would mistake the swell for a recognisable space. That hardly matters here: reversed, what you hear is the shape of the rise, not the room. For ordinary trailing reverb, the Effects rack is the tool.",
      },
    ],
  },
  "freeze-drone": {
    title: "Freeze Drone Maker — Spectral Freeze Pad Free | Vocalis",
    description:
      "Freeze one moment of a recording into a sustained ambient pad or drone, free in your browser: pick the instant, set length, fades and movement, download.",
    heading: "Freeze drone maker",
    intro:
      "Every recording has a moment worth holding — a chord ringing, a vowel at full bloom, the last note before silence. Spectral freeze holds exactly that: one instant is analysed, its spectrum kept, and resynthesis stretches it into a pad that sustains for up to thirty seconds, drifting slowly so it breathes instead of buzzing. Pick the freeze point yourself or auto-pick the loudest moment, add an octave layer for weight or shimmer, or mix the original back over its own drone. Mono recordings render stereo; stereo keeps each channel's frozen spectrum.",
    action:
      "Add your recording above, choose Ambient pad, Dark drone or Bright shimmer, then slide the freeze point to a tonal moment — held notes and chords freeze best. A/B against the original, then download or save.",
    faqs: [
      {
        q: "Why does my drone sound noisy or harsh?",
        a: "Because the moment you froze was. The drone holds that instant's whole spectrum — breath, consonants, room noise and all — sustained. Freeze mid-word on a sibilant and you get a hiss pad; freeze on a held vowel or a ringing chord and you get a pad. Slide the freeze point a fraction of a second and listen again; small moves make a big difference, and the loudest-moment auto-pick is a starting point, not a guarantee.",
      },
      {
        q: "Can it play new notes or follow my song?",
        a: "No — honestly, it cannot. It is a frozen spectrum: one harmony, held. It does not detect your key, invent chords, or follow a melody. What it does well is turn your own sound into a bed that matches your recording's tone exactly, because it literally is your recording, held still. For generated music beds, the built-in sounds are the tool; for harmonies that follow a vocal, the Harmony maker.",
      },
    ],
  },
  "stutter-glitch": {
    title: "Stutter & Glitch Maker — Vocal Chops Free | Vocalis",
    description:
      "Add rhythmic stutter, vocal chops and trance gates to any recording, free in your browser: BPM slices, seeded repeat patterns, pitch-drop and ping-pong repeats.",
    heading: "Stutter & glitch maker",
    intro:
      "The stutter edit is the sound of modern pop and electronic music: a vocal chopped into sixteenth notes, a phrase repeating and dropping in pitch, a pad pulsing through a trance gate. This tool cuts your recording into slices — a musical division at your tempo, or a fixed millisecond length — and repeats a seeded selection of them, one to three times each. Add a gate shape so each slice cuts to silence, pitch-drop repeats like a tape stopping, reverse them, or bounce them left-right. Same seed, same pattern: find a glitch you love and it renders identically every time.",
    action:
      "Add your recording above, pick Vocal chop, Glitch hop, Trance gate or Random chaos, match the BPM to your track, then reroll the seed until the pattern grooves. A/B against the original, then download or save.",
    faqs: [
      {
        q: "Why do some repeats sound ugly or off-beat?",
        a: "Because the pattern is seeded chance, not musical intelligence — it does not listen to your recording, so a repeat can capture a breath, half a consonant, or a slice that starts mid-word. That is the honest trade for instant glitches. Reroll the seed for a different pattern, lower the density so fewer slices repeat, or match the BPM exactly to your track so slices land on the grid instead of across it.",
      },
      {
        q: "Can I get the same pattern again later?",
        a: "Yes — the seed number shown in the panel fully determines the pattern. Same recording, same settings, same seed: identical render, every time. Note the seed (it is also in the saved clip's description) and you can recreate or tweak around a pattern you liked. Rerolling just picks a new seed.",
      },
    ],
  },
  "tape-stop": {
    title: "Tape Stop Effect — Record Stop & Spin-Up Free | Vocalis",
    description:
      "Add a tape stop or record spin-up to any recording, free in your browser: pitch dives with speed, held silence, then spins back up where it stopped.",
    heading: "Tape stop & spin-up",
    intro:
      "The tape stop is the sound of a record player losing power: the music slows, pitch diving lower and lower until it groans to a halt — then, if you want, spins back up and carries on exactly where it stopped. This tool does that to any recording with honest varispeed: pitch follows speed by design, because that dive IS the effect. Choose stop only for a dramatic ending, stop plus spin-up for the classic DJ transition, or spin-up intro to start a track from a standstill. Linear ramps feel mechanical, exponential ramps feel like a real platter coasting down.",
    action:
      "Add your recording above, pick a mode, set the stop point and ramp time, then A/B against the original and download or save.",
    faqs: [
      {
        q: "Why does the pitch drop as it slows?",
        a: "Because that is what tape and vinyl do, and it is the whole point of the effect. This is varispeed — playback rate and pitch move together — not pitch-preserved time-stretch. If you want a constant slower speed with the voice kept intact, that is the Speed changer tool instead.",
      },
      {
        q: "Can it resume exactly where it stopped?",
        a: "Yes — stop plus spin-up mode holds silence for as long as you set, then ramps back to full speed resuming from the exact sample where the slowdown ended, so no content is skipped or repeated. The output length shown in the panel accounts for the ramps and the held silence.",
      },
    ],
  },
  "vinyl-lofi": {
    title: "Vinyl & Lo-Fi Effect — Crackle, Wow & Warmth Free | Vocalis",
    description:
      "Age any recording like dusty vinyl, worn cassette or an old radio, free in your browser: seeded crackle and pops, wow/flutter wobble, warmth and mono blend.",
    heading: "Vinyl & lo-fi maker",
    intro:
      "Some recordings are too clean. This tool ages a clip the way old media does: surface crackle and random pops, wow and flutter bending the pitch as the record warps or the tape drags, warmth rolling off the top end and cutting rumble, saturation glue rounding the peaks, and a mono blend for that single-speaker radio feel. Presets cover dusty vinyl, cassette tape, old radio and lo-fi chill, and every ingredient has its own slider. The crackle is seeded, so the same seed always pops in the same places — reroll until the dust lands where you like it.",
    action:
      "Add your recording above, pick a preset or blend the ingredients, A/B against the original, then download or save.",
    faqs: [
      {
        q: "Is the crackle a real vinyl recording?",
        a: "No — it is synthesized surface noise and seeded pops, generated in your browser. That is the honest trade: it is instant, free, adjustable, and reproducible from the seed number, but it is not a needle on a real pressing, and it cannot add the room or performance an old record captured. Keep crackle moderate and it reads as dust; push it to 100% and it reads as damage, which is sometimes the point.",
      },
      {
        q: "Why does the pitch wobble?",
        a: "That is wow and flutter, done as honest varispeed: playback rate drifts slowly (wow) and quickly (flutter), and pitch follows speed exactly as it does on warped vinyl or tired cassette. Lower the wow slider for a steadier, cleaner age, or raise it for seasick lo-fi. A full stop with pitch diving to a halt is the Tape stop tool instead.",
      },
    ],
  },
  "8d-audio": {
    title: "8D Audio Maker — Rotating Stereo Effect Free | Vocalis",
    description:
      "Make any clip circle the listener with the 8D rotating stereo effect, free in your browser: orbit speed, depth and direction, best on headphones.",
    heading: "8D audio maker",
    intro:
      "8D audio is the headphone effect where the sound seems to orbit your head. This tool builds it honestly: an equal-power auto-pan swings the clip left and right while the far side is delayed a fraction of a millisecond and darkened, the way your head shadows sound from the other side. Choose an orbit speed from a slow drift to a fast spin, set how far it swings, and pick which side it starts on. Mono clips become a moving stereo image; stereo clips keep their content and gain the movement. It is a stereo rotation trick, not true binaural rendering — there are no front/back or height cues — so wear headphones, because on speakers it mostly reads as slow panning.",
    action:
      "Add your recording above, pick a preset or set speed and depth, A/B on headphones, then download or save.",
    faqs: [
      {
        q: "Is this real binaural audio?",
        a: "No — and the panel says so. True binaural rendering uses a measured head model (HRTF) to place sounds in front, behind and above you. This tool fakes the circling part with equal-power panning plus far-side delay and low-pass shading. On headphones the rotation reads clearly; what you do not get is front/back or height placement. Anyone promising those from a stereo pan knob is overselling.",
      },
      {
        q: "Why does it sound weak on my speakers?",
        a: "Because the effect lives in the difference between your two ears. Speakers mix both channels in the room, so the orbit collapses into gentle left-right panning. Headphones keep the channels separate, which is what the delay and shading cues need. If the clip will mostly be heard on speakers or a phone, keep depth moderate so it still sounds intentional there.",
      },
    ],
  },
  "slowed-reverb": {
    title: "Slowed + Reverb Maker — Slow Down Songs Free | Vocalis",
    description:
      "Make slowed + reverb or sped up + reverb versions free in your browser: varispeed slowdown, long generated reverb, bass boost, WAV/MP3 download.",
    heading: "Slowed + reverb maker",
    intro:
      "Slowed + reverb is the viral edit where a song is slowed down until the pitch deepens and everything swims in a long reverb tail. This tool does it as honest varispeed: the speed slider (0.6x to 1.4x) moves pitch with tempo exactly like slowing a record, because that deep, woozy pitch is the sound — there is no pitch correction hiding underneath. Add generated-impulse convolution reverb with amount and decay controls, plus a bass shelf for low-end weight. Presets cover the classic Slowed + reverb, its brighter Sped up + reverb twin, a floating Dreamy wash, and a drowned Underwater setting. Output length changes with speed and extends by the reverb tail, shown before you render. Only transform audio you have the rights to.",
    action:
      "Add your recording above, pick a preset or set speed and reverb, A/B, then download or save.",
    faqs: [
      {
        q: "Why does the pitch drop when I slow it down?",
        a: "Because this is varispeed, like slowing vinyl: tempo and pitch move together, and that deepened pitch is exactly what defines the slowed + reverb sound. If you want a slower clip at the original pitch instead, use the Speed changer in keep-pitch mode — it time-stretches without the pitch drop, at the cost of some stretching artefacts.",
      },
      {
        q: "Is the reverb a real hall?",
        a: "No — it is convolution with a generated impulse: darkened, exponentially decaying noise made in your browser, the same machinery as the Reverse swell maker. It gives a smooth, long wash that suits this genre, but it is not a recording of a real space. Keep decay moderate on busy material or the tail turns to soup.",
      },
    ],
  },
  "robot-voice": {
    title: "Robot Voice Maker — Free Ring Modulation Effect | Vocalis",
    description:
      "Make a robot voice free in your browser: ring modulation, tin-can bandpass, bitcrush and drive with presets, WAV/MP3 download, no sign-up.",
    heading: "Robot voice maker",
    intro:
      "The classic sci-fi robot voice is ring modulation: your voice multiplied by a low carrier tone, which replaces natural harmonics with metallic sidebands that no human throat produces. This tool adds the rest of the recipe — a bandpass filter for the tin-can narrowing, bitcrush-lite for digital grit, and drive for harshness — each with its own amount slider, plus presets from Classic robot and Sci-fi villain to a half-human Cyborg and a door-speaker Intercom. Mix blends dry and wet so you can keep words understandable. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune carrier and amounts, A/B, then download or save.",
    faqs: [
      {
        q: "Is this a vocoder or the AI voice changer?",
        a: "Neither — and the panel says so. A vocoder imposes your voice's shape onto a synth carrier, and the AI voice changer re-voices your performance as a different person for credits. This is a free DSP effect: ring modulation, bandpass, crush and drive. It does not flatten your pitch to a monotone or change who you sound like; it makes your own voice sound like a machine.",
      },
      {
        q: "Why can't I understand the words anymore?",
        a: "Ring modulation moves every frequency in your voice up and down by the carrier amount, which destroys the harmonic relationships speech intelligibility depends on. That is the robot sound — but at full mix and low carrier, words dissolve. Back the mix or ring amount off, or use the Cyborg preset, which keeps dry voice underneath the metallic edge.",
      },
    ],
  },
  "deep-voice": {
    title: "Deep Voice Maker — Free Movie Trailer Voice Effect | Vocalis",
    description:
      "Make your voice deep free in your browser: pitch down up to an octave, bass weight, glue and an octave layer, WAV/MP3 download, no sign-up.",
    heading: "Deep voice maker",
    intro:
      "The movie-trailer voice is pitch plus weight: this tool drops your recording up to twelve semitones, adds a bass shelf and saturation glue, and can mix a subtle octave-down layer underneath for that chest-rattling size. Presets run from a gentle Deep narrator to full Villain, plus an Anonymous preset that narrows the voice with a bandpass. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune pitch and bass, A/B, then download or save.",
    faqs: [
      {
        q: "Does the Anonymous preset hide who I am?",
        a: "It disguises the voice, but it is not identity protection and the panel says so. Pitch and bandpass change how you sound, yet voice-recognition systems match deeper patterns that effects like this may not remove, and what you say can identify you anyway. Treat it as a fun disguise, never as a safety guarantee.",
      },
      {
        q: "Why does it sound giant or muddy at extreme settings?",
        a: "Formants — the resonances that give a voice its size — shift down with the pitch here, because there is no true formant preservation. A few semitones reads as a bigger person; a full octave reads as a giant, and heavy bass plus glue can bury consonants. Back the pitch toward -2 to -4 and ease the bass off if words disappear.",
      },
    ],
  },
  "chipmunk-voice": {
    title: "Chipmunk Voice Maker — Free Squeaky Voice Effect | Vocalis",
    description:
      "Make a chipmunk voice free in your browser: pitch up to an octave, brightness shelf and optional speed-up varispeed, WAV/MP3 download, no sign-up.",
    heading: "Chipmunk voice maker",
    intro:
      "The chipmunk squeak is pitch plus brightness: this tool lifts your recording up to twelve semitones, adds a high shelf for sparkle, and can flip to speed-up varispeed so pitch and tempo rise together and the clip gets shorter, nightcore-style. Presets run from a gentle Cartoon to full Fairy, plus a Nightcore-ish approximation. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune pitch and brightness, A/B, then download or save.",
    faqs: [
      {
        q: "Pitch up or speed up — what is the difference?",
        a: "Pitch up shifts the voice higher at the same length and tempo, so words stay in place. Speed-up varispeed is like speeding a record: pitch and tempo rise together and the clip gets shorter, which is the classic chipmunk and nightcore sound. Try Cartoon for a same-length cartoon voice and Nightcore-ish for the sped-up edit.",
      },
      {
        q: "Why does it squeak or turn unintelligible at extreme settings?",
        a: "Formants — the resonances that give a voice its size — shift up with the pitch here, because there is no true formant preservation. A few semitones reads as a smaller, younger person; a full octave reads as a tiny creature, and heavy brightness can make consonants harsh. Back the pitch toward +4 to +7 if words disappear.",
      },
    ],
  },
  "echo-delay": {
    title: "Echo & Delay Maker — Free Ping-Pong Delay Effect | Vocalis",
    description:
      "Add echo free in your browser: feedback delay with BPM sync, dotted-eighth and ping-pong bounce, dub and canyon presets, WAV/MP3 download, no sign-up.",
    heading: "Echo & delay maker",
    intro:
      "The dedicated echo panel: a feedback delay where repeats darken as they bounce, with time in milliseconds or synced to your tempo (quarter, dotted eighth, eighth, sixteenth), feedback for how many repeats, and ping-pong so echoes bounce left-right-left. Presets run from a quick Slapback to Dub echo and a wide Canyon, and the render extends past the clip end so the tail rings out instead of cutting off. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or sync the delay to your BPM, A/B, then download or save.",
    faqs: [
      {
        q: "What delay time should I use?",
        a: "For rhythm, sync it: dotted eighth at your track tempo is the classic bouncing echo that fills gaps without stepping on the next beat. For voice thickening, slapback around 110 ms with low feedback. For spacious repeats, 400 ms and up with feedback past 50%. The panel shows the exact milliseconds either way, and the tail length it adds.",
      },
      {
        q: "Why do the repeats get darker and quieter?",
        a: "That is the feedback loop doing what real echoes do: each repeat feeds back through a low-pass filter, so it loses top end and level every bounce, which keeps echoes behind the dry sound instead of competing with it. Turn Darkening down for brighter, more digital repeats, or up for dub-style melt. It is a classic feedback delay, not a modelled tape machine or a real canyon.",
      },
    ],
  },
  "reverb-maker": {
    title: "Reverb Maker — Free Room, Hall & Cathedral Reverb | Vocalis",
    description:
      "Add reverb free in your browser: convolution room, hall, cathedral, plate-ish and spring-ish spaces with decay, pre-delay and width, WAV/MP3 download.",
    heading: "Reverb maker",
    intro:
      "The dedicated reverb panel: generated-impulse convolution spaces from a close small room through hall and cathedral to plate-ish and spring-ish approximations, with decay, pre-delay so words stay clear of the wash, damping for a darker tail, mix and stereo width. The render extends past the clip end so the tail rings out instead of cutting off. Honest limits: the impulses are generated, not recordings of real spaces. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a space or tune decay and mix, A/B, then download or save.",
    faqs: [
      {
        q: "How much reverb should I use?",
        a: "For voice, start with Small room or Hall at 25–35% mix and a pre-delay around 30 ms so consonants stay clear of the wash. Singing and guitar can take more; cathedral decay past four seconds is an effect, not a polish — phrases bloom into each other. A/B against the original and back off until you miss it when it is gone rather than hear it when it is there.",
      },
      {
        q: "Is this a real cathedral, plate or spring?",
        a: "No — the impulses are generated noise shaped per space (early reflections, decay curve, damping), not recordings of real architecture or hardware. Plate-ish and Spring-ish are labelled approximations of that character. What you get is a smooth, controllable wash that runs free in your browser; what you do not get is a recognisable famous room.",
      },
    ],
  },
  "chorus-maker": {
    title: "Chorus Maker — Free Chorus & Ensemble Effect | Vocalis",
    description:
      "Add chorus free in your browser: modulated-delay shimmer with rate, depth and up to four voices — gentle, 80s, ensemble and detune-widen presets, WAV/MP3.",
    heading: "Chorus maker",
    intro:
      "The moving thickener: up to four copies of your sound drift slowly in and out of tune against the original, so a single voice, guitar or synth shimmers and widens. Presets run from a gentle chorus through the glossy 80s sweep and a four-voice ensemble to Detune widen, which is very slow and shallow for size without audible wobble. Rate, depth, voices, mix and light feedback are all yours to tune. It differs from the Vocal doubler, which is one fixed-offset copy; chorus never sits still. Honest limits: classic modulated delay, not modelled hardware, and deep or fast settings smear speech. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune rate and depth, A/B, then download or save.",
    faqs: [
      {
        q: "Chorus or vocal doubler?",
        a: "The Vocal doubler (ADT) layers one copy at a fixed short offset — static thickness, the classic double-tracked vocal. Chorus keeps its copies drifting with a slow LFO, so the pitch relationship constantly changes: that movement is the shimmer and width. For a lead vocal that should just sound bigger, start with the doubler or Gentle chorus; for guitar, keys and backing parts, chorus is the sound.",
      },
      {
        q: "How much chorus is too much?",
        a: "On speech, almost any audible wobble is too much — keep depth shallow, rate slow and mix under 40%, or use Detune widen. On instruments, depth past about 8 ms with a rate over 1 Hz turns seasick and smears attacks. A/B against the original: chorus should be missed when it is gone more than heard when it is there, unless the 80s sweep is the point.",
      },
    ],
  },
  "phaser-flanger": {
    title: "Phaser & Flanger Maker — Free Sweeping Effects | Vocalis",
    description:
      "Add phaser or flanger free in your browser: jet flanger, slow and funk phaser and underwater presets with rate, depth, feedback and mix, WAV/MP3.",
    heading: "Phaser & flanger maker",
    intro:
      "The two sweeping-notch classics in one panel. Flanger mixes a very short modulated delay (0.1–10 ms) with your sound so a comb of notches sweeps through it — add feedback and it whooshes like a jet. Phaser runs 4, 6 or 8 allpass stages so a few notches glide up and down instead: subtler, chewier, the funk-guitar sound. Presets run from Jet flanger through Slow phaser and Funk phaser to an eight-stage Underwater. Rate, depth, feedback and mix are yours to tune, and 50% mix gives the deepest notches. Honest limits: classic DSP, not modelled hardware, and high feedback can whistle on steady tones. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune rate and depth, A/B, then download or save.",
    faqs: [
      {
        q: "Phaser or flanger — what is the difference?",
        a: "Flanger uses a very short modulated delay, which carves a whole comb of evenly spaced notches that sweep together — dramatic, metallic, jet-like with feedback. Phaser uses allpass stages that shift phase without delaying the sound, so only a few notches glide through the spectrum — rounder and subtler. If you want the whoosh, flanger; if you want movement and chew, phaser.",
      },
      {
        q: "Why does high feedback whistle?",
        a: "Feedback feeds the effect output back into itself, sharpening each notch into a resonant peak. Past about 70% those peaks ring on steady tones and can whistle or howl, especially on sustained notes. Back the feedback off, or lower the mix — the limiter keeps the level safe, but the ringing is the sound of the effect itself.",
      },
    ],
  },
  "tremolo-autopan": {
    title: "Tremolo & Auto-Pan Maker — Free Modulation | Vocalis",
    description:
      "Add tremolo or auto-pan free in your browser: gentle and surf tremolo, BPM-synced chopper gate and wide auto-pan presets, WAV/MP3.",
    heading: "Tremolo & auto-pan maker",
    intro:
      "One LFO, two classic movement effects. Tremolo pulses the volume up and down — the surf-guitar throb, an organ swell, or a rhythmic chopper gate synced to your tempo at quarter, eighth or sixteenth notes. Auto-pan swings the sound left and right across the stereo field instead, and Both mode pulses and travels at once. Sine, triangle and soft-square LFO shapes, depth, and a left/right phase offset so stereo tremolo can alternate sides. Presets run from Gentle tremolo through Surf tremolo and Chopper to Wide auto-pan. Honest limits: classic modulation, not modelled hardware; deep fast settings chop speech up, and auto-pan needs stereo playback to hear. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune rate and depth, A/B, then download or save.",
    faqs: [
      {
        q: "Tremolo or auto-pan — what is the difference?",
        a: "Tremolo modulates volume: the whole sound pulses louder and quieter at the LFO rate. Auto-pan modulates position: the sound swings between the left and right speakers at a steady overall level. Both mode runs the two from the same LFO, so the pulse travels across the stereo field. For vintage-amp throb pick tremolo; for width and movement on headphones pick auto-pan.",
      },
      {
        q: "How do I sync the chopper to my track?",
        a: "Turn on BPM sync, set your track tempo, and pick a division: quarter notes pulse once per beat, eighths twice, sixteenths four times — the Chopper preset is sixteenths at 120 BPM. The exact rate in Hz is shown next to the tempo. The LFO starts at the beginning of the clip, so trim the clip start to the downbeat if the chops land off the grid.",
      },
    ],
  },
  "distortion-maker": {
    title: "Distortion & Overdrive Maker — Free Drive | Vocalis",
    description:
      "Add distortion free in your browser: warm overdrive, tube-ish, fuzz and bit-crush presets with drive, tone and mix, WAV/MP3 download.",
    heading: "Distortion & overdrive maker",
    intro:
      "Waveshaper drive for grit on purpose. Warm overdrive soft-clips peaks and adds harmonic body; Tube-ish shapes asymmetrically for even harmonics; Fuzz hard-clips toward a square wave; Bit-crush-ish quantizes the signal and reduces the sample rate for retro digital crunch. Drive, tone and mix are yours to tune, with bit depth and sample-rate reduction sliders on the crush side. Honest limits: classic DSP, not modelled amps, tubes or pedals — the preset names are approximations of the flavour, and heavy drive wrecks speech intelligibility. For subtle warmth, Saturation & warmth is the gentler neighbour. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune drive and mix, A/B, then download or save.",
    faqs: [
      {
        q: "Distortion or saturation — which do I want?",
        a: "Saturation & warmth is subtle harmonic colour: tape/tube/console flavour at low drive, level-matched so you compare tone not loudness. The Distortion maker is the obvious effect: overdrive, fuzz and bit-crush where the grit is the point. If you can barely tell it is on, you wanted saturation; if you want it to snarl, distortion.",
      },
      {
        q: "What is bit-crush doing to my audio?",
        a: "Two deliberate degradations: quantization rounds every sample to a coarse staircase (fewer bits, coarser steps), and sample-rate reduction holds each sample longer, aliasing high frequencies down into grit. Together they mimic early digital hardware. Lower the bit depth and raise the reduction for more crunch; blend with mix to keep some clarity.",
      },
    ],
  },
  "wah-maker": {
    title: "Wah & Auto-Wah Maker — Free Filter Sweep | Vocalis",
    description:
      "Add wah free in your browser: funky envelope auto-wah, slow LFO sweep, talk-box-ish and telephone-ish presets, WAV/MP3 download.",
    heading: "Wah & auto-wah maker",
    intro:
      "A resonant bandpass that sweeps like a wah pedal. Funky auto-wah follows your loudness — every loud note kicks the filter open for the funk quack; Slow sweep drifts heel to toe with an LFO; Talk-box-ish pushes resonance high so the sweep honks vowel-ish; Telephone-ish parks the filter narrow and midrange for the down-the-line voice. Position, depth, sensitivity or rate, resonance and mix are yours to tune. Honest limits: classic DSP, not a modelled pedal, and Talk-box-ish is a filter approximation — not a vocoder and not a real talk box shaping sound with your mouth. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune position and depth, A/B, then download or save.",
    faqs: [
      {
        q: "Auto-wah, LFO wah or manual — which sweep?",
        a: "Auto-wah is played by your dynamics: loud moments open the filter, quiet ones close it, which is the funk sound. LFO wah sweeps on a clock at the rate you set, steady regardless of loudness — good for slow psychedelic drift. Manual parks the filter at one position, which is how the Telephone-ish preset works. Same filter, three different feet on the pedal.",
      },
      {
        q: "Is Talk-box-ish a real talk box or vocoder?",
        a: "Neither. A real talk box sends sound through a tube into your mouth and your mouth shapes it; a vocoder imposes one signal's shape on another. Talk-box-ish is a high-resonance envelope sweep that honks in a vowel-like way — an approximation with the flavour, honestly labelled. For an actual robot voice, the Robot voice maker is its own tool.",
      },
    ],
  },
  "ring-modulator": {
    title: "Ring Modulator Maker — Dalek-ish & Metallic | Vocalis",
    description:
      "Ring-modulate audio free in your browser: Dalek-ish 30 Hz, robot bell, metallic and tremolo-ish presets, WAV/MP3 download.",
    heading: "Ring modulator maker",
    intro:
      "A ring modulator multiplies your audio by a carrier oscillator, so the original pitch is replaced by sum-and-difference sidebands — metallic, bell-like and gloriously inharmonic. Dalek-ish uses the famous 30 Hz sine recipe; Robot bell clangs with a triangle carrier; Metallic blends a high carrier for a steel sheen; Tremolo-ish low pulses at a few Hz. Sine or triangle carrier, a log frequency slider from 1 to 2000 Hz, and a mix blend are yours to tune. Honest limits: classic DSP multiplication — Dalek-ish is a labelled approximation, not the BBC effect, with no formant shaping or pitch flattening, and sidebands hurt speech intelligibility fast at high mix. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune carrier and mix, A/B, then download or save.",
    faqs: [
      {
        q: "Ring modulator or Robot voice maker — which do I want?",
        a: "The Robot voice maker is a finished voice effect: ring modulation plus tin-can bandpass, bitcrush and drive, tuned for speech. This maker is the raw effect itself — any carrier from 1 to 2000 Hz, sine or triangle, on any sound: bells from a piano, metallic guitars, sci-fi voices. Want a robot talking? Robot voice. Want the instrument? Here.",
      },
      {
        q: "Why do the words disappear at high mix?",
        a: "Ring modulation deletes the original pitch and replaces it with sidebands that are not harmonically related to your voice, so vowels smear and consonants clang. That is the effect working as intended. For intelligible sci-fi speech, keep some dry signal in the mix — Dalek-ish at 85% is a good starting point — and speak slowly and clearly.",
      },
    ],
  },
  "frequency-shifter": {
    title: "Frequency Shifter Maker — Barbershop & Alien | Vocalis",
    description:
      "Frequency-shift audio free in your browser: subtle detune, barbershop phaser, alien and deep-shift presets, WAV/MP3 download.",
    heading: "Frequency shifter maker",
    intro:
      "A frequency shifter moves every frequency in your audio up or down by the same number of hertz — single-sideband shifting, the effect behind barbershop phaser swirl and plenty of sci-fi voices. Subtle detune-ish (+6 Hz, half-wet) beats gently against the dry signal; Barbershop phaser-ish (+18 Hz) swirls with no LFO; Alien (+120 Hz) slides harmonics off the grid; Deep shift (-250 Hz) drops everything toward rumble. Shift from -500 to +500 Hz and mix are yours to tune. Honest limits: this is not pitch shifting — harmonics stop being harmonics, so a voice turns inharmonic and alien rather than simply higher or lower, and a little opposite sideband leaks through at very low frequencies. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune shift and mix, A/B, then download or save.",
    faqs: [
      {
        q: "Frequency shifter or pitch shifter — what is the difference?",
        a: "A pitch shifter multiplies every frequency by a ratio, so harmonics stay harmonics and a voice sounds like itself, higher or lower. A frequency shifter adds or subtracts a fixed number of hertz: 500 and 1000 Hz shifted by +100 become 600 and 1100, which are no longer harmonically related. That inharmonic slide is exactly the alien/barbershop character — and why it cannot transpose a song.",
      },
      {
        q: "Why does a small shift sound like a phaser?",
        a: "Blended half-wet against the dry signal, a small shift (around +10 to +30 Hz) creates slowly moving interference notches — the same swirl a phaser makes with allpass filters, but here it keeps drifting in one direction instead of sweeping back and forth. That one-way drift is the classic barbershop-pole phaser sound.",
      },
    ],
  },
  "vibrato-maker": {
    title: "Vibrato Maker — Pitch Wobble & Leslie-ish | Vocalis",
    description:
      "Add vibrato free in your browser: gentle vocal, wide chorus-vibrato, seasick and Leslie-ish presets, WAV/MP3 download.",
    heading: "Vibrato maker",
    intro:
      "Vibrato wobbles pitch up and down around the note — the shimmer in a held vocal, the sway of warped tape, the spin of a Leslie cabinet. This maker reads your audio through a modulated delay line: rate from 0.1 to 12 Hz, depth up to ±200 cents (two semitones), sine or triangle LFO, and a mix blend. Gentle vocal (±25 cents at 5 Hz, fully wet) is true vibrato; Wide chorus-vibrato drifts at half mix against the dry signal; Seasick sways slow and deep; Leslie-ish wobbles fast with a triangle LFO. Honest limits: classic modulated delay, not a modelled Leslie — no rotating speaker, stereo swirl or amplitude wobble — and not a real singer's vibrato, so deep settings on speech go seasick fast. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune rate, depth and mix, A/B, then download or save.",
    faqs: [
      {
        q: "Vibrato or chorus — what is the difference?",
        a: "Same modulated delay line, different mix. At 100% wet you hear only the wobbling copy, so pitch rises and falls — that is vibrato. Blended against the dry original, the two interfere and shimmer without obvious pitch movement — that is chorus. This maker does both: mix 100 for vibrato, around 50 for chorus drift, or use the dedicated Chorus maker for multi-voice ensemble.",
      },
      {
        q: "Is Leslie-ish a real Leslie speaker?",
        a: "No. A Leslie rotates a speaker horn and drum, so pitch, volume, tone and stereo position all swirl together. Leslie-ish is pitch wobble only — a fast triangle-LFO vibrato at partial mix that suggests the spin without modelling it. It flatters organ and guitar lines; for the full rotating effect you would need a dedicated rotary simulation.",
      },
    ],
  },
  "slapback-delay": {
    title: "Slapback Delay Maker — Rockabilly Echo | Vocalis",
    description:
      "Add slapback delay free in your browser: rockabilly, Elvis-ish, thickener and dub slap presets, WAV/MP3 download.",
    heading: "Slapback delay maker",
    intro:
      "Slapback is one short echo that bounces straight back — the rockabilly guitar and early Elvis vocal sound, too quick to hear as a separate repeat but enough to fatten everything. This maker gives you echo time from 30 to 250 ms, feedback for a few decaying repeats, a tone control that darkens each repeat, and mix against the full dry signal. Rockabilly (120 ms) is the classic slap; Elvis-ish (90 ms, bright) approximates the Sun Studio bounce; Thickener (45 ms, no feedback) fattens a thin voice invisibly; Dub slap (210 ms, dark, more feedback) trails a few bounces. Choose whether the render extends so repeats ring out or keeps the original length and cuts them. Honest limits: classic feedback delay line, not a modelled tape machine or studio room — for long rhythmic repeats use the Echo & delay maker. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune time, feedback, tone and mix, A/B, then download or save.",
    faqs: [
      {
        q: "Slapback or regular echo — what is the difference?",
        a: "Time and repeats. Slapback is one very short bounce, roughly 60-150 ms, usually with little or no feedback, so it thickens rather than echoes. Regular delay runs longer — dotted-eighth and dub repeats you hear as distinct copies. This maker caps at 250 ms and 60% feedback to stay in slap territory; the Echo & delay maker handles BPM-synced long repeats and ping-pong.",
      },
      {
        q: "Why extend the tail?",
        a: "Repeats of the last words land after your clip ends. Extending adds that ring-out to the render so nothing is cut; same-length keeps the exact original duration for lining up with video, at the cost of chopping the final bounces. The summary line states the added tail length before you render.",
      },
    ],
  },
  "spring-reverb": {
    title: "Spring Reverb Maker — Surf Drip | Vocalis",
    description:
      "Add spring reverb free in your browser: surf drip, amp tank-ish, dub spring and subtle room-spring presets, WAV/MP3 download.",
    heading: "Spring reverb maker",
    intro:
      "Spring reverb is the splashy, chirpy space of surf guitar and combo amps — a metal spring tank that smears every note into a descending drip. This maker approximates it with a dispersive allpass chain in a feedback tank: decay for how long it rings, drip for the chirpy splash on attacks, tone from dark to bright, and mix against the full dry signal. Surf drip is long and bright; Amp tank-ish is shorter and tucked under; Dub spring splashes dark and long for throws; Subtle room-spring is a gentle reflective sheen. Choose whether the render extends so the tank rings out or keeps the original length and cuts it. Honest limits: classic DSP approximation, not a modelled spring tank or amp — for natural rooms, halls and cathedrals use the Reverb maker. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune decay, drip, tone and mix, A/B, then download or save.",
    faqs: [
      {
        q: "Spring reverb or regular reverb — what is the difference?",
        a: "Character. Regular (hall/plate-style) reverb imitates a space and stays smooth; spring reverb imitates a vibrating metal spring, so attacks splash and chirp with that unmistakable drip. Use spring for surf, dub and vintage amp flavour; use the Reverb maker when you want a believable room or hall that stays out of the way.",
      },
      {
        q: "What does the drip control do?",
        a: "It strengthens the dispersion that smears transients into the descending chirp springs are known for. Low drip is a smoother, darker tank; high drip makes pick attacks and consonants splash and drip like a surf rig. Heavy drip on speech can sound splashy, so judge by ear with the A/B.",
      },
    ],
  },
  "plate-reverb": {
    title: "Plate Reverb Maker — Vocal & Snare Plate | Vocalis",
    description:
      "Add plate reverb free in your browser: vocal plate, snare plate, vintage dark plate and ambient wash presets, WAV/MP3 download.",
    heading: "Plate reverb maker",
    intro:
      "Plate reverb is the dense, bright studio space behind classic vocals and snares — originally a vibrating steel plate, now the sound of a smooth wash with no obvious echoes. This maker approximates it with a Dattorro-style figure-eight tank: input diffusers into two cross-coupled branches tapped densely, decay for how long it rings, pre-delay so words stay clear of the wash, tone from dark to bright, and mix against the full dry signal. Vocal plate tucks behind the voice; Snare plate is short and snappy; Vintage dark plate sits further back; Ambient wash rings long. Choose whether the render extends so the plate rings out or keeps the original length and cuts it. Honest limits: classic DSP approximation, not a modelled plate or studio hardware — for natural rooms and halls use the Reverb maker, for splashy drip the Spring reverb maker. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune decay, pre-delay, tone and mix, A/B, then download or save.",
    faqs: [
      {
        q: "Plate reverb or hall reverb — what is the difference?",
        a: "Density and brightness. A hall imitates a big space with audible build-up and darker decay; a plate builds almost instantly into a dense, bright wash that sits behind a vocal without muddying it. Use plate for vocals and snares that need sheen, hall when you want to hear the room itself.",
      },
      {
        q: "What does pre-delay do?",
        a: "It holds the wash back by a few dozen milliseconds so the dry word or hit lands first and stays intelligible, then the plate blooms behind it. Vocal plate uses 40 ms; raise it if lyrics blur, lower it for drums that should melt straight into the tail.",
      },
    ],
  },
  "gated-reverb": {
    title: "Gated Reverb Maker — 80s Snare Burst | Vocalis",
    description:
      "Add gated reverb free in your browser: 80s snare, Phil-ish, vocal gate and short room gate presets with gate, hold and release, WAV/MP3 download.",
    heading: "Gated reverb maker",
    intro:
      "Gated reverb is the 80s drum sound: a dense reverb burst that blooms instantly, then a noise gate chops it off instead of letting it fade — huge and tight at once. This maker feeds a dense tank through a level-triggered gate: gate time sets the burst length, hold keeps it full, release shapes the chop, tone and mix sit it against the full dry signal. 80s snare is the classic burst; Phil-ish is a longer, brighter labelled flavour approximation (no artist claim); Vocal gate ends phrases clean; Short room gate thickens tightly. Honest limits: classic DSP approximation, not modelled hardware, and the gate is level-triggered so quiet hits may not open it — for a natural fading tail use the Reverb or Plate maker. Everything runs in your browser; signed out you can render and download WAV or MP3.",
    action:
      "Add your recording above, pick a preset or tune gate time, hold, release, tone and mix, A/B, then download or save.",
    faqs: [
      {
        q: "Gated reverb or regular reverb — what is the difference?",
        a: "The ending. Regular reverb fades naturally like a real space; gated reverb is cut off abruptly by a noise gate after a set time, so drums sound enormous but the mix stays tight and punchy. That hard chop is the signature.",
      },
      {
        q: "Why do quiet hits get no burst?",
        a: "The gate is level-triggered: it opens when the dry signal crosses a threshold. Very quiet hits stay under it and get no burst, like a real gate. Raise the source level first with the Loudness or Enhance tools, or pick a longer gate so dense material retriggers cleanly.",
      },
    ],
  },
  "voice-isolation": {
    title: "AI Voice Isolation — 20 Credits/Min | Vocalis",
    description:
      "AI voice isolation: keep the voice, suppress background music, traffic and room noise. Paid — 20 credits per started minute, exact cost shown before you run it.",
    heading: "AI voice isolation — 20 credits/min",
    intro:
      "For recordings the free tools can't save — a voice over background music, traffic, or a busy room. This paid AI panel (20 credits per started minute, minimum 20) sends your audio to ElevenLabs, which keeps the voice and suppresses everything else, then A/B the result against the original. Sign-in is required to run it; trial and credit-pack credits spend on it. It is not magic: overlapping speakers and loud music bleed can leave artefacts, and for light steady hiss the free Noise reduction tool usually does the job on-device for no credits.",
    action:
      "Check the exact credit estimate for your clip, then tap Approve & isolate — nothing spends before that tap, and a provider failure refunds automatically.",
    faqs: [
      {
        q: "AI voice isolation or free noise reduction?",
        a: "Noise reduction is free, browser-local spectral gating for steady noise like fan and hiss. AI voice isolation is paid (20 credits/min) and separates the voice from changing, complex backgrounds — music, traffic, other sounds — by sending the audio to ElevenLabs. Try the free tool first for light hiss; use isolation when the background moves or overlaps the voice.",
      },
      {
        q: "What are the limits?",
        a: "Up to 10 minutes and 25 MB per run, 20 credits per started minute (a 61-second clip is 40 credits). Overlapping speakers are the hard case — the AI may keep both voices or artefact between them — and very loud music under quiet speech can leave a watery residue. Judge the A/B before saving; the original is never overwritten.",
      },
    ],
  },
};
