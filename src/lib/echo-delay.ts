import { applyLimiter } from "@/lib/enhance";
import { renderFeedbackDelay } from "@/lib/effects";

/**
 * Echo & delay maker (Studio Sound) — the dedicated full panel
 * for the feedback delay that also lives in the Effects rack.
 * Same DSP core (effects.ts renderFeedbackDelay, one delay-line
 * implementation): repeats darken through a one-pole lowpass
 * in the feedback loop. Adds what the rack doesn't have: BPM
 * sync divisions, ping-pong stereo bounce, longer times and
 * a labelled tail (output extends past the clip end, capped
 * at 10 s). Mix 0% is exact identity.
 *
 * Honest limits: classic feedback delay, not a modelled tape
 * machine or a real space; high feedback on dense audio turns
 * to wash, and ping-pong needs headphones or stereo speakers
 * to hear the bounce. Free, browser-local.
 */

export type EchoDivision = "1/4" | "dotted-1/8" | "1/8" | "1/16";

export const ECHO_DIVISIONS: { id: EchoDivision; name: string; beats: number }[] = [
  { id: "1/4", name: "Quarter (1/4)", beats: 1 },
  { id: "dotted-1/8", name: "Dotted eighth", beats: 0.75 },
  { id: "1/8", name: "Eighth (1/8)", beats: 0.5 },
  { id: "1/16", name: "Sixteenth (1/16)", beats: 0.25 },
];

export type EchoSettings = {
  /** Time source: fixed milliseconds or BPM-synced division. */
  mode: "ms" | "bpm";
  /** Delay time 30–2000 ms (ms mode). */
  delayMs: number;
  /** Tempo 40–240 BPM (bpm mode). */
  bpm: number;
  division: EchoDivision;
  /** Feedback 0..0.9 — how many repeats before they fade. */
  feedback: number;
  /** Wet mix 0..0.8. 0 is exact identity. */
  mix: number;
  /** Loop darkening 0..0.95 — repeats lose top end each bounce. */
  damping: number;
  /** Repeats bounce left-right-left (stereo out). */
  pingPong: boolean;
};

export const ECHO_DEFAULTS: EchoSettings = {
  mode: "bpm",
  delayMs: 375,
  bpm: 120,
  division: "dotted-1/8",
  feedback: 0.45,
  mix: 0.35,
  damping: 0.35,
  pingPong: true,
};

export type EchoPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: EchoSettings;
};

export const ECHO_PRESETS: EchoPreset[] = [
  {
    id: "slapback",
    name: "Slapback",
    blurb: "One quick rockabilly bounce thickening the voice.",
    settings: {
      mode: "ms",
      delayMs: 110,
      bpm: 120,
      division: "1/8",
      feedback: 0.18,
      mix: 0.3,
      damping: 0.2,
      pingPong: false,
    },
  },
  {
    id: "dotted-eighth",
    name: "Dotted eighth",
    blurb: "The U2-style rhythmic bounce, synced to 120 BPM, ping-ponging.",
    settings: { ...ECHO_DEFAULTS },
  },
  {
    id: "dub-echo",
    name: "Dub echo",
    blurb: "Long dark repeats that melt into the mix, dub-style.",
    settings: {
      mode: "ms",
      delayMs: 420,
      bpm: 90,
      division: "1/4",
      feedback: 0.65,
      mix: 0.4,
      damping: 0.55,
      pingPong: false,
    },
  },
  {
    id: "canyon",
    name: "Canyon",
    blurb: "Slow wide bounces across a stereo canyon.",
    settings: {
      mode: "ms",
      delayMs: 650,
      bpm: 80,
      division: "1/4",
      feedback: 0.75,
      mix: 0.45,
      damping: 0.35,
      pingPong: true,
    },
  },
];

export const ECHO_MAX_TAIL_SECONDS = 10;

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeEcho(settings: Partial<EchoSettings>): EchoSettings {
  const d = ECHO_DEFAULTS;
  return {
    mode: settings.mode === "ms" || settings.mode === "bpm" ? settings.mode : d.mode,
    delayMs: Math.round(clamp(settings.delayMs ?? d.delayMs, 30, 2000, d.delayMs)),
    bpm: Math.round(clamp(settings.bpm ?? d.bpm, 40, 240, d.bpm)),
    division: ECHO_DIVISIONS.some((x) => x.id === settings.division)
      ? (settings.division as EchoDivision)
      : d.division,
    feedback: Math.round(clamp(settings.feedback ?? d.feedback, 0, 0.9, d.feedback) * 100) / 100,
    mix: Math.round(clamp(settings.mix ?? d.mix, 0, 0.8, d.mix) * 100) / 100,
    damping: Math.round(clamp(settings.damping ?? d.damping, 0, 0.95, d.damping) * 100) / 100,
    pingPong: settings.pingPong ?? d.pingPong,
  };
}

export function matchingEchoPreset(settings: EchoSettings): EchoPreset | null {
  const clean = sanitizeEcho(settings);
  return (
    ECHO_PRESETS.find((p) => {
      const s = sanitizeEcho(p.settings);
      return (Object.keys(clean) as (keyof EchoSettings)[]).every((k) => s[k] === clean[k]);
    }) ?? null
  );
}

/** Effective delay time in ms (BPM division resolved). */
export function echoDelayMs(settings: Partial<EchoSettings>): number {
  const s = sanitizeEcho(settings);
  if (s.mode === "ms") return s.delayMs;
  const beats = ECHO_DIVISIONS.find((x) => x.id === s.division)?.beats ?? 0.75;
  return Math.round((60000 / s.bpm) * beats);
}

/**
 * Tail past the clip end: repeats until they fall about 60 dB,
 * capped at 10 s so wild feedback can't render a minute of echo.
 */
export function echoTailSeconds(settings: Partial<EchoSettings>): number {
  const s = sanitizeEcho(settings);
  if (s.mix <= 0) return 0;
  const delaySec = echoDelayMs(s) / 1000;
  const repeats =
    s.feedback <= 0 ? 1 : Math.ceil(Math.log(0.001) / Math.log(Math.min(s.feedback, 0.999)));
  return Math.min(ECHO_MAX_TAIL_SECONDS, repeats * delaySec);
}

export function echoOutputSeconds(seconds: number, settings: Partial<EchoSettings>): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return seconds + echoTailSeconds(settings);
}

/**
 * Render echo. Output extends by the tail; dry mixed under wet
 * by dry*(1-mix) + wet*mix (same law as the Effects rack), -1 dB
 * limiter, short end fade so a capped tail never clicks off.
 * Mix 0 returns an exact copy. Ping-pong renders stereo out
 * (mono in: dry centre, repeats bounce around it).
 */
export function renderEcho(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<EchoSettings>,
): Float32Array[] {
  const s = sanitizeEcho(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.mix <= 0) return channels.map((c) => c.slice());

  const inputs =
    s.pingPong && channels.length === 1 ? [channels[0]!, channels[0]!] : channels;
  const tailSamples = Math.round(echoTailSeconds(s) * sampleRate);
  const outLength = n + tailSamples;
  const wet = renderFeedbackDelay(
    inputs,
    outLength,
    sampleRate,
    echoDelayMs(s),
    s.feedback,
    s.damping,
    s.pingPong,
  );

  const mixed = inputs.map((input, c) => {
    const out = new Float32Array(outLength);
    const dryGain = 1 - s.mix;
    for (let i = 0; i < outLength; i++) {
      const dry = i < n ? input[i]! : 0;
      out[i] = dry * dryGain + wet[c]![i]! * s.mix;
    }
    const fade = tailSamples > 0 ? Math.min(tailSamples, Math.round(sampleRate * 0.03)) : 0;
    for (let i = 0; i < fade; i++) {
      const pos = outLength - fade + i;
      out[pos] = out[pos]! * (1 - i / fade);
    }
    return out;
  });

  return applyLimiter(mixed, sampleRate);
}

export function echoLabel(settings: EchoSettings): string {
  const preset = matchingEchoPreset(settings);
  return `Echo · ${preset ? preset.name : "Custom"}`;
}

export function echoFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-echo.${ext}`;
}

export function echoSummary(settings: EchoSettings): string {
  const s = sanitizeEcho(settings);
  if (s.mix <= 0) return "Mix at zero — this renders the original unchanged.";
  const preset = matchingEchoPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const time =
    s.mode === "bpm"
      ? `${echoDelayMs(s)} ms (${ECHO_DIVISIONS.find((x) => x.id === s.division)?.name} at ${s.bpm} BPM)`
      : `${s.delayMs} ms`;
  const bounce = s.pingPong ? " Ping-pong: repeats bounce left-right-left." : "";
  return `${name}: ${time} delay, ${Math.round(s.feedback * 100)}% feedback, ${Math.round(s.mix * 100)}% mix, repeats darkening in the loop.${bounce} The render extends ${echoTailSeconds(s).toFixed(1)}s past the clip end for the echo tail.`;
}
