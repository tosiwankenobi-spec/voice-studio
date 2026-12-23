import { applyLimiter } from "@/lib/enhance";

/**
 * Tape stop & spin-up (Studio Sound) — varispeed ramp effect.
 * Playback rate ramps to zero (pitch dives with speed, exactly
 * like a tape machine or turntable stopping — honest varispeed,
 * NOT pitch-preserved time-stretch), optionally holds silence,
 * then spins back up resuming where it stopped. Modes: stop
 * only, stop + spin-up, spin-up intro from the clip start.
 * Linear or exponential rate curve; resampled with linear
 * interpolation; -1 dB limiter. Free, browser-local.
 *
 * Honest limits: pitch follows speed by design, the extreme
 * slow end is rumble, and this is not a DJ scratch — there is
 * no hand on the record, just one clean ramp.
 */

export type TapeMode = "stop" | "stop-spin" | "spin-intro";
export type TapeCurve = "linear" | "exponential";

export type TapeSettings = {
  mode: TapeMode;
  /** Where the stop begins, seconds into the clip. */
  pointSec: number;
  /** Ramp duration down (and up), 0.2–3 s. */
  rampSec: number;
  /** Silence held at full stop, 0–2 s (stop-spin only). */
  holdSec: number;
  curve: TapeCurve;
};

export const TAPE_DEFAULTS: TapeSettings = {
  mode: "stop-spin",
  pointSec: 2,
  rampSec: 1,
  holdSec: 0.3,
  curve: "exponential",
};

export const TAPE_LIMITS = {
  rampSec: { min: 0.2, max: 3 },
  holdSec: { min: 0, max: 2 },
} as const;

export const TAPE_MODE_NAMES: Record<TapeMode, string> = {
  stop: "Stop only",
  "stop-spin": "Stop + spin-up",
  "spin-intro": "Spin-up intro",
};

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeTape(settings: Partial<TapeSettings>): TapeSettings {
  const d = TAPE_DEFAULTS;
  return {
    mode:
      settings.mode === "stop" || settings.mode === "spin-intro" ? settings.mode : "stop-spin",
    pointSec: Math.max(0, clamp(settings.pointSec ?? d.pointSec, 0, 3600, d.pointSec)),
    rampSec: clamp(settings.rampSec ?? d.rampSec, 0.2, 3, d.rampSec),
    holdSec: clamp(settings.holdSec ?? d.holdSec, 0, 2, d.holdSec),
    curve: settings.curve === "linear" ? "linear" : "exponential",
  };
}

/** Rate at fraction u (0–1) through a ramp down; up is mirrored. */
export function tapeRateDown(u: number, curve: TapeCurve): number {
  const t = Math.min(1, Math.max(0, u));
  if (curve === "linear") return 1 - t;
  // Exponential decay normalised to hit exactly 0 at u=1.
  const k = 3;
  return (Math.exp(-k * t) - Math.exp(-k)) / (1 - Math.exp(-k));
}

/** Source seconds consumed during one ramp (integral of rate). */
export function tapeRampSourceSeconds(rampSec: number, curve: TapeCurve): number {
  const steps = 200;
  let sum = 0;
  for (let i = 0; i < steps; i++) sum += tapeRateDown((i + 0.5) / steps, curve);
  return (sum / steps) * rampSec;
}

/** Exact output duration for a clip of `durationSec`. */
export function tapeOutputSeconds(durationSec: number, settings: Partial<TapeSettings>): number {
  const clean = sanitizeTape(settings);
  const dur = Math.max(0, durationSec);
  const point = Math.min(clean.pointSec, dur);
  const rampSource = tapeRampSourceSeconds(clean.rampSec, clean.curve);
  if (clean.mode === "stop") {
    if (point >= dur) return dur;
    return point + clean.rampSec;
  }
  if (clean.mode === "spin-intro") {
    return clean.rampSec + Math.max(0, dur - rampSource);
  }
  // stop-spin: normal + ramp + hold + ramp + remaining normal.
  const consumed = point + 2 * rampSource;
  return point + 2 * clean.rampSec + clean.holdSec + Math.max(0, dur - consumed);
}

type Segment = { durSec: number; rate: (u: number) => number; gain?: (u: number) => number };

function segments(durationSec: number, clean: TapeSettings): Segment[] {
  const point = Math.min(clean.pointSec, durationSec);
  const rampSource = tapeRampSourceSeconds(clean.rampSec, clean.curve);
  // Fade the last/first 10% of ramps so the stopped moment is
  // silence, not a frozen DC sample.
  const down: Segment = {
    durSec: clean.rampSec,
    rate: (u) => tapeRateDown(u, clean.curve),
    gain: (u) => Math.min(1, (1 - u) / 0.1),
  };
  const up: Segment = {
    durSec: clean.rampSec,
    rate: (u) => tapeRateDown(1 - u, clean.curve),
    gain: (u) => Math.min(1, u / 0.1),
  };
  const normal = (durSec: number): Segment => ({ durSec, rate: () => 1 });
  if (clean.mode === "spin-intro") {
    return [up, normal(Math.max(0, durationSec - rampSource))];
  }
  if (clean.mode === "stop") return [normal(point), down];
  return [
    normal(point),
    down,
    { durSec: clean.holdSec, rate: () => 0, gain: () => 0 },
    up,
    normal(Math.max(0, durationSec - point - 2 * rampSource)),
  ];
}

/**
 * Render the tape effect. Stop mode with the point at/past the
 * end is an exact copy. Otherwise output length follows
 * tapeOutputSeconds, through the -1 dB limiter, channel count
 * preserved.
 */
export function renderTapeStop(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<TapeSettings>,
): Float32Array[] {
  const clean = sanitizeTape(settings);
  const left = channels[0] ?? new Float32Array(0);
  if (left.length === 0) return channels.map((ch) => new Float32Array(ch));
  const durationSec = left.length / sampleRate;
  if (clean.mode === "stop" && clean.pointSec >= durationSec) {
    return channels.map((ch) => new Float32Array(ch));
  }
  const segs = segments(durationSec, clean).filter((s) => s.durSec > 0);
  const outLen = Math.max(
    1,
    Math.round(segs.reduce((a, s) => a + s.durSec, 0) * sampleRate),
  );
  const out = channels.map(() => new Float32Array(outLen));
  let pos = 0; // source position, samples
  let outIdx = 0;
  for (const seg of segs) {
    const segSamples = Math.round(seg.durSec * sampleRate);
    for (let i = 0; i < segSamples && outIdx < outLen; i++, outIdx++) {
      const u = segSamples > 0 ? i / segSamples : 1;
      const rate = seg.rate(u);
      const gain = seg.gain ? seg.gain(u) : 1;
      for (let ch = 0; ch < channels.length; ch++) {
        const src = channels[ch]!;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const a = idx >= 0 && idx < src.length ? src[idx]! : 0;
        const b = idx + 1 >= 0 && idx + 1 < src.length ? src[idx + 1]! : 0;
        out[ch]![outIdx] = (a + (b - a) * frac) * gain;
      }
      pos += rate;
    }
  }
  return applyLimiter(out, sampleRate);
}

export function tapeLabel(settings: TapeSettings): string {
  return `Tape stop · ${TAPE_MODE_NAMES[sanitizeTape(settings).mode]}`;
}

export function tapeFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-tape-stop.${ext}`;
}

export function tapeSummary(settings: TapeSettings, durationSec: number): string {
  const clean = sanitizeTape(settings);
  const out = tapeOutputSeconds(durationSec, clean);
  const where =
    clean.mode === "spin-intro"
      ? "spins up from silence at the very start"
      : `stops at ${clean.pointSec.toFixed(1)}s`;
  return `${TAPE_MODE_NAMES[clean.mode]}: ${where}, ${clean.rampSec.toFixed(1)}s ${clean.curve} ramp${clean.mode === "stop-spin" && clean.holdSec > 0 ? `, ${clean.holdSec.toFixed(1)}s held silence` : ""} — pitch dives with speed (varispeed, not pitch-preserved). Output ${out.toFixed(1)}s from your ${durationSec.toFixed(1)}s clip.`;
}
