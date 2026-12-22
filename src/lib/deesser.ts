import { applyLimiter } from "./enhance";
import { windowLevelsDb } from "./silence-trim";

/**
 * De-esser & breath control (Studio Sound page) — pure, browser-local
 * DSP, free, no credits, nothing leaves the device until Save.
 *
 * De-esser is split-band: a high-pass at the chosen frequency splits
 * each channel into matched low/high bands (Linkwitz-Riley style); a stereo-linked
 * detector watches the high band and gain reduction is applied ONLY
 * to that band, so vowels/body stay untouched while harsh "s"/"sh"
 * bursts are pulled down. Amount caps the reduction; threshold sets
 * how loud the high band must be before it engages.
 *
 * Breath control is a heuristic, NOT AI: quiet broadband bursts
 * sitting between louder speech (level well below the speech
 * reference but with a high share of high-frequency energy, unlike
 * room tone/silence) are flagged as likely breaths and turned down
 * by the chosen amount — reduced, never removed. Quiet words,
 * lip smacks and soft consonants can be mistaken for breaths, and
 * loud breaths overlapping speech are missed; the panel lists every
 * detected timestamp so the user can preview before saving.
 */

export type DeesserPresetId = "gentle" | "standard" | "strong";

export type DeesserSettings = {
  deessEnabled: boolean;
  /** Maximum high-band gain reduction, dB (0 = off). */
  amountDb: number;
  /** High-band level (dBFS) where reduction starts. */
  thresholdDb: number;
  /** Split frequency, Hz. */
  frequencyHz: number;
  breathEnabled: boolean;
  /** How much detected breaths are turned down, dB (0 = off). */
  breathReductionDb: number;
};

export const DEESSER_PRESETS: Array<{
  id: DeesserPresetId;
  label: string;
  blurb: string;
  settings: Pick<DeesserSettings, "amountDb" | "thresholdDb" | "frequencyHz">;
}> = [
  {
    id: "gentle",
    label: "Gentle",
    blurb: "Takes the edge off only the loudest sibilance. Safest for natural consonants.",
    settings: { amountDb: 3, thresholdDb: -24, frequencyHz: 5500 },
  },
  {
    id: "standard",
    label: "Standard",
    blurb: "Good default for close-mic narration and podcast voice.",
    settings: { amountDb: 6, thresholdDb: -30, frequencyHz: 5000 },
  },
  {
    id: "strong",
    label: "Strong",
    blurb: "For harsh, spitty recordings. Preview — too much dulls consonants toward a lisp.",
    settings: { amountDb: 10, thresholdDb: -36, frequencyHz: 4500 },
  },
];

export const DEFAULT_DEESSER: DeesserSettings = {
  deessEnabled: true,
  amountDb: 6,
  thresholdDb: -30,
  frequencyHz: 5000,
  breathEnabled: true,
  breathReductionDb: 6,
};

export const MIN_AMOUNT_DB = 0;
export const MAX_AMOUNT_DB = 12;
export const MIN_THRESHOLD_DB = -48;
export const MAX_THRESHOLD_DB = -12;
export const MIN_FREQUENCY_HZ = 3000;
export const MAX_FREQUENCY_HZ = 9000;
export const MIN_BREATH_DB = 0;
export const MAX_BREATH_DB = 18;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const lin = (db: number) => Math.pow(10, db / 20);
const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export function sanitizeDeesser(s: DeesserSettings): DeesserSettings {
  return {
    deessEnabled: s.deessEnabled !== false,
    amountDb: clamp(finiteOr(s.amountDb, DEFAULT_DEESSER.amountDb), MIN_AMOUNT_DB, MAX_AMOUNT_DB),
    thresholdDb: clamp(
      finiteOr(s.thresholdDb, DEFAULT_DEESSER.thresholdDb),
      MIN_THRESHOLD_DB,
      MAX_THRESHOLD_DB,
    ),
    frequencyHz: Math.round(
      clamp(
        finiteOr(s.frequencyHz, DEFAULT_DEESSER.frequencyHz),
        MIN_FREQUENCY_HZ,
        MAX_FREQUENCY_HZ,
      ),
    ),
    breathEnabled: s.breathEnabled !== false,
    breathReductionDb: clamp(
      finiteOr(s.breathReductionDb, DEFAULT_DEESSER.breathReductionDb),
      MIN_BREATH_DB,
      MAX_BREATH_DB,
    ),
  };
}

export function deesserPresetId(s: DeesserSettings): DeesserPresetId | "custom" {
  const clean = sanitizeDeesser(s);
  return (
    DEESSER_PRESETS.find(
      (p) =>
        p.settings.amountDb === clean.amountDb &&
        p.settings.thresholdDb === clean.thresholdDb &&
        p.settings.frequencyHz === clean.frequencyHz,
    )?.id ?? "custom"
  );
}

export const deessActive = (s: DeesserSettings) => {
  const clean = sanitizeDeesser(s);
  return clean.deessEnabled && clean.amountDb > 0;
};
export const breathActive = (s: DeesserSettings) => {
  const clean = sanitizeDeesser(s);
  return clean.breathEnabled && clean.breathReductionDb > 0;
};
export const isDeesserIdentity = (s: DeesserSettings) => !deessActive(s) && !breathActive(s);

const fmtDb = (v: number) => (Number.isInteger(v) ? `${v}` : v.toFixed(1));

export function deesserLabel(s: DeesserSettings): string {
  const parts: string[] = [];
  if (deessActive(s)) parts.push("De-essed");
  if (breathActive(s)) parts.push(`Breaths -${fmtDb(sanitizeDeesser(s).breathReductionDb)}dB`);
  return parts.length ? parts.join(" · ") : "De-esser · unchanged";
}

export function deesserSummary(s: DeesserSettings): string {
  const clean = sanitizeDeesser(s);
  const parts: string[] = [];
  if (deessActive(clean))
    parts.push(
      `de-ess up to ${fmtDb(clean.amountDb)} dB above ${fmtDb(clean.thresholdDb)} dB at ${clean.frequencyHz} Hz`,
    );
  if (breathActive(clean)) parts.push(`breaths turned down ${fmtDb(clean.breathReductionDb)} dB`);
  return parts.length ? parts.join(", ") : "no change";
}

export function deesserFileName(sourceName: string, s: DeesserSettings, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  const tag = deesserLabel(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base} - ${tag}.${ext}`;
}

/* ---------------- RBJ high-pass (split band) ---------------- */

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

function highPass(freq: number, sampleRate: number): Biquad {
  const f = clamp(freq, 100, sampleRate * 0.45);
  const w = (2 * Math.PI * f) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyBiquadChannel(ch: Float32Array, f: Biquad): Float32Array {
  const out = new Float32Array(ch.length);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i]!;
    const y = f.b0 * x + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    out[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return out;
}

function lowPass(freq: number, sampleRate: number): Biquad {
  const f = clamp(freq, 100, sampleRate * 0.45);
  const w = (2 * Math.PI * f) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return {
    b0: (1 - cos) / 2 / a0,
    b1: (1 - cos) / a0,
    b2: (1 - cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

/**
 * Linkwitz-Riley style split: two cascaded Butterworth high-passes
 * for the high band and the matched low-passes for the low band.
 * The pair sums to flat magnitude with matched phase, so scaling
 * only the high band doesn't comb-filter the crossover region
 * (input − high would, because the high band is phase-shifted).
 */
export function highBand(
  channels: Float32Array[],
  sampleRate: number,
  freq: number,
): Float32Array[] {
  const f = highPass(freq, sampleRate);
  return channels.map((ch) => applyBiquadChannel(applyBiquadChannel(ch, f), f));
}

export function lowBand(
  channels: Float32Array[],
  sampleRate: number,
  freq: number,
): Float32Array[] {
  const f = lowPass(freq, sampleRate);
  return channels.map((ch) => applyBiquadChannel(applyBiquadChannel(ch, f), f));
}

/**
 * Stereo-linked high-band gain-reduction envelope, in dB of reduction
 * (positive = turning the high band down). Detector: peak envelope of
 * the mono high band, 1 ms attack / 60 ms release; reduction grows
 * at 0.7 dB per dB over threshold, capped at the amount.
 */
export function deessReductionDb(
  channels: Float32Array[],
  sampleRate: number,
  s: DeesserSettings,
): Float32Array {
  const clean = sanitizeDeesser(s);
  const n = channels[0]?.length ?? 0;
  const gr = new Float32Array(n);
  if (!n || !sampleRate || !deessActive(clean)) return gr;
  const highs = highBand(channels, sampleRate, clean.frequencyHz);
  const attack = Math.exp(-1 / (0.001 * sampleRate));
  const release = Math.exp(-1 / (0.06 * sampleRate));
  const smooth = Math.exp(-1 / (0.005 * sampleRate));
  let env = 0;
  let g = 0;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (const h of highs) peak = Math.max(peak, Math.abs(h[i]!));
    env = peak > env ? attack * env + (1 - attack) * peak : release * env + (1 - release) * peak;
    const over = toDb(env) - clean.thresholdDb;
    const target = over > 0 ? Math.min(clean.amountDb, over * 0.7) : 0;
    g = smooth * g + (1 - smooth) * target;
    gr[i] = g;
  }
  return gr;
}

export type BreathSegment = {
  start: number;
  end: number;
  seconds: number;
  /** Loudest 10 ms window in the segment, dBFS. */
  peakDb: number;
};

const BREATH_WINDOW_SECONDS = 0.01;

/**
 * Detect likely breaths: quiet broadband bursts between louder
 * speech. A 10 ms window is a candidate when its level sits well
 * below the speech reference (90th percentile) but above the floor,
 * and a good share of its energy is high-frequency (breath noise),
 * unlike room tone or silence. Runs of 0.1–1.5 s with louder speech
 * within 0.6 s on BOTH sides are kept. Heuristic — see header.
 */
export function detectBreaths(channels: Float32Array[], sampleRate: number): BreathSegment[] {
  const n = channels[0]?.length ?? 0;
  if (!n || !sampleRate) return [];
  const levels = windowLevelsDb(channels, sampleRate);
  if (levels.length < 20) return [];
  const finite = levels.filter(Number.isFinite).sort((a, b) => a - b);
  if (!finite.length) return [];
  const ref = finite[Math.min(finite.length - 1, Math.floor(finite.length * 0.9))]!;
  if (!Number.isFinite(ref) || ref < -60) return [];

  // High-frequency share per window (mono, high-passed at 2 kHz).
  const mono = new Float32Array(n);
  for (const ch of channels)
    for (let i = 0; i < n; i++) mono[i] = mono[i]! + ch[i]! / channels.length;
  const hf = applyBiquadChannel(mono, highPass(2000, sampleRate));
  const win = Math.max(1, Math.round(BREATH_WINDOW_SECONDS * sampleRate));
  const hfRatio: number[] = [];
  for (let start = 0; start < n; start += win) {
    const end = Math.min(n, start + win);
    let hfSum = 0;
    let bbSum = 0;
    for (let i = start; i < end; i++) {
      hfSum += hf[i]! * hf[i]!;
      bbSum += mono[i]! * mono[i]!;
    }
    hfRatio.push(bbSum > 0 ? Math.sqrt(hfSum / bbSum) : 0);
  }

  const candidate = levels.map(
    (db, i) =>
      Number.isFinite(db) && db < ref - 13 && db > ref - 42 && db > -62 && (hfRatio[i] ?? 0) > 0.3,
  );
  // Fill holes of up to 2 windows inside a run (breath level wobbles).
  for (let i = 0; i < candidate.length; i++) {
    if (candidate[i]) continue;
    const before = candidate[i - 1] ?? false;
    const after = candidate[i + 1] ?? false;
    const after2 = candidate[i + 2] ?? false;
    if (before && (after || after2)) candidate[i] = true;
  }

  const speechNear = (from: number, to: number) => {
    for (let i = Math.max(0, from); i < Math.min(levels.length, to); i++) {
      if ((levels[i] ?? -Infinity) > ref - 12) return true;
    }
    return false;
  };

  const segments: BreathSegment[] = [];
  let runStart: number | null = null;
  for (let i = 0; i <= candidate.length; i++) {
    const isCand = i < candidate.length && candidate[i];
    if (isCand && runStart === null) runStart = i;
    if (!isCand && runStart !== null) {
      const seconds = (i - runStart) * BREATH_WINDOW_SECONDS;
      const look = Math.round(0.6 / BREATH_WINDOW_SECONDS);
      if (
        seconds >= 0.1 &&
        seconds <= 1.5 &&
        speechNear(runStart - look, runStart) &&
        speechNear(i, i + look)
      ) {
        let peakDb = -Infinity;
        for (let j = runStart; j < i; j++) peakDb = Math.max(peakDb, levels[j] ?? -Infinity);
        segments.push({
          start: runStart * BREATH_WINDOW_SECONDS,
          end: Math.min(n / sampleRate, i * BREATH_WINDOW_SECONDS),
          seconds,
          peakDb,
        });
      }
      runStart = null;
    }
  }
  return segments;
}

/** Gain multiplier for a breath segment interior at the reduction. */
export const breathGain = (reductionDb: number) =>
  lin(-clamp(finiteOr(reductionDb, 0), MIN_BREATH_DB, MAX_BREATH_DB));

export type DeesserAnalysis = {
  /** Max high-band reduction over the clip, dB. */
  maxGrDb: number;
  /** Mean reduction while active (>0.5 dB), dB. */
  activeAvgGrDb: number;
  /** Fraction of the clip where reduction exceeds 0.5 dB. */
  activeFraction: number;
  breaths: BreathSegment[];
};

export function analyzeDeesser(
  channels: Float32Array[],
  sampleRate: number,
  s: DeesserSettings,
): DeesserAnalysis {
  const gr = deessReductionDb(channels, sampleRate, s);
  let max = 0;
  let activeSum = 0;
  let active = 0;
  for (let i = 0; i < gr.length; i++) {
    const v = gr[i]!;
    if (v > max) max = v;
    if (v > 0.5) {
      activeSum += v;
      active++;
    }
  }
  return {
    maxGrDb: max,
    activeAvgGrDb: active ? activeSum / active : 0,
    activeFraction: gr.length ? active / gr.length : 0,
    breaths: detectBreaths(channels, sampleRate),
  };
}

/**
 * Combined render: split-band de-ess, then breath reduction with
 * 40 ms ramps, then Studio Sound's -1 dB limiter. Identity settings
 * return an exact copy (no limiter). Duration never changes.
 */
export function renderDeesser(
  channels: Float32Array[],
  sampleRate: number,
  s: DeesserSettings,
): Float32Array[] {
  const clean = sanitizeDeesser(s);
  const n = channels[0]?.length ?? 0;
  if (!n || !sampleRate || isDeesserIdentity(clean)) {
    return channels.map((ch) => ch.slice());
  }
  let out: Float32Array[];
  if (deessActive(clean)) {
    const highs = highBand(channels, sampleRate, clean.frequencyHz);
    const lows = lowBand(channels, sampleRate, clean.frequencyHz);
    const gr = deessReductionDb(channels, sampleRate, clean);
    out = channels.map((ch, c) => {
      const high = highs[c]!;
      const low = lows[c]!;
      const res = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        // Low band untouched; high band scaled by detector gain.
        res[i] = low[i]! + high[i]! * lin(-gr[i]!);
      }
      return res;
    });
  } else {
    out = channels.map((ch) => ch.slice());
  }

  if (breathActive(clean)) {
    const breaths = detectBreaths(channels, sampleRate);
    if (breaths.length) {
      const target = breathGain(clean.breathReductionDb);
      const ramp = Math.max(1, Math.round(0.04 * sampleRate));
      const gain = new Float32Array(n).fill(1);
      for (const b of breaths) {
        const start = Math.round(b.start * sampleRate);
        const end = Math.min(n, Math.round(b.end * sampleRate));
        for (let i = start; i < end; i++) gain[i] = target;
        for (let i = 1; i <= ramp; i++) {
          const t = i / ramp;
          const down = 1 + (target - 1) * t;
          const up = target + (1 - target) * t;
          if (start - ramp + i - 1 >= 0)
            gain[start - ramp + i - 1] = Math.min(gain[start - ramp + i - 1]!, down);
          if (end + i - 1 < n) gain[end + i - 1] = Math.min(gain[end + i - 1]!, up);
        }
      }
      out = out.map((ch) => {
        const res = new Float32Array(n);
        for (let i = 0; i < n; i++) res[i] = ch[i]! * gain[i]!;
        return res;
      });
    }
  }
  return applyLimiter(out, sampleRate);
}
