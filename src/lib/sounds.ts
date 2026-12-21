/**
 * Built-in sound effects + music beds — pure procedural synthesis, no
 * provider calls, no credits. Vocalis's ElevenLabs key is wired for TTS,
 * voice library and Scribe only; whether the plan supports ElevenLabs
 * sound-generation/music (and at what cost) is unverified, so this library
 * is honestly labelled "built-in sounds, free" rather than faking AI
 * generation. Everything renders deterministically to mono WAV samples in
 * the browser, so preview, download, Library save and Timeline export all
 * use the exact same audio.
 */

export type SoundKind = "music" | "sfx";
export type SoundCategory =
  "Music beds" | "Transitions" | "UI & notifications" | "Nature & ambience" | "Crowd & room";

export type BuiltInSound = {
  id: string;
  name: string;
  kind: SoundKind;
  category: SoundCategory;
  description: string;
  /** Natural length (one seamless loop for music beds). */
  seconds: number;
  loopable: boolean;
  tags: string[];
};

export const SOUND_CATEGORIES: SoundCategory[] = [
  "Music beds",
  "Transitions",
  "UI & notifications",
  "Nature & ambience",
  "Crowd & room",
];

export const BUILT_IN_SOUNDS: BuiltInSound[] = [
  // Music beds — one seamless loop each; tile to any length.
  {
    id: "music-calm-piano",
    name: "Calm Piano Bed",
    kind: "music",
    category: "Music beds",
    description: "Gentle piano arpeggios over warm chords — narration, audiobooks, explainers.",
    seconds: 16,
    loopable: true,
    tags: ["calm", "piano", "podcast", "narration", "gentle"],
  },
  {
    id: "music-corporate-pulse",
    name: "Corporate Pulse",
    kind: "music",
    category: "Music beds",
    description: "Clean plucks and a steady pulse — product ads and business videos.",
    seconds: 16,
    loopable: true,
    tags: ["corporate", "business", "ad", "upbeat", "clean"],
  },
  {
    id: "music-lofi",
    name: "Lo-fi Chill",
    kind: "music",
    category: "Music beds",
    description: "Dusty chords, soft drums and vinyl warmth — vlogs and casual podcasts.",
    seconds: 16,
    loopable: true,
    tags: ["lofi", "lo-fi", "chill", "vlog", "relaxed"],
  },
  {
    id: "music-cinematic-pad",
    name: "Cinematic Pad",
    kind: "music",
    category: "Music beds",
    description: "Slow swelling pads — trailers, stories and dramatic narration.",
    seconds: 16,
    loopable: true,
    tags: ["cinematic", "dramatic", "trailer", "story", "pad"],
  },
  {
    id: "music-upbeat",
    name: "Upbeat Pop Bed",
    kind: "music",
    category: "Music beds",
    description: "Bright chords and a driving beat — social clips and promos.",
    seconds: 12.8,
    loopable: true,
    tags: ["upbeat", "pop", "social", "promo", "energetic"],
  },
  {
    id: "music-ambient",
    name: "Ambient Drift",
    kind: "music",
    category: "Music beds",
    description: "Beatless drifting tones — meditation, focus and background wash.",
    seconds: 16,
    loopable: true,
    tags: ["ambient", "meditation", "focus", "calm", "background"],
  },
  // Transitions
  {
    id: "sfx-whoosh",
    name: "Whoosh",
    kind: "sfx",
    category: "Transitions",
    description: "Fast air sweep for cuts, titles and scene changes.",
    seconds: 0.9,
    loopable: false,
    tags: ["whoosh", "transition", "sweep", "cut"],
  },
  {
    id: "sfx-riser",
    name: "Riser",
    kind: "sfx",
    category: "Transitions",
    description: "Rising tension sweep into a reveal or drop.",
    seconds: 2.4,
    loopable: false,
    tags: ["riser", "build", "tension", "reveal"],
  },
  {
    id: "sfx-impact",
    name: "Impact Boom",
    kind: "sfx",
    category: "Transitions",
    description: "Deep cinematic hit for logos and big moments.",
    seconds: 1.8,
    loopable: false,
    tags: ["impact", "boom", "hit", "cinematic", "logo"],
  },
  {
    id: "sfx-pop",
    name: "Pop",
    kind: "sfx",
    category: "Transitions",
    description: "Short friendly pop for graphics and callouts.",
    seconds: 0.25,
    loopable: false,
    tags: ["pop", "graphic", "callout"],
  },
  {
    id: "sfx-swoop-down",
    name: "Swoop Down",
    kind: "sfx",
    category: "Transitions",
    description: "Descending sweep — comedy drops and exits.",
    seconds: 0.8,
    loopable: false,
    tags: ["swoop", "down", "comedy", "exit"],
  },
  // UI & notifications
  {
    id: "sfx-ding",
    name: "Ding",
    kind: "sfx",
    category: "UI & notifications",
    description: "Bright bell ding — correct answer, arrival, highlight.",
    seconds: 1.1,
    loopable: false,
    tags: ["ding", "bell", "correct", "highlight"],
  },
  {
    id: "sfx-notification",
    name: "Notification Chime",
    kind: "sfx",
    category: "UI & notifications",
    description: "Two-note message chime.",
    seconds: 0.9,
    loopable: false,
    tags: ["notification", "message", "chime", "alert"],
  },
  {
    id: "sfx-success",
    name: "Success Arpeggio",
    kind: "sfx",
    category: "UI & notifications",
    description: "Rising three-note success sting.",
    seconds: 1.2,
    loopable: false,
    tags: ["success", "complete", "win", "sting"],
  },
  {
    id: "sfx-error",
    name: "Error Buzz",
    kind: "sfx",
    category: "UI & notifications",
    description: "Low double buzz — wrong answer or denied.",
    seconds: 0.6,
    loopable: false,
    tags: ["error", "buzz", "wrong", "denied"],
  },
  {
    id: "sfx-click",
    name: "Click",
    kind: "sfx",
    category: "UI & notifications",
    description: "Crisp UI click.",
    seconds: 0.12,
    loopable: false,
    tags: ["click", "ui", "button"],
  },
  {
    id: "sfx-shutter",
    name: "Camera Shutter",
    kind: "sfx",
    category: "UI & notifications",
    description: "Two-part camera shutter snap.",
    seconds: 0.35,
    loopable: false,
    tags: ["camera", "shutter", "photo", "snap"],
  },
  {
    id: "sfx-countdown",
    name: "Countdown Beeps",
    kind: "sfx",
    category: "UI & notifications",
    description: "Three short beeps and a long go tone.",
    seconds: 2.2,
    loopable: false,
    tags: ["countdown", "beep", "timer", "go"],
  },
  // Nature & ambience
  {
    id: "sfx-rain",
    name: "Rain",
    kind: "sfx",
    category: "Nature & ambience",
    description: "Steady rainfall wash — loopable ambience.",
    seconds: 8,
    loopable: true,
    tags: ["rain", "nature", "ambience", "weather"],
  },
  {
    id: "sfx-wind",
    name: "Wind",
    kind: "sfx",
    category: "Nature & ambience",
    description: "Slow gusting wind — loopable ambience.",
    seconds: 8,
    loopable: true,
    tags: ["wind", "nature", "ambience", "gust"],
  },
  {
    id: "sfx-birds",
    name: "Morning Birds",
    kind: "sfx",
    category: "Nature & ambience",
    description: "Light birdsong chirps over soft air.",
    seconds: 6,
    loopable: true,
    tags: ["birds", "morning", "nature", "chirp"],
  },
  {
    id: "sfx-thunder",
    name: "Thunder Rumble",
    kind: "sfx",
    category: "Nature & ambience",
    description: "Distant rolling thunder.",
    seconds: 3.5,
    loopable: false,
    tags: ["thunder", "storm", "rumble"],
  },
  // Crowd & room
  {
    id: "sfx-applause",
    name: "Applause",
    kind: "sfx",
    category: "Crowd & room",
    description: "Warm crowd applause swell and fade.",
    seconds: 4,
    loopable: false,
    tags: ["applause", "clap", "crowd", "cheer"],
  },
  {
    id: "sfx-room-tone",
    name: "Room Tone",
    kind: "sfx",
    category: "Crowd & room",
    description: "Quiet indoor room tone to fill edit gaps — loopable.",
    seconds: 8,
    loopable: true,
    tags: ["room tone", "silence", "gap", "ambience"],
  },
  {
    id: "sfx-cafe",
    name: "Café Murmur",
    kind: "sfx",
    category: "Crowd & room",
    description: "Soft background chatter wash — loopable.",
    seconds: 8,
    loopable: true,
    tags: ["cafe", "chatter", "crowd", "background"],
  },
];

export const soundById = (id: string) => BUILT_IN_SOUNDS.find((s) => s.id === id) ?? null;

export function searchSounds(query: string, category?: SoundCategory | "All"): BuiltInSound[] {
  const q = query.trim().toLowerCase();
  return BUILT_IN_SOUNDS.filter(
    (s) =>
      (!category || category === "All" || s.category === category) &&
      (!q ||
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.tags.some((t) => t.includes(q))),
  );
}

/* ---------------- deterministic synthesis helpers ---------------- */

/** Seeded PRNG so every render of a sound is identical. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

type Buf = Float32Array;

function tone(
  buf: Buf,
  sr: number,
  start: number,
  dur: number,
  freq: number,
  amp: number,
  opts: { attack?: number; decay?: number; harmonics?: number[]; glideTo?: number } = {},
) {
  const from = Math.max(0, Math.floor(start * sr));
  const to = Math.min(buf.length, Math.floor((start + dur) * sr));
  const attack = opts.attack ?? 0.01;
  const harmonics = opts.harmonics ?? [1];
  let phase = 0;
  for (let i = from; i < to; i++) {
    const t = (i - from) / sr;
    const f = opts.glideTo ? freq + (opts.glideTo - freq) * (t / dur) : freq;
    phase += (2 * Math.PI * f) / sr;
    const env =
      Math.min(1, t / attack) *
      (opts.decay ? Math.exp(-t / opts.decay) : Math.min(1, (dur - t) / 0.05));
    let v = 0;
    harmonics.forEach((h, hi) => {
      v += (Math.sin(phase * (hi + 1)) * h) / (hi + 1);
    });
    buf[i]! += amp * env * v;
  }
}

/** Filtered noise burst. `lowpass` 0..1 (lower = darker); highpass subtracts the lowpassed signal. */
function noise(
  buf: Buf,
  sr: number,
  start: number,
  dur: number,
  amp: number,
  opts: {
    seed?: number;
    lowpass?: number;
    highpass?: boolean;
    attack?: number;
    decay?: number;
    swell?: boolean;
    sweepTo?: number;
  } = {},
) {
  const rand = rng(opts.seed ?? 42);
  const from = Math.max(0, Math.floor(start * sr));
  const to = Math.min(buf.length, Math.floor((start + dur) * sr));
  let lp = 0;
  for (let i = from; i < to; i++) {
    const t = (i - from) / sr;
    const frac = dur > 0 ? t / dur : 0;
    const coeff = opts.sweepTo
      ? (opts.lowpass ?? 0.2) + (opts.sweepTo - (opts.lowpass ?? 0.2)) * frac
      : (opts.lowpass ?? 0.2);
    const white = rand() * 2 - 1;
    lp += Math.min(1, Math.max(0.001, coeff)) * (white - lp);
    const sig = opts.highpass ? white - lp : lp;
    const env = opts.swell
      ? Math.sin(Math.PI * Math.min(1, frac)) ** 1.5
      : Math.min(1, t / (opts.attack ?? 0.01)) *
        (opts.decay ? Math.exp(-t / opts.decay) : Math.min(1, (dur - t) / 0.05));
    buf[i]! += amp * env * sig;
  }
}

function kick(buf: Buf, sr: number, start: number, amp = 0.5) {
  tone(buf, sr, start, 0.28, 120, amp, { glideTo: 45, decay: 0.09, attack: 0.002 });
}
function hat(buf: Buf, sr: number, start: number, amp = 0.12, seed = 7) {
  noise(buf, sr, start, 0.06, amp, { seed, lowpass: 0.08, highpass: true, decay: 0.02 });
}
function snare(buf: Buf, sr: number, start: number, amp = 0.25, seed = 11) {
  noise(buf, sr, start, 0.18, amp, { seed, lowpass: 0.35, highpass: true, decay: 0.06 });
  tone(buf, sr, start, 0.12, 190, amp * 0.5, { decay: 0.04 });
}
function pluck(buf: Buf, sr: number, start: number, m: number, amp: number, decay = 0.9) {
  tone(buf, sr, start, Math.min(2.5, decay * 4), midi(m), amp, {
    decay,
    attack: 0.004,
    harmonics: [1, 0.45, 0.18, 0.06],
  });
}
function padChord(buf: Buf, sr: number, start: number, dur: number, notes: number[], amp: number) {
  for (const m of notes) {
    tone(buf, sr, start, dur, midi(m), amp, {
      attack: Math.min(1.2, dur / 3),
      harmonics: [1, 0.25],
    });
    tone(buf, sr, start, dur, midi(m) * 1.003, amp * 0.6, {
      attack: Math.min(1.4, dur / 3),
      harmonics: [1],
    });
  }
}

/** Scale so the loudest sample sits at `peak` (never clips). */
export function normalizePeak(buf: Buf, peak = 0.85): Buf {
  let max = 0;
  for (const v of buf) max = Math.max(max, Math.abs(v));
  if (max <= 0) return buf;
  const g = peak / max;
  const out = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = buf[i]! * g;
  return out;
}

/**
 * Make a rendered buffer loop seamlessly: blend the extra `fadeSeconds`
 * rendered past the loop point back over the head, then truncate.
 */
export function loopCrossfade(buf: Buf, sr: number, fadeSeconds = 0.5): Buf {
  const fade = Math.min(Math.floor(fadeSeconds * sr), Math.floor(buf.length / 2));
  if (fade <= 0) return buf;
  const out = buf.slice(0, buf.length - fade);
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    out[i] = out[i]! * w + buf[out.length + i]! * (1 - w);
  }
  return out;
}

/** Tile a seamless loop to exactly `seconds` (with a short end fade). */
export function tileLoop(loop: Buf, sr: number, seconds: number): Buf {
  const total = Math.max(1, Math.round(seconds * sr));
  const out = new Float32Array(total);
  for (let i = 0; i < total; i++) out[i] = loop[i % loop.length]!;
  const fade = Math.min(Math.floor(0.4 * sr), total);
  for (let i = 0; i < fade; i++) out[total - fade + i]! *= 1 - i / fade;
  return out;
}

/* ---------------- music beds ---------------- */

type BedSpec = {
  bpm: number;
  bars: number;
  /** Chord per bar as MIDI notes (root position-ish voicings). */
  chords: number[][];
  bass: number[];
  style: "piano" | "corporate" | "lofi" | "cinematic" | "upbeat" | "ambient";
};

const BEDS: Record<string, BedSpec> = {
  // C – Am – F – G at 60bpm, 4 bars = 16s
  "music-calm-piano": {
    bpm: 60,
    bars: 4,
    style: "piano",
    chords: [
      [60, 64, 67, 71],
      [57, 60, 64, 67],
      [53, 57, 60, 65],
      [55, 59, 62, 67],
    ],
    bass: [48, 45, 41, 43],
  },
  // C – G – Am – F at 100bpm would be 9.6s; use 60bpm feel with pulse = 16s
  "music-corporate-pulse": {
    bpm: 60,
    bars: 4,
    style: "corporate",
    chords: [
      [60, 64, 67],
      [59, 62, 67],
      [57, 60, 64],
      [57, 60, 65],
    ],
    bass: [48, 43, 45, 41],
  },
  "music-lofi": {
    bpm: 60,
    bars: 4,
    style: "lofi",
    chords: [
      [57, 60, 64, 67],
      [53, 57, 60, 64],
      [55, 59, 62, 65],
      [52, 55, 59, 62],
    ],
    bass: [45, 41, 43, 40],
  },
  "music-cinematic-pad": {
    bpm: 60,
    bars: 4,
    style: "cinematic",
    chords: [
      [50, 57, 62, 65],
      [46, 53, 58, 62],
      [48, 55, 60, 64],
      [50, 57, 62, 66],
    ],
    bass: [38, 34, 36, 38],
  },
  // 75bpm, 4 bars = 12.8s
  "music-upbeat": {
    bpm: 75,
    bars: 4,
    style: "upbeat",
    chords: [
      [60, 64, 67],
      [57, 60, 64],
      [53, 57, 60],
      [55, 59, 62],
    ],
    bass: [48, 45, 41, 43],
  },
  "music-ambient": {
    bpm: 60,
    bars: 4,
    style: "ambient",
    chords: [
      [60, 64, 67, 74],
      [59, 62, 67, 71],
      [57, 60, 64, 72],
      [59, 64, 67, 74],
    ],
    bass: [48, 47, 45, 47],
  },
};

function renderBed(spec: BedSpec, sr: number): Buf {
  const beat = 60 / spec.bpm;
  const bar = beat * 4;
  const loopSeconds = bar * spec.bars;
  const fade = 0.5;
  const buf = new Float32Array(Math.ceil((loopSeconds + fade) * sr));
  const rand = rng(1234);
  for (let b = 0; b < spec.bars; b++) {
    const at = b * bar;
    const chord = spec.chords[b % spec.chords.length]!;
    const bassNote = spec.bass[b % spec.bass.length]!;
    switch (spec.style) {
      case "piano": {
        padChord(
          buf,
          sr,
          at,
          bar + 0.3,
          chord.map((n) => n - 12),
          0.05,
        );
        tone(buf, sr, at, bar, midi(bassNote), 0.16, { decay: 1.6, harmonics: [1, 0.3] });
        const pattern = [0, 2, 1, 3, 2, 1, 2, 3];
        pattern.forEach((idx, i) =>
          pluck(buf, sr, at + i * (beat / 2), chord[idx % chord.length]! + 12, 0.14, 0.8),
        );
        break;
      }
      case "corporate": {
        padChord(buf, sr, at, bar + 0.2, chord, 0.045);
        for (let beatIdx = 0; beatIdx < 4; beatIdx++) {
          kick(buf, sr, at + beatIdx * beat, 0.32);
          hat(buf, sr, at + beatIdx * beat + beat / 2, 0.07, 20 + beatIdx);
          pluck(buf, sr, at + beatIdx * beat, bassNote + 12, 0.16, 0.35);
        }
        [0, 1, 2, 1].forEach((idx, i) =>
          pluck(buf, sr, at + i * beat + beat / 2, chord[idx % chord.length]! + 12, 0.1, 0.4),
        );
        break;
      }
      case "lofi": {
        padChord(buf, sr, at, bar + 0.3, chord, 0.07);
        tone(buf, sr, at, bar, midi(bassNote), 0.2, { decay: 1.2, harmonics: [1, 0.2] });
        kick(buf, sr, at, 0.4);
        kick(buf, sr, at + beat * 2.5, 0.3);
        snare(buf, sr, at + beat, 0.16, 31);
        snare(buf, sr, at + beat * 3, 0.16, 32);
        for (let i = 0; i < 8; i++) hat(buf, sr, at + i * (beat / 2), 0.045, 40 + i);
        chord.forEach((n, i) => pluck(buf, sr, at + i * (beat / 2), n + 12, 0.07, 1.1));
        break;
      }
      case "cinematic": {
        padChord(buf, sr, at, bar + 0.6, chord, 0.09);
        tone(buf, sr, at, bar + 0.4, midi(bassNote), 0.22, {
          attack: 0.8,
          harmonics: [1, 0.35, 0.1],
        });
        pluck(buf, sr, at + beat * 2, chord[chord.length - 1]! + 12, 0.06, 2.2);
        break;
      }
      case "upbeat": {
        padChord(buf, sr, at, bar + 0.15, chord, 0.05);
        for (let beatIdx = 0; beatIdx < 4; beatIdx++) {
          kick(buf, sr, at + beatIdx * beat, 0.42);
          if (beatIdx % 2 === 1) snare(buf, sr, at + beatIdx * beat, 0.2, 50 + beatIdx);
          hat(buf, sr, at + beatIdx * beat + beat / 2, 0.09, 60 + beatIdx);
          pluck(buf, sr, at + beatIdx * beat, bassNote + 12, 0.18, 0.3);
        }
        const arp = [0, 1, 2, 1, 0, 1, 2, 2];
        arp.forEach((idx, i) =>
          pluck(buf, sr, at + i * (beat / 2), chord[idx % chord.length]! + 12, 0.11, 0.35),
        );
        break;
      }
      case "ambient": {
        padChord(buf, sr, at, bar + 0.8, chord, 0.07);
        tone(buf, sr, at, bar + 0.5, midi(bassNote), 0.12, { attack: 1.2, harmonics: [1] });
        if (rand() > 0.3)
          pluck(buf, sr, at + beat * (1 + Math.floor(rand() * 3)), chord[3]! + 12, 0.05, 2.4);
        break;
      }
    }
  }
  if (spec.style === "lofi") {
    // Vinyl warmth: very low filtered noise + occasional crackle.
    noise(buf, sr, 0, loopSeconds + fade, 0.012, { seed: 99, lowpass: 0.05, attack: 0.5 });
    const crackle = rng(777);
    for (let i = 0; i < 40; i++)
      noise(buf, sr, crackle() * loopSeconds, 0.01, 0.05, {
        seed: 800 + i,
        lowpass: 0.6,
        decay: 0.003,
      });
  }
  return loopCrossfade(normalizePeak(buf, 0.8), sr, fade);
}

/* ---------------- SFX ---------------- */

function renderSfx(id: string, seconds: number, sr: number): Buf {
  // Loopable ambience renders 0.5s past the loop point for the crossfade.
  const loopable = ["sfx-rain", "sfx-wind", "sfx-birds", "sfx-room-tone", "sfx-cafe"].includes(id);
  const buf = new Float32Array(Math.ceil((seconds + (loopable ? 0.5 : 0)) * sr));
  switch (id) {
    case "sfx-whoosh":
      noise(buf, sr, 0, seconds, 0.9, { seed: 5, lowpass: 0.02, sweepTo: 0.5, swell: true });
      break;
    case "sfx-swoop-down":
      noise(buf, sr, 0, seconds, 0.85, { seed: 6, lowpass: 0.5, sweepTo: 0.02, swell: true });
      tone(buf, sr, 0, seconds, 900, 0.12, { glideTo: 220, attack: 0.08 });
      break;
    case "sfx-riser":
      noise(buf, sr, 0, seconds, 0.7, {
        seed: 8,
        lowpass: 0.01,
        sweepTo: 0.45,
        attack: seconds * 0.85,
      });
      tone(buf, sr, 0, seconds, 110, 0.22, {
        glideTo: 880,
        attack: seconds * 0.8,
        harmonics: [1, 0.4],
      });
      break;
    case "sfx-impact":
      tone(buf, sr, 0, seconds, 90, 0.95, {
        glideTo: 38,
        decay: 0.55,
        attack: 0.003,
        harmonics: [1, 0.5, 0.2],
      });
      noise(buf, sr, 0, 0.5, 0.5, { seed: 9, lowpass: 0.12, decay: 0.12 });
      break;
    case "sfx-pop":
      tone(buf, sr, 0, seconds, 420, 0.7, { glideTo: 980, decay: 0.05, attack: 0.003 });
      break;
    case "sfx-ding":
      tone(buf, sr, 0, seconds, 1568, 0.55, {
        decay: 0.35,
        attack: 0.002,
        harmonics: [1, 0.35, 0.12],
      });
      break;
    case "sfx-notification":
      tone(buf, sr, 0, 0.5, 880, 0.45, { decay: 0.18, harmonics: [1, 0.3] });
      tone(buf, sr, 0.16, 0.7, 1318, 0.45, { decay: 0.25, harmonics: [1, 0.3] });
      break;
    case "sfx-success":
      [659, 880, 1318].forEach((f, i) =>
        tone(buf, sr, i * 0.14, 0.9, f, 0.42, { decay: 0.3, harmonics: [1, 0.3, 0.1] }),
      );
      break;
    case "sfx-error":
      tone(buf, sr, 0, 0.22, 185, 0.5, { attack: 0.005, harmonics: [1, 0.6, 0.4] });
      tone(buf, sr, 0.28, 0.3, 164, 0.5, { attack: 0.005, harmonics: [1, 0.6, 0.4] });
      break;
    case "sfx-click":
      noise(buf, sr, 0, seconds, 0.8, { seed: 12, lowpass: 0.5, highpass: true, decay: 0.012 });
      break;
    case "sfx-shutter":
      noise(buf, sr, 0, 0.06, 0.85, { seed: 13, lowpass: 0.4, highpass: true, decay: 0.015 });
      noise(buf, sr, 0.13, 0.09, 0.7, { seed: 14, lowpass: 0.3, highpass: true, decay: 0.025 });
      break;
    case "sfx-countdown":
      [0, 0.55, 1.1].forEach((at) => tone(buf, sr, at, 0.18, 880, 0.45, { attack: 0.004 }));
      tone(buf, sr, 1.65, 0.55, 1320, 0.5, { attack: 0.004, harmonics: [1, 0.25] });
      break;
    case "sfx-rain":
      noise(buf, sr, 0, seconds + 0.5, 0.55, { seed: 21, lowpass: 0.16, attack: 0.4 });
      noise(buf, sr, 0, seconds + 0.5, 0.2, {
        seed: 22,
        lowpass: 0.05,
        highpass: true,
        attack: 0.4,
      });
      return loopCrossfade(normalizePeak(buf, 0.7), sr, 0.5);
    case "sfx-wind": {
      const rand = rng(23);
      for (let i = 0; i < 5; i++)
        noise(buf, sr, i * 1.7, 2.6, 0.5 + rand() * 0.3, {
          seed: 30 + i,
          lowpass: 0.03,
          sweepTo: 0.1,
          swell: true,
        });
      // Extra tail past the loop point for the crossfade.
      noise(buf, sr, seconds - 0.4, 1.2, 0.5, { seed: 35, lowpass: 0.05, swell: true });
      return loopCrossfade(normalizePeak(buf, 0.75), sr, 0.5);
    }
    case "sfx-birds": {
      noise(buf, sr, 0, seconds + 0.5, 0.05, { seed: 41, lowpass: 0.04, attack: 0.5 });
      const rand = rng(42);
      for (let i = 0; i < 14; i++) {
        const at = rand() * (seconds - 0.4);
        const base = 2600 + rand() * 1600;
        tone(buf, sr, at, 0.14, base, 0.16, {
          glideTo: base * (1.15 + rand() * 0.3),
          attack: 0.02,
        });
        if (rand() > 0.5)
          tone(buf, sr, at + 0.18, 0.11, base * 1.05, 0.13, { glideTo: base * 0.9, attack: 0.02 });
      }
      return loopCrossfade(normalizePeak(buf, 0.7), sr, 0.5);
    }
    case "sfx-thunder":
      noise(buf, sr, 0, seconds, 0.95, { seed: 51, lowpass: 0.015, attack: 0.25, decay: 1.1 });
      noise(buf, sr, 0.4, 2.4, 0.6, { seed: 52, lowpass: 0.03, attack: 0.5, decay: 0.9 });
      break;
    case "sfx-applause": {
      const rand = rng(61);
      noise(buf, sr, 0, seconds, 0.35, { seed: 62, lowpass: 0.22, highpass: true, swell: true });
      for (let i = 0; i < 260; i++) {
        const at = Math.pow(rand(), 0.8) * (seconds - 0.15);
        const density = Math.sin((Math.PI * at) / seconds);
        if (rand() > density + 0.15) continue;
        noise(buf, sr, at, 0.05, 0.28 + rand() * 0.3, {
          seed: 1000 + i,
          lowpass: 0.3,
          highpass: true,
          decay: 0.014,
        });
      }
      break;
    }
    case "sfx-room-tone":
      noise(buf, sr, 0, seconds + 0.5, 0.14, { seed: 71, lowpass: 0.008, attack: 0.5 });
      tone(buf, sr, 0, seconds + 0.5, 60, 0.015, { attack: 0.5 });
      return loopCrossfade(normalizePeak(buf, 0.12), sr, 0.5);
    case "sfx-cafe": {
      noise(buf, sr, 0, seconds + 0.5, 0.3, { seed: 81, lowpass: 0.06, attack: 0.5 });
      const rand = rng(82);
      for (let i = 0; i < 90; i++) {
        const at = rand() * seconds;
        const f = 300 + rand() * 700;
        tone(buf, sr, at, 0.12 + rand() * 0.2, f, 0.035, {
          glideTo: f * (0.85 + rand() * 0.4),
          attack: 0.04,
        });
      }
      return loopCrossfade(normalizePeak(buf, 0.65), sr, 0.5);
    }
    default:
      throw new Error(`Unknown built-in sound: ${id}`);
  }
  return normalizePeak(buf, 0.85);
}

/* ---------------- public render API ---------------- */

/**
 * Render a built-in sound to mono samples. Music beds and loopable
 * ambience tile seamlessly to `seconds` when given (default: one loop);
 * one-shot SFX always render at their natural length.
 */
export function renderSound(id: string, seconds?: number, sampleRate = 44100): Float32Array {
  const sound = soundById(id);
  if (!sound) throw new Error(`Unknown built-in sound: ${id}`);
  const bed = BEDS[id];
  if (bed) {
    const loop = renderBed(bed, sampleRate);
    return seconds && seconds > 0 ? tileLoop(loop, sampleRate, seconds) : loop;
  }
  const natural = renderSfx(id, sound.seconds, sampleRate);
  if (sound.loopable && seconds && seconds > 0) return tileLoop(natural, sampleRate, seconds);
  return natural;
}

/** Encode mono samples as a 16-bit PCM WAV blob (export/preview/download). */
export function encodeWavSamples(samples: Float32Array, sampleRate = 44100): Blob {
  const n = samples.length;
  const data = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o: number, s: string) =>
    [...s].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  data.setUint32(4, 36 + n * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, sampleRate, true);
  data.setUint32(28, sampleRate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  w(36, "data");
  data.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]!));
    data.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([data], { type: "audio/wav" });
}

export function renderSoundWav(id: string, seconds?: number): Blob {
  return encodeWavSamples(renderSound(id, seconds));
}

export const soundFileName = (sound: BuiltInSound, seconds?: number) =>
  `vocalis-${sound.id}${sound.loopable && seconds ? `-${Math.round(seconds)}s` : ""}.wav`;
