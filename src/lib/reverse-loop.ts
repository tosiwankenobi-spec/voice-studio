/**
 * Reverse & loop maker (Studio Sound page) — pure logic/DSP.
 *
 * Reverse plays the clip backwards sample-for-sample. Loop repeats
 * the clip 2–20 times with an optional equal-power crossfade at
 * each join (the end of one pass overlaps the start of the next,
 * so the output is shorter than repeats × clip by one crossfade
 * per join). Ping-pong alternates forward / reversed passes, so
 * "Ping-pong x2" is forward then backwards. Optional auto-trim
 * removes near-silent head/tail before looping (amplitude
 * threshold, not speech-aware), and optional fade in/out apply to
 * the finished loop. Free and browser-local; the original is
 * never overwritten.
 */

export type ReverseLoopMode = "reverse" | "loop";

export type ReverseLoopSettings = {
  mode: ReverseLoopMode;
  /** Loop passes/copies, 2–20 (1 allowed in the pure layer = identity). */
  repeats: number;
  /** Join crossfade, 0–500 ms. */
  crossfadeMs: number;
  pingPong: boolean;
  /** Trim near-silent head/tail before looping. */
  autoTrim: boolean;
  fadeInSeconds: number;
  fadeOutSeconds: number;
};

export const MIN_REPEATS = 2;
export const MAX_REPEATS = 20;
export const MAX_CROSSFADE_MS = 500;
export const MAX_LOOP_FADE_SECONDS = 5;
/** Auto-trim threshold: samples quieter than -50 dBFS count as silence. */
export const AUTO_TRIM_THRESHOLD = 0.00316;

export const DEFAULT_REVERSE_LOOP: ReverseLoopSettings = {
  mode: "loop",
  repeats: 4,
  crossfadeMs: 50,
  pingPong: false,
  autoTrim: true,
  fadeInSeconds: 0,
  fadeOutSeconds: 0,
};

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

export function sanitizeReverseLoop(
  input: Partial<ReverseLoopSettings> | null | undefined,
): ReverseLoopSettings {
  const s = input ?? {};
  return {
    mode: s.mode === "reverse" ? "reverse" : "loop",
    repeats: Math.round(clamp(s.repeats ?? DEFAULT_REVERSE_LOOP.repeats, 1, MAX_REPEATS)),
    crossfadeMs: Math.round(clamp(s.crossfadeMs ?? 0, 0, MAX_CROSSFADE_MS)),
    pingPong: s.pingPong === true,
    autoTrim: s.autoTrim === true,
    fadeInSeconds: clamp(s.fadeInSeconds ?? 0, 0, MAX_LOOP_FADE_SECONDS),
    fadeOutSeconds: clamp(s.fadeOutSeconds ?? 0, 0, MAX_LOOP_FADE_SECONDS),
  };
}

/** Reverse one channel exactly (new array; input untouched). */
export function reverseChannel(channel: Float32Array): Float32Array {
  const out = new Float32Array(channel.length);
  for (let i = 0; i < channel.length; i++) out[i] = channel[channel.length - 1 - i]!;
  return out;
}

/**
 * Bounds [start, end) of the non-silent region across all channels,
 * with a small padding kept each side. All-silent (or empty) audio
 * returns the whole clip — auto-trim never deletes everything.
 */
export function silenceTrimBounds(
  channels: Float32Array[],
  sampleRate: number,
  threshold = AUTO_TRIM_THRESHOLD,
): { start: number; end: number } {
  const length = channels[0]?.length ?? 0;
  if (length === 0) return { start: 0, end: 0 };
  let start = length;
  let end = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      if (Math.abs(channel[i]!) > threshold) {
        if (i < start) start = i;
        if (i + 1 > end) end = i + 1;
      }
    }
  }
  if (end === 0) return { start: 0, end: length };
  const pad = Math.round(sampleRate * 0.01);
  return {
    start: Math.max(0, start - pad),
    end: Math.min(length, end + pad),
  };
}

/** The unit that gets repeated: source, auto-trimmed when asked. */
export function loopUnit(
  channels: Float32Array[],
  sampleRate: number,
  autoTrim: boolean,
): Float32Array[] {
  if (!autoTrim) return channels.map((c) => c.slice());
  const { start, end } = silenceTrimBounds(channels, sampleRate);
  return channels.map((c) => c.slice(start, end));
}

/** Crossfade samples actually used, capped at half the unit. */
export function crossfadeSamples(
  settings: ReverseLoopSettings,
  unitSamples: number,
  sampleRate: number,
): number {
  const wanted = Math.round((settings.crossfadeMs / 1000) * sampleRate);
  return Math.max(0, Math.min(wanted, Math.floor(unitSamples / 2)));
}

/** Exact output sample count for a render. */
export function reverseLoopOutputSamples(
  settings: ReverseLoopSettings,
  unitSamples: number,
  sampleRate: number,
): number {
  if (unitSamples <= 0) return 0;
  if (settings.mode === "reverse") return unitSamples;
  const joins = Math.max(0, settings.repeats - 1);
  return (
    settings.repeats * unitSamples - joins * crossfadeSamples(settings, unitSamples, sampleRate)
  );
}

export function reverseLoopLabel(settings: ReverseLoopSettings): string {
  if (settings.mode === "reverse") return "Reversed";
  return settings.pingPong ? `Ping-pong x${settings.repeats}` : `Loop x${settings.repeats}`;
}

export function reverseLoopFileName(
  sourceName: string,
  settings: ReverseLoopSettings,
  ext: string,
): string {
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clip";
  const tag =
    settings.mode === "reverse"
      ? "reversed"
      : settings.pingPong
        ? `ping-pong-x${settings.repeats}`
        : `loop-x${settings.repeats}`;
  return `${base}-${tag}.${ext}`;
}

/**
 * Render the reverse/loop. `channels` is the full source; in loop
 * mode the repeated unit is auto-trimmed first when enabled (so
 * `unitSamples` for duration maths is the trimmed length — use
 * `loopUnit` + `reverseLoopOutputSamples` for the readout).
 */
export function renderReverseLoop(
  channels: Float32Array[],
  sampleRate: number,
  rawSettings: Partial<ReverseLoopSettings>,
): Float32Array[] {
  const settings = sanitizeReverseLoop(rawSettings);
  if (channels.length === 0 || (channels[0]?.length ?? 0) === 0) {
    return channels.map(() => new Float32Array(0));
  }
  if (settings.mode === "reverse") {
    return channels.map(reverseChannel);
  }

  const unit = loopUnit(channels, sampleRate, settings.autoTrim);
  const unitLength = unit[0]!.length;
  const fade = crossfadeSamples(settings, unitLength, sampleRate);
  const total = reverseLoopOutputSamples(settings, unitLength, sampleRate);
  const step = unitLength - fade;

  return unit.map((channel) => {
    const reversed = settings.pingPong ? reverseChannel(channel) : null;
    const out = new Float32Array(total);
    for (let pass = 0; pass < settings.repeats; pass++) {
      const segment = reversed && pass % 2 === 1 ? reversed : channel;
      const offset = pass * step;
      for (let i = 0; i < unitLength; i++) {
        const pos = offset + i;
        if (pos >= total) break;
        let gain = 1;
        if (fade > 0 && pass > 0 && i < fade) {
          // Incoming pass fades in over the previous pass's tail.
          gain = Math.sin((i / fade) * (Math.PI / 2));
        } else if (fade > 0 && pass < settings.repeats - 1 && i >= unitLength - fade) {
          gain = Math.cos(((i - (unitLength - fade)) / fade) * (Math.PI / 2));
        }
        out[pos] = out[pos]! + segment[i]! * gain;
      }
    }
    applyEdgeFades(out, sampleRate, settings.fadeInSeconds, settings.fadeOutSeconds);
    return out;
  });
}

/** Equal-power fade in/out on the finished render, in place. */
function applyEdgeFades(
  out: Float32Array,
  sampleRate: number,
  fadeInSeconds: number,
  fadeOutSeconds: number,
) {
  const half = Math.floor(out.length / 2);
  const fadeIn = Math.min(half, Math.round(fadeInSeconds * sampleRate));
  const fadeOut = Math.min(half, Math.round(fadeOutSeconds * sampleRate));
  for (let i = 0; i < fadeIn; i++) {
    out[i] = out[i]! * Math.sin((i / fadeIn) * (Math.PI / 2));
  }
  for (let i = 0; i < fadeOut; i++) {
    const pos = out.length - 1 - i;
    out[pos] = out[pos]! * Math.sin((i / fadeOut) * (Math.PI / 2));
  }
}
