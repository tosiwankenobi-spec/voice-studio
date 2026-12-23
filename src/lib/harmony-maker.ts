import { applyLimiter } from "@/lib/enhance";
import { pitchShiftChannel } from "@/lib/pitch-shift";

/**
 * Harmony maker (Studio Sound page) — pitch-shifted copies of a
 * vocal at fixed musical intervals, mixed under the dry take and
 * spread across the stereo field. Reuses the pitch shifter's DSP
 * (resample + overlap-add time-stretch); there is no second
 * shifter. Mono in renders stereo out (dry centre, harmonies
 * panned); stereo in keeps its dry image and harmonies are built
 * from a mono mix of the input. Output passes Studio Sound's
 * -1 dB limiter; no interval or level 0 is the dry signal exactly.
 *
 * Honest limits: the interval is fixed, so the harmony follows
 * the melody note-for-note — when the melody moves against the
 * key, some harmony notes will simply be wrong (a third above is
 * a major third; minor-key lines often want a minor third). This
 * is not a key-aware harmonizer and not autotune. Formants shift
 * with the pitch (the shifter is formant-naive), so octave
 * harmonies sound chipmunk/giant, not like another singer.
 * Monophonic vocal works best; chords and full mixes smear.
 * Free, browser-local, nothing leaves the device until Save.
 */

export type HarmonyInterval = {
  id: string;
  name: string;
  /** Compact label for save names, e.g. "+3rd". */
  short: string;
  semitones: number;
};

export const HARMONY_INTERVALS: HarmonyInterval[] = [
  { id: "octave-down", name: "Octave down", short: "−8ve", semitones: -12 },
  { id: "fifth-below", name: "Fifth below", short: "−5th", semitones: -7 },
  { id: "third-below", name: "Third below", short: "−3rd", semitones: -4 },
  { id: "third-above", name: "Third above", short: "+3rd", semitones: 4 },
  { id: "fifth-above", name: "Fifth above", short: "+5th", semitones: 7 },
  { id: "octave-up", name: "Octave up", short: "+8ve", semitones: 12 },
];

export const MAX_HARMONIES = 3;

export type HarmonySettings = {
  /** Selected interval ids, at most MAX_HARMONIES. */
  intervals: string[];
  /** Harmony level against the dry voice, 0–100%. 0 = dry. */
  level: number;
  /** Stereo spread of the harmonies, 0–100% (0 = all centre). */
  spread: number;
};

export const HARMONY_DEFAULTS: HarmonySettings = {
  intervals: ["third-above"],
  level: 55,
  spread: 60,
};

export const HARMONY_LIMITS = {
  level: { min: 0, max: 100 },
  spread: { min: 0, max: 100 },
} as const;

export type HarmonyPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: HarmonySettings;
};

export const HARMONY_PRESETS: HarmonyPreset[] = [
  {
    id: "octave-double",
    name: "Octave double",
    blurb: "A quiet octave-up shadow — brightens a chorus line. Formants shift, so it reads as an effect, not a second singer.",
    settings: { intervals: ["octave-up"], level: 35, spread: 30 },
  },
  {
    id: "third-above",
    name: "Third above",
    blurb: "The classic harmony line, a major third over the melody. Wrong notes appear where the melody moves against the key.",
    settings: { intervals: ["third-above"], level: 55, spread: 60 },
  },
  {
    id: "fifth-stack",
    name: "Fifth stack",
    blurb: "Third and fifth above together — a triad stack over the lead, spread either side.",
    settings: { intervals: ["third-above", "fifth-above"], level: 50, spread: 80 },
  },
  {
    id: "choir-ish",
    name: "Choir-ish",
    blurb: "Octave below plus third and fifth above, spread wide. Honestly an approximation of a choir, not voices — one take, shifted three ways.",
    settings: { intervals: ["octave-down", "third-above", "fifth-above"], level: 45, spread: 90 },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/**
 * Clean a settings object: valid interval ids only, de-duplicated,
 * in canonical low-to-high order, capped at MAX_HARMONIES; level
 * and spread clamped, junk falls back to the defaults.
 */
export function sanitizeHarmony(settings: Partial<HarmonySettings>): HarmonySettings {
  const wanted = new Set(Array.isArray(settings.intervals) ? settings.intervals : []);
  const intervals = HARMONY_INTERVALS.filter((i) => wanted.has(i.id))
    .slice(0, MAX_HARMONIES)
    .map((i) => i.id);
  return {
    intervals,
    level: clamp(
      settings.level ?? HARMONY_DEFAULTS.level,
      HARMONY_LIMITS.level.min,
      HARMONY_LIMITS.level.max,
      HARMONY_DEFAULTS.level,
    ),
    spread: clamp(
      settings.spread ?? HARMONY_DEFAULTS.spread,
      HARMONY_LIMITS.spread.min,
      HARMONY_LIMITS.spread.max,
      HARMONY_DEFAULTS.spread,
    ),
  };
}

export function matchingHarmonyPreset(settings: HarmonySettings): HarmonyPreset | null {
  const clean = sanitizeHarmony(settings);
  return (
    HARMONY_PRESETS.find((p) => {
      const preset = sanitizeHarmony(p.settings);
      return (
        preset.level === clean.level &&
        preset.spread === clean.spread &&
        preset.intervals.length === clean.intervals.length &&
        preset.intervals.every((id, i) => id === clean.intervals[i])
      );
    }) ?? null
  );
}

/** Selected intervals as objects, low to high. */
export function selectedIntervals(settings: HarmonySettings): HarmonyInterval[] {
  const clean = sanitizeHarmony(settings);
  return HARMONY_INTERVALS.filter((i) => clean.intervals.includes(i.id));
}

/**
 * Pan position (-1 left … +1 right) for harmony `index` of
 * `count` at the given spread: several harmonies fan out evenly,
 * a single harmony sits off-centre so spread still does something.
 */
export function harmonyPan(index: number, count: number, spread: number): number {
  const s = clamp(spread, 0, 100, HARMONY_DEFAULTS.spread) / 100;
  if (count <= 1) return 0.6 * s;
  return (-1 + (2 * index) / (count - 1)) * s;
}

/** Linear pan gains: centre = full level both sides, hard pan = one side. */
export function panGains(pan: number): { left: number; right: number } {
  const p = clamp(pan, -1, 1, 0);
  return { left: 1 - Math.max(0, p), right: 1 - Math.max(0, -p) };
}

/**
 * Render dry + harmonies, always stereo out. No interval selected
 * or level 0 is the dry signal exactly (mono duplicated), no
 * limiter. Otherwise each harmony is the mono mix pitch-shifted
 * by its interval, panned, mixed at `level`, and the sum passes
 * the -1 dB limiter.
 */
export function renderHarmony(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<HarmonySettings>,
): Float32Array[] {
  const clean = sanitizeHarmony(settings);
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const chosen = selectedIntervals(clean);

  if (clean.level === 0 || chosen.length === 0) return [left.slice(), right.slice()];

  const n = left.length;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (left[i]! + right[i]!) / 2;

  const outL = left.slice();
  const outR = right.slice();
  const level = clean.level / 100;
  chosen.forEach((interval, index) => {
    const shifted = pitchShiftChannel(mono, interval.semitones);
    const gains = panGains(harmonyPan(index, chosen.length, clean.spread));
    for (let i = 0; i < n; i++) {
      outL[i] = outL[i]! + level * gains.left * shifted[i]!;
      outR[i] = outR[i]! + level * gains.right * shifted[i]!;
    }
  });
  return applyLimiter([outL, outR], sampleRate);
}

export function harmonyLabel(settings: HarmonySettings): string {
  const chosen = selectedIntervals(settings);
  if (chosen.length === 0) return "Harmony · dry";
  return `Harmony · ${chosen.map((i) => i.short).join(" + ")}`;
}

export function harmonyFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-harmony.${ext}`;
}

export function harmonySummary(settings: HarmonySettings, monoIn: boolean): string {
  const clean = sanitizeHarmony(settings);
  const chosen = selectedIntervals(clean);
  if (chosen.length === 0) return "No harmony interval selected — this renders the dry voice unchanged.";
  if (clean.level === 0) return "Harmony level is 0% — this renders the dry voice unchanged.";
  const preset = matchingHarmonyPreset(clean);
  const name = preset ? `${preset.name} preset` : "Custom harmonies";
  const list = chosen.map((i) => i.name.toLowerCase()).join(", ");
  return `${name}: ${list} at ${clean.level}% under the dry voice, ${clean.spread}% stereo spread${monoIn ? " — mono in, stereo out" : ""}.`;
}
