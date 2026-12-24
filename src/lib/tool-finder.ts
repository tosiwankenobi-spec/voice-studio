/**
 * Studio Sound tool finder — pure registry + search logic for the
 * /enhance page, which stacks free browser-local panels plus one paid
 * AI panel (voice isolation, clearly labelled with its credit price).
 * The registry is the single list the finder UI renders; ids match
 * the `tool-<id>` anchors StudioSound wraps each panel in.
 */

export const TOOL_CATEGORIES = [
  "Clean up",
  "Edit",
  "Effects",
  "Analyse",
  "Create",
  "Export",
] as const;
export type ToolCategory = (typeof TOOL_CATEGORIES)[number];

export type StudioTool = {
  id: string;
  /** URL slug for the tool's landing page: /tools/<slug>. */
  slug: string;
  name: string;
  category: ToolCategory;
  blurb: string;
  keywords: string[];
  /** Paid tools cost credits and are labelled as such everywhere. */
  paid?: boolean;
};

export const STUDIO_TOOLS: StudioTool[] = [
  {
    id: "enhance",
    slug: "studio-sound-enhance",
    name: "Studio Sound enhance",
    category: "Clean up",
    blurb: "Presets, noise gate, clarity and loudness in one chain",
    keywords: ["enhance", "podcast", "preset", "clarity", "gate", "rough recording", "polish"],
  },
  {
    id: "repair-chain",
    slug: "one-click-audio-repair",
    name: "One-click repair chain",
    category: "Clean up",
    blurb: "Preset chains: declip, declick, hum, noise, de-ess, loudness",
    keywords: [
      "repair chain",
      "one click fix",
      "one-click repair",
      "podcast rescue",
      "fix my recording",
      "voice note cleanup",
      "vinyl transfer",
      "gentle polish",
      "repair everything",
    ],
  },
  {
    id: "silence-trim",
    slug: "silence-trimmer",
    name: "Silence trimmer",
    category: "Edit",
    blurb: "Shorten long pauses",
    keywords: ["pauses", "gaps", "dead air", "tighten", "silence"],
  },
  {
    id: "clip-trim",
    slug: "audio-trimmer",
    name: "Clip trimmer",
    category: "Edit",
    blurb: "Cut a section, add fades",
    keywords: ["cut", "crop", "fade in", "fade out", "section", "trim"],
  },
  {
    id: "chapter-splitter",
    slug: "chapter-splitter",
    name: "Chapter splitter",
    category: "Edit",
    blurb: "Split at long pauses into chapters",
    keywords: ["chapters", "split", "youtube chapters", "audiobook parts"],
  },
  {
    id: "speed-change",
    slug: "audio-speed-changer",
    name: "Speed changer",
    category: "Edit",
    blurb: "0.5x–2x, keep pitch or shift it",
    keywords: ["faster", "slower", "tempo", "speed up", "slow down", "chipmunk"],
  },
  {
    id: "pitch-shift",
    slug: "pitch-shifter",
    name: "Pitch shifter",
    category: "Effects",
    blurb: "Semitones up or down, same length",
    keywords: ["pitch", "deeper voice", "higher voice", "octave", "semitones"],
  },
  {
    id: "effects-rack",
    slug: "audio-effects-rack",
    name: "Effects rack",
    category: "Effects",
    blurb: "Reverb, echo and old radio",
    keywords: ["reverb", "echo", "hall", "cathedral", "cave", "old radio", "space"],
  },
  {
    id: "eq",
    slug: "5-band-eq",
    name: "5-band EQ",
    category: "Effects",
    blurb: "Shape bass, mud, body, clarity and air",
    keywords: ["eq", "equalizer", "bass", "treble", "muddy", "tone", "bright"],
  },
  {
    id: "reverse-loop",
    slug: "reverse-loop-maker",
    name: "Reverse & loop maker",
    category: "Create",
    blurb: "Backwards audio and seamless loops",
    keywords: ["reverse", "backwards", "loop", "repeat", "ping-pong", "ambient bed"],
  },
  {
    id: "stereo-tools",
    slug: "stereo-tools",
    name: "Stereo tools",
    category: "Effects",
    blurb: "Width, balance and channel modes",
    keywords: ["stereo", "mono", "width", "balance", "left right", "swap channels"],
  },
  {
    id: "vocal-remover",
    slug: "vocal-remover",
    name: "Vocal remover",
    category: "Create",
    blurb: "Karaoke backing or centre vocal",
    keywords: ["karaoke", "remove vocals", "backing track", "instrumental", "acapella", "centre"],
  },
  {
    id: "compressor",
    slug: "audio-compressor",
    name: "Compressor",
    category: "Clean up",
    blurb: "Even out loud and quiet parts",
    keywords: ["compressor", "dynamics", "even levels", "loud quiet", "punchy"],
  },
  {
    id: "deesser",
    slug: "de-esser",
    name: "De-esser & breath control",
    category: "Clean up",
    blurb: "Tame harsh s sounds and breaths",
    keywords: ["de-ess", "sibilance", "harsh s", "breaths", "mouth noise"],
  },
  {
    id: "noise-reduction",
    slug: "noise-reduction",
    name: "Noise reduction",
    category: "Clean up",
    blurb: "Spectral gating for steady noise",
    keywords: ["fan noise", "hiss", "air conditioner", "background noise", "denoise", "traffic"],
  },
  {
    id: "voice-isolation",
    slug: "voice-isolation",
    name: "AI voice isolation — 20 credits/min",
    category: "Clean up",
    blurb: "Paid AI: keep the voice, suppress music, traffic and room noise",
    paid: true,
    keywords: [
      "voice isolation",
      "isolate voice",
      "ai isolate",
      "remove background music",
      "remove music from voice",
      "voice isolator",
      "extract voice",
      "background noise ai",
      "noisy recording ai cleanup",
    ],
  },
  {
    id: "audio-joiner",
    slug: "audio-joiner",
    name: "Audio joiner",
    category: "Edit",
    blurb: "Combine clips with gaps or crossfades",
    keywords: ["join", "merge", "combine", "stitch", "crossfade clips", "concat"],
  },
  {
    id: "hum-remover",
    slug: "hum-remover",
    name: "Hum remover",
    category: "Clean up",
    blurb: "50/60 Hz mains notch filters",
    keywords: ["hum", "buzz", "mains", "60hz", "50hz", "electrical noise"],
  },
  {
    id: "spectrogram",
    slug: "spectrogram-analyser",
    name: "Spectrogram & analysis",
    category: "Analyse",
    blurb: "Frequency picture, clipping and DC checks",
    keywords: ["spectrogram", "frequency", "clipping", "analysis", "spectrum"],
  },
  {
    id: "ringtone",
    slug: "ringtone-maker",
    name: "Ringtone maker",
    category: "Create",
    blurb: "Up to 40 seconds, loop-ready",
    keywords: ["ringtone", "notification sound", "alarm", "phone"],
  },
  {
    id: "bpm-key",
    slug: "bpm-key-detector",
    name: "BPM & key detection",
    category: "Analyse",
    blurb: "Tempo and musical key estimates",
    keywords: ["bpm", "tempo", "key", "tap tempo", "beats per minute"],
  },
  {
    id: "audio-converter",
    slug: "audio-converter",
    name: "Audio converter",
    category: "Export",
    blurb: "Batch WAV/MP3, rates and bitrates",
    keywords: ["convert", "wav to mp3", "mp3 to wav", "bitrate", "sample rate", "extract audio"],
  },
  {
    id: "lrc-maker",
    slug: "lrc-maker",
    name: "Karaoke lyrics / LRC maker",
    category: "Create",
    blurb: "Tap-stamp lyric lines, export LRC/SRT",
    keywords: ["lrc", "lyrics", "karaoke lyrics", "synced lyrics", "subtitles"],
  },
  {
    id: "tag-editor",
    slug: "mp3-tag-editor",
    name: "Metadata tag editor",
    category: "Export",
    blurb: "Title, artist and cover art in the file",
    keywords: ["id3", "tags", "metadata", "cover art", "album art", "strip tags"],
  },
  {
    id: "loudness-timeline",
    slug: "lufs-loudness-meter",
    name: "Loudness timeline meter",
    category: "Analyse",
    blurb: "LUFS over time and true-peak estimate",
    keywords: ["loudness", "lufs", "true peak", "lra", "youtube loudness", "podcast loudness"],
  },
  {
    id: "declipper",
    slug: "de-clipper",
    name: "De-clipper / clip repair",
    category: "Clean up",
    blurb: "Rebuild flat-topped clipped peaks",
    keywords: [
      "declip",
      "de-clipper",
      "clipping",
      "clipped",
      "distorted peaks",
      "flat top",
      "crunchy",
      "repair clipping",
    ],
  },
  {
    id: "declicker",
    slug: "click-pop-remover",
    name: "Click & pop remover",
    category: "Clean up",
    blurb: "Remove clicks, pops and crackle",
    keywords: [
      "declick",
      "de-clicker",
      "clicks",
      "pops",
      "crackle",
      "mouth clicks",
      "vinyl",
      "remove clicks",
      "pop remover",
    ],
  },
  {
    id: "acx-check",
    slug: "acx-audiobook-checker",
    name: "ACX / Audible audiobook checker",
    category: "Analyse",
    blurb: "Check a chapter against ACX specs, fix levels",
    keywords: [
      "acx",
      "audible",
      "audiobook check",
      "audiobook compliance",
      "acx requirements",
      "rms -23",
      "noise floor -60",
      "chapter levels",
    ],
  },
  {
    id: "batch-normalize",
    slug: "batch-loudness-normalizer",
    name: "Batch loudness normalizer",
    category: "Export",
    blurb: "Many files to one loudness target",
    keywords: [
      "batch normalize",
      "batch normalise",
      "normalize all",
      "same loudness",
      "consistent levels",
      "level matching",
      "episodes same volume",
      "chapters same volume",
      "loudness matching",
    ],
  },
  {
    id: "saturation",
    slug: "saturation-warmth",
    name: "Saturation & warmth",
    category: "Effects",
    blurb: "Tape, tube, exciter and console harmonic colour",
    keywords: [
      "saturation",
      "warmth",
      "tape warmth",
      "tube glow",
      "exciter",
      "console drive",
      "harmonics",
      "analog warmth",
      "add warmth",
      "drive",
    ],
  },
  {
    id: "multiband",
    slug: "multiband-compressor",
    name: "Multiband compressor",
    category: "Effects",
    blurb: "Compress lows, mids and highs separately",
    keywords: [
      "multiband",
      "multiband compressor",
      "multi band compression",
      "band compression",
      "tame the bass",
      "boomy lows",
      "harsh highs",
      "broadcast compression",
      "crossover",
    ],
  },
  {
    id: "voice-leveller",
    slug: "voice-leveller",
    name: "Voice leveller",
    category: "Clean up",
    blurb: "Ride speech levels to a loudness target",
    keywords: [
      "voice leveller",
      "voice leveler",
      "level rider",
      "gain riding",
      "quiet guest",
      "one voice quieter",
      "interview levels",
      "even out voices",
      "speech levels",
      "level riding",
    ],
  },
  {
    id: "mp3-chapters",
    slug: "mp3-chapter-markers",
    name: "MP3 chapter markers",
    category: "Export",
    blurb: "Embed ID3 chapters inside one MP3",
    keywords: [
      "mp3 chapters",
      "embedded chapters",
      "chapter markers",
      "id3 chapters",
      "chap",
      "ctoc",
      "podcast chapters",
      "audiobook chapters in one file",
    ],
  },
  {
    id: "dynamic-eq",
    slug: "dynamic-eq",
    name: "Dynamic EQ",
    category: "Effects",
    blurb: "EQ bands that move only when that frequency gets loud",
    keywords: [
      "dynamic eq",
      "de-harsh",
      "harshness when loud",
      "cut mud only when loud",
      "boom control",
      "eq that moves",
      "problem frequency",
      "brittle presence",
    ],
  },
  {
    id: "noise-gate",
    slug: "noise-gate",
    name: "Noise gate / expander",
    category: "Clean up",
    blurb: "Quiet the gaps between phrases, with hold and lookahead",
    keywords: [
      "noise gate",
      "gate",
      "expander",
      "downward expander",
      "quiet the gaps",
      "silence between phrases",
      "room noise between words",
      "gate threshold",
      "chatter",
    ],
  },
  {
    id: "stereo-imager",
    slug: "stereo-imager",
    name: "Stereo imager",
    category: "Effects",
    blurb: "Multiband width with mono bass and a mono-compatibility meter",
    keywords: [
      "stereo imager",
      "multiband width",
      "mono bass",
      "mono compatibility",
      "vectorscope",
      "widen highs",
      "narrow lows",
      "haas",
      "phone speaker safe",
      "fold down",
    ],
  },
  {
    id: "transient-shaper",
    slug: "transient-shaper",
    name: "Transient shaper",
    category: "Effects",
    blurb: "Soften plosives or sharpen attacks, shape the sustain separately",
    keywords: [
      "transient shaper",
      "transients",
      "soften plosives",
      "plosive pops",
      "harsh consonants",
      "sharpen attacks",
      "punch",
      "attack sustain",
      "dull speech",
      "drum snap",
    ],
  },
  {
    id: "dereverb",
    slug: "dereverb",
    name: "Dereverb",
    category: "Clean up",
    blurb: "Reduce room echo and reverb tails from echoey recordings",
    keywords: [
      "dereverb",
      "de-reverb",
      "room echo",
      "remove reverb",
      "echoey room",
      "reverb tail",
      "too much reverb",
      "hall echo",
      "bathroom sound",
      "rt60",
    ],
  },
  {
    id: "spectral-repair",
    slug: "spectral-repair",
    name: "Spectral repair",
    category: "Clean up",
    blurb: "Drag-select a beep, ring or squeak on the spectrogram and paint it out",
    keywords: [
      "spectral repair",
      "remove a beep",
      "beep removal",
      "phone ring removal",
      "chair squeak",
      "whistle removal",
      "spectrogram edit",
      "paint out sound",
      "remove unwanted sound",
    ],
  },
  {
    id: "wind-remover",
    slug: "wind-remover",
    name: "Wind & rumble remover",
    category: "Clean up",
    blurb: "Dynamic high-pass that rides up only during wind gusts",
    keywords: [
      "wind remover",
      "wind noise",
      "remove wind",
      "wind rumble",
      "rumble remover",
      "outdoor recording wind",
      "wind buffeting",
      "gusts",
      "handling noise",
      "low rumble",
    ],
  },
  {
    id: "plosive-remover",
    slug: "plosive-remover",
    name: "Plosive (p-pop) remover",
    category: "Clean up",
    blurb: "Attenuates the low thump only during p/b mic pops",
    keywords: [
      "plosive remover",
      "p pop",
      "pop filter fix",
      "remove pops",
      "mic pops",
      "plosive pops",
      "popping p sounds",
      "b pops",
      "thump remover",
    ],
  },
  {
    id: "auto-eq-voice",
    slug: "auto-eq-voice",
    name: "Auto EQ for voice",
    category: "Clean up",
    blurb: "Measures your tone and proposes a balanced-voice correction",
    keywords: [
      "auto eq",
      "auto equalizer",
      "voice eq",
      "fix boomy voice",
      "dull voice fix",
      "muddy voice",
      "harsh voice fix",
      "balance my voice",
      "tone correction",
    ],
  },
  {
    id: "room-tone-matcher",
    slug: "room-tone-matcher",
    name: "Room tone matcher",
    category: "Edit",
    blurb: "Loopable room-tone bed from your quietest section, plus gap fill",
    keywords: [
      "room tone",
      "room tone matcher",
      "ambience bed",
      "fill silence",
      "patch edits",
      "dead silence",
      "background tone",
      "loop room tone",
    ],
  },
  {
    id: "dc-offset-fixer",
    slug: "dc-offset-fixer",
    name: "DC offset & balance fixer",
    category: "Clean up",
    blurb: "Centre the waveform, even out left/right, check polarity",
    keywords: [
      "dc offset",
      "remove dc offset",
      "waveform off centre",
      "waveform off center",
      "channel balance",
      "left right balance",
      "one side louder",
      "polarity inverted",
      "phase inverted",
      "mono cancellation",
    ],
  },
  {
    id: "vocal-pitch-tracker",
    slug: "vocal-pitch-tracker",
    name: "Vocal pitch tracker",
    category: "Analyse",
    blurb: "Pitch contour, median note and range of a single voice",
    keywords: [
      "pitch tracker",
      "vocal pitch",
      "what note am i singing",
      "pitch contour",
      "singing pitch",
      "note detection",
      "fundamental frequency",
      "voice range",
      "pitch graph",
    ],
  },
  {
    id: "mid-side-eq",
    slug: "mid-side-eq",
    name: "Mid/side EQ",
    category: "Effects",
    blurb: "EQ the centre vocal and the stereo width separately",
    keywords: [
      "mid side eq",
      "mid/side",
      "m/s eq",
      "centre vocal eq",
      "center vocal eq",
      "stereo width eq",
      "mono safe bass",
      "side lows",
      "widen chorus",
    ],
  },
  {
    id: "clip-sync-finder",
    slug: "clip-sync-finder",
    name: "Two-clip sync finder",
    category: "Edit",
    blurb: "Find the offset between two recordings of the same event",
    keywords: [
      "sync two recordings",
      "clip sync",
      "align recordings",
      "double ender sync",
      "podcast sync",
      "offset finder",
      "clap sync",
      "drift",
      "two clips align",
    ],
  },
  {
    id: "loudness-match",
    slug: "loudness-match",
    name: "Loudness match",
    category: "Export",
    blurb: "Gain one clip to another clip's loudness",
    keywords: [
      "loudness match",
      "match loudness",
      "match volume of two clips",
      "two clips same volume",
      "guest track level",
      "match guest loudness",
      "level match two recordings",
      "same level as reference",
    ],
  },
  {
    id: "eq-match",
    slug: "eq-match",
    name: "EQ match",
    category: "Clean up",
    blurb: "EQ one clip so its tone matches a reference clip",
    keywords: [
      "eq match",
      "match eq",
      "tone match",
      "match tone of two clips",
      "make guest sound like host",
      "reference eq",
      "spectral match",
      "same tone as reference",
    ],
  },
  {
    id: "vocal-doubler",
    slug: "vocal-doubler",
    name: "Vocal doubler (ADT)",
    category: "Effects",
    blurb: "Artificial double-tracking — thicken one voice into two",
    keywords: [
      "vocal doubler",
      "double track",
      "double tracking",
      "adt",
      "artificial double tracking",
      "thicken voice",
      "thicken vocal",
      "chorus voice",
      "wide vocal",
      "fake double",
    ],
  },
  {
    id: "harmony-maker",
    slug: "harmony-maker",
    name: "Harmony maker",
    category: "Effects",
    blurb: "Add third, fifth and octave harmony voices to a vocal",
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
  },
  {
    id: "reverse-swell",
    slug: "reverse-swell",
    name: "Reverse swell maker",
    category: "Effects",
    blurb: "Reverse reverb that swells into each sound",
    keywords: [
      "reverse swell",
      "reverse reverb",
      "swell into",
      "ghost intro",
      "cinematic rise",
      "pre reverb",
      "reverse echo swell",
      "whoosh into vocal",
    ],
  },
  {
    id: "freeze-drone",
    slug: "freeze-drone",
    name: "Freeze drone maker",
    category: "Effects",
    blurb: "Freeze one moment into a sustained pad or drone",
    keywords: [
      "freeze drone",
      "spectral freeze",
      "freeze reverb",
      "ambient pad maker",
      "drone maker",
      "sustained pad",
      "freeze a note",
      "pad from audio",
    ],
  },
  {
    id: "stutter-glitch",
    slug: "stutter-glitch",
    name: "Stutter & glitch maker",
    category: "Effects",
    blurb: "Rhythmic slice repeats, vocal chops and trance gates",
    keywords: [
      "stutter effect",
      "glitch maker",
      "vocal chop",
      "trance gate",
      "slice repeat",
      "beat repeat",
      "stutter edit",
      "glitch hop",
    ],
  },
  {
    id: "tape-stop",
    slug: "tape-stop",
    name: "Tape stop & spin-up",
    category: "Effects",
    blurb: "Record-player stop and spin-up with pitch diving with speed",
    keywords: [
      "tape stop",
      "spin up",
      "record stop",
      "turntable stop",
      "vinyl stop",
      "slow down effect",
      "pitch dive",
      "tape start",
    ],
  },
  {
    id: "vinyl-lofi",
    slug: "vinyl-lofi",
    name: "Vinyl & lo-fi maker",
    category: "Effects",
    blurb: "Dusty vinyl crackle, wow/flutter and lo-fi warmth",
    keywords: [
      "vinyl effect",
      "lo-fi",
      "lofi",
      "vinyl crackle",
      "cassette effect",
      "old radio",
      "wow and flutter",
      "age my recording",
      "dusty vinyl",
    ],
  },
  {
    id: "8d-audio",
    slug: "8d-audio",
    name: "8D audio maker",
    category: "Effects",
    blurb: "Rotating stereo movement that circles the listener",
    keywords: [
      "8d audio",
      "8d effect",
      "rotating stereo",
      "audio orbit",
      "circling sound",
      "auto pan",
      "binaural effect",
      "headphones effect",
      "spinning audio",
    ],
  },
  {
    id: "slowed-reverb",
    slug: "slowed-reverb",
    name: "Slowed + reverb maker",
    category: "Effects",
    blurb: "Slowed-down, pitch-deepened wash — or sped up + reverb",
    keywords: [
      "slowed reverb",
      "slowed + reverb",
      "slowed down reverb",
      "sped up reverb",
      "nightcore reverb",
      "dreamy reverb",
      "underwater effect",
      "slow down song reverb",
    ],
  },
  {
    id: "robot-voice",
    slug: "robot-voice",
    name: "Robot voice maker",
    category: "Effects",
    blurb: "Metallic robot voice from ring modulation, bandpass and crush",
    keywords: [
      "robot voice",
      "robot effect",
      "ring modulation",
      "metallic voice",
      "sci-fi voice",
      "cyborg voice",
      "intercom voice",
      "tin can voice",
    ],
  },
  {
    id: "deep-voice",
    slug: "deep-voice",
    name: "Deep voice maker",
    category: "Effects",
    blurb: "Movie-trailer deep voice: pitch down, bass weight, octave layer",
    keywords: [
      "deep voice",
      "deeper voice",
      "movie trailer voice",
      "villain voice",
      "anonymous voice",
      "voice disguise",
      "bass voice",
      "narrator voice",
    ],
  },
  {
    id: "chipmunk-voice",
    slug: "chipmunk-voice",
    name: "Chipmunk voice maker",
    category: "Effects",
    blurb: "Chipmunk squeak: pitch up, brightness, optional speed-up",
    keywords: [
      "chipmunk voice",
      "chipmunk effect",
      "cartoon voice",
      "fairy voice",
      "squeaky voice",
      "high pitched voice",
      "nightcore voice",
      "helium voice",
    ],
  },
  {
    id: "echo-delay",
    slug: "echo-delay",
    name: "Echo & delay maker",
    category: "Effects",
    blurb: "Feedback echo: BPM sync, ping-pong bounce, dub and canyon presets",
    keywords: [
      "echo effect",
      "delay effect",
      "ping pong delay",
      "dub echo",
      "dotted eighth delay",
      "bpm delay",
      "slapback echo",
      "echo maker",
    ],
  },
  {
    id: "reverb-maker",
    slug: "reverb-maker",
    name: "Reverb maker",
    category: "Effects",
    blurb: "Convolution reverb: room, hall, cathedral, plate and spring spaces",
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
  },
  {
    id: "chorus-maker",
    slug: "chorus-maker",
    name: "Chorus maker",
    category: "Effects",
    blurb: "Modulated chorus: gentle shimmer, 80s sweep, ensemble, detune widen",
    keywords: [
      "chorus effect",
      "chorus maker",
      "add chorus",
      "ensemble effect",
      "detune widen",
      "80s chorus",
      "shimmer effect",
      "modulated delay",
    ],
  },
  {
    id: "phaser-flanger",
    slug: "phaser-flanger",
    name: "Phaser & flanger maker",
    category: "Effects",
    blurb: "Jet flanger and funk phaser: sweeping notches, feedback resonance",
    keywords: [
      "phaser effect",
      "flanger effect",
      "jet flanger",
      "funk phaser",
      "add phaser",
      "add flanger",
      "phase shifter",
      "underwater effect",
    ],
  },
  {
    id: "tremolo-autopan",
    slug: "tremolo-autopan",
    name: "Tremolo & auto-pan maker",
    category: "Effects",
    blurb: "Volume pulse and stereo swing: surf tremolo, chopper gate, wide auto-pan",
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
  },
  {
    id: "distortion-maker",
    slug: "distortion-maker",
    name: "Distortion & overdrive maker",
    category: "Effects",
    blurb: "Waveshaper drive: warm overdrive, tube-ish, fuzz, bit-crush",
    keywords: [
      "distortion effect",
      "overdrive effect",
      "add distortion",
      "fuzz effect",
      "bit crush",
      "bitcrusher",
      "waveshaper",
      "grit effect",
    ],
  },
  {
    id: "wah-maker",
    slug: "wah-maker",
    name: "Wah & auto-wah maker",
    category: "Effects",
    blurb: "Resonant filter sweep: funky auto-wah, slow LFO sweep, talk-box-ish, telephone-ish",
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
  },
  {
    id: "ring-modulator",
    slug: "ring-modulator",
    name: "Ring modulator maker",
    category: "Effects",
    blurb: "Carrier multiplication: Dalek-ish, robot bell, metallic, tremolo-ish low",
    keywords: [
      "ring modulator",
      "ring modulation",
      "ring mod",
      "dalek voice",
      "metallic effect",
      "bell effect",
      "carrier effect",
    ],
  },
  {
    id: "frequency-shifter",
    slug: "frequency-shifter",
    name: "Frequency shifter maker",
    category: "Effects",
    blurb: "Single-sideband shift: subtle detune, barbershop phaser, alien, deep shift",
    keywords: [
      "frequency shifter",
      "frequency shift",
      "freq shift",
      "barbershop phaser",
      "alien voice",
      "single sideband",
      "ssb effect",
    ],
  },
  {
    id: "vibrato-maker",
    slug: "vibrato-maker",
    name: "Vibrato maker",
    category: "Effects",
    blurb: "Modulated-delay pitch wobble: gentle vocal, wide chorus-vibrato, seasick, Leslie-ish",
    keywords: [
      "vibrato",
      "vibrato effect",
      "pitch wobble",
      "leslie effect",
      "seasick effect",
      "warped tape",
      "vocal vibrato",
    ],
  },
  {
    id: "slapback-delay",
    slug: "slapback-delay",
    name: "Slapback delay maker",
    category: "Effects",
    blurb: "One short echo: rockabilly, Elvis-ish, thickener, dub slap",
    keywords: [
      "slapback",
      "slapback delay",
      "slapback echo",
      "rockabilly echo",
      "elvis echo",
      "short echo",
      "single echo",
    ],
  },
  {
    id: "spring-reverb",
    slug: "spring-reverb",
    name: "Spring reverb maker",
    category: "Effects",
    blurb: "Chirpy spring tank splash: surf drip, amp tank-ish, dub spring, subtle room-spring",
    keywords: [
      "spring reverb",
      "spring tank",
      "surf reverb",
      "surf drip",
      "drip reverb",
      "amp reverb",
      "dub spring",
    ],
  },
  {
    id: "plate-reverb",
    slug: "plate-reverb",
    name: "Plate reverb maker",
    category: "Effects",
    blurb: "Dense bright studio plate: vocal plate, snare plate, vintage dark plate, ambient wash",
    keywords: [
      "plate reverb",
      "vocal plate",
      "snare plate",
      "studio plate",
      "emt plate",
      "ambient wash",
    ],
  },
  {
    id: "gated-reverb",
    slug: "gated-reverb",
    name: "Gated reverb maker",
    category: "Effects",
    blurb: "80s gated burst: 80s snare, Phil-ish, vocal gate, short room gate",
    keywords: [
      "gated reverb",
      "gate reverb",
      "80s snare",
      "gated snare",
      "phil collins reverb",
      "nonlinear reverb",
    ],
  },
];

export const toolById = (id: string): StudioTool | undefined =>
  STUDIO_TOOLS.find((t) => t.id === id);

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Score: exact name > name contains > keyword > blurb/category. 0 = no match. */
export function toolScore(tool: StudioTool, query: string): number {
  const q = norm(query);
  if (!q) return 1;
  const terms = q.split(" ");
  const name = norm(tool.name);
  const hay = norm([tool.name, tool.category, tool.blurb, ...tool.keywords].join(" "));
  if (!terms.every((t) => hay.includes(t))) return 0;
  let score = 1;
  if (name === q) score += 100;
  else if (name.startsWith(q)) score += 50;
  else if (name.includes(q)) score += 30;
  if (tool.keywords.some((k) => norm(k) === q)) score += 40;
  else if (tool.keywords.some((k) => norm(k).includes(q))) score += 20;
  return score;
}

export function searchTools(query: string, category: ToolCategory | "All" = "All"): StudioTool[] {
  return STUDIO_TOOLS.filter((t) => category === "All" || t.category === category)
    .map((t) => ({ t, s: toolScore(t, query) }))
    .filter(({ s }) => s > 0)
    .sort((a, b) => b.s - a.s || STUDIO_TOOLS.indexOf(a.t) - STUDIO_TOOLS.indexOf(b.t))
    .map(({ t }) => t);
}

/** Poison-proof parse of a stored id list (localStorage JSON). */
export function parseToolIds(raw: unknown, cap = 24): string[] {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || seen.has(item) || !toolById(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= cap) break;
  }
  return out;
}

export function toggleFavourite(favourites: string[], id: string): string[] {
  if (!toolById(id)) return favourites;
  return favourites.includes(id)
    ? favourites.filter((f) => f !== id)
    : [id, ...favourites].slice(0, 24);
}

/** Most-recent-first, deduped, capped. */
export function recordRecent(recents: string[], id: string, cap = 6): string[] {
  if (!toolById(id)) return recents;
  return [id, ...recents.filter((r) => r !== id)].slice(0, cap);
}

/** Favourites first (in stored order), then the rest in page order. */
export function orderWithFavourites(tools: StudioTool[], favourites: string[]): StudioTool[] {
  const favRank = new Map(favourites.map((id, i) => [id, i]));
  return [...tools].sort((a, b) => {
    const fa = favRank.get(a.id);
    const fb = favRank.get(b.id);
    if (fa !== undefined && fb !== undefined) return fa - fb;
    if (fa !== undefined) return -1;
    if (fb !== undefined) return 1;
    return STUDIO_TOOLS.indexOf(a) - STUDIO_TOOLS.indexOf(b);
  });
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

/**
 * Tool counts, derived from the registry above — the single source every
 * surface (home card, /enhance, /tools, Vera, support) must quote, so the
 * numbers can never drift apart again. Studio Sound = the panels stacked
 * on /enhance; index = those plus the extra free tools on /tools.
 */
export const TOOL_COUNTS = {
  studio: STUDIO_TOOLS.length,
  studioFree: STUDIO_TOOLS.filter((t) => !t.paid).length,
  paid: STUDIO_TOOLS.filter((t) => t.paid).length,
  index: STUDIO_TOOLS.length + EXTRA_FREE_TOOLS.length,
  indexFree: STUDIO_TOOLS.filter((t) => !t.paid).length + EXTRA_FREE_TOOLS.length,
} as const;
