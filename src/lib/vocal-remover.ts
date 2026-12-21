import { applyLimiter } from "./enhance";

/**
 * Vocal remover / centre extractor (Studio Sound page) — pure
 * logic/DSP, mid/side based.
 *
 * mid = (L+R)/2 is everything identical in both channels — in a
 * typical stereo mix that's the lead vocal (plus centred bass and
 * kick). side = (L−R)/2 is everything that differs — stereo
 * instruments, reverb tails, backing vocals panned off-centre.
 *
 * Remove centre (karaoke backing): L′ = c·mid + side,
 * R′ = c·mid − side, where c is the blend (0 = centre fully
 * removed, 100% = unchanged). The pure-side result is out of
 * phase between channels, so it largely cancels in mono playback
 * — UI/Vera warn about that.
 *
 * Extract centre (vocal-ish): L′ = R′ = mid, optionally
 * band-limited 200 Hz–8 kHz (RBJ high-pass + low-pass) to drop
 * centred bass/kick below and cymbals above, with a blend that
 * mixes some of the original side signal back in for stereo feel.
 *
 * Honest limits: this is arithmetic, not AI separation. It only
 * works when the vocal is centred in a stereo mix; stereo/reverb
 * vocals remain, and centred bass/kick are removed along with the
 * vocal in remove mode. A mono (or dual-mono) source has no side
 * signal at all — remove mode would render silence, so it is
 * guarded off. Non-identity renders pass Studio Sound's
 * applyLimiter -1 dB ceiling. Free and browser-local; original
 * never overwritten.
 */

export type VocalRemoverMode = "remove" | "extract";

export type VocalRemoverSettings = {
  mode: VocalRemoverMode;
  /**
   * Remove mode: how much centre remains, 0 (fully removed) –
   * 100 (unchanged). Extract mode: how much side signal is mixed
   * back in, 0 (pure centre) – 100 (unchanged stereo).
   */
  blendPercent: number;
  /** Extract mode only: band-limit the centre to 200 Hz–8 kHz. */
  bandLimit: boolean;
};

export const MIN_BLEND_PERCENT = 0;
export const MAX_BLEND_PERCENT = 100;
export const CENTRE_BAND_LOW_HZ = 200;
export const CENTRE_BAND_HIGH_HZ = 8000;

export const DEFAULT_VOCAL_REMOVER: VocalRemoverSettings = {
  mode: "remove",
  blendPercent: 0,
  bandLimit: true,
};

export const VOCAL_REMOVER_MODES: { id: VocalRemoverMode; label: string; blurb: string }[] = [
  {
    id: "remove",
    label: "Remove centre (karaoke)",
    blurb: "Backing track: keeps what differs between left and right, drops the centred vocal.",
  },
  {
    id: "extract",
    label: "Extract centre (vocal)",
    blurb: "Keeps the centred signal — usually the lead vocal — as dual mono.",
  },
];

const clamp = (v: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

export function sanitizeVocalRemover(
  settings: Partial<VocalRemoverSettings>,
): VocalRemoverSettings {
  return {
    mode: settings.mode === "extract" ? "extract" : "remove",
    blendPercent: Math.round(
      clamp(settings.blendPercent ?? 0, MIN_BLEND_PERCENT, MAX_BLEND_PERCENT, 0),
    ),
    bandLimit: settings.bandLimit !== false,
  };
}

export function isVocalRemoverIdentity(settings: VocalRemoverSettings): boolean {
  const s = sanitizeVocalRemover(settings);
  return s.mode === "remove" && s.blendPercent === 100;
}

/** Mid/side split of one sample pair (same maths as stereo-tools). */
export function midSide(left: number, right: number): { mid: number; side: number } {
  return { mid: (left + right) / 2, side: (left - right) / 2 };
}

/**
 * One sample pair through the remover, pre-filter/pre-limiter.
 * Remove: L′ = c·mid + side, R′ = c·mid − side.
 * Extract: L′ = mid + b·side, R′ = mid − b·side (b = blend).
 * Band-limiting is a filter, applied in renderVocalRemover.
 */
export function transformVocalSample(
  left: number,
  right: number,
  settings: VocalRemoverSettings,
): [number, number] {
  const s = sanitizeVocalRemover(settings);
  const { mid, side } = midSide(left, right);
  const b = s.blendPercent / 100;
  if (s.mode === "remove") return [b * mid + side, b * mid - side];
  return [mid + b * side, mid - b * side];
}

export type CentreEnergy = {
  /** Share of total energy in the mid (centre) signal, 0–1. */
  centreFraction: number;
  /** Share in the side signal, 0–1. */
  sideFraction: number;
  /** True when there is effectively no side signal (mono/dual mono). */
  isMono: boolean;
  /** True when the clip is silent (no energy either way). */
  isSilent: boolean;
  sampled: boolean;
};

/**
 * Centre vs side energy. A mono/dual-mono source has side energy
 * at (near) zero: remove mode would cancel it to silence, so the
 * UI disables remove and the render guards it. Near-mono mixes
 * (centre fraction > 99%) get a warning — there is almost no
 * backing to keep.
 */
export function measureCentreEnergy(channels: Float32Array[], maxSamples = 262_144): CentreEnergy {
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const n = Math.min(left.length, right.length);
  const stride = n > maxSamples ? Math.ceil(n / maxSamples) : 1;
  let midEnergy = 0;
  let sideEnergy = 0;
  for (let i = 0; i < n; i += stride) {
    const { mid, side } = midSide(left[i]!, right[i]!);
    midEnergy += mid * mid;
    sideEnergy += side * side;
  }
  const total = midEnergy + sideEnergy;
  if (total <= 0) {
    return {
      centreFraction: 0,
      sideFraction: 0,
      isMono: channels.length < 2,
      isSilent: true,
      sampled: stride > 1,
    };
  }
  const centreFraction = midEnergy / total;
  return {
    centreFraction,
    sideFraction: sideEnergy / total,
    isMono: channels.length < 2 || sideEnergy / total < 1e-6,
    isSilent: false,
    sampled: stride > 1,
  };
}

/**
 * Predicted centre-energy share after the transform (analytic,
 * pre-filter): remove scales centre energy by blend², extract
 * keeps centre and scales side by blend².
 */
export function predictedCentreFraction(
  before: CentreEnergy,
  settings: VocalRemoverSettings,
): number {
  const s = sanitizeVocalRemover(settings);
  const b = s.blendPercent / 100;
  const centre = s.mode === "remove" ? before.centreFraction * b * b : before.centreFraction;
  const side = s.mode === "remove" ? before.sideFraction : before.sideFraction * b * b;
  const total = centre + side;
  return total > 0 ? centre / total : 0;
}

/* ---------------- band-limit filters (extract mode) ---------------- */

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** RBJ high-pass / low-pass, Q = 1/√2 (Butterworth), freq clamped below Nyquist. */
export function bandLimitCoefficients(
  kind: "highpass" | "lowpass",
  freq: number,
  sampleRate: number,
): Biquad {
  const f = Math.min(freq, sampleRate * 0.45);
  const w = (2 * Math.PI * f) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  if (kind === "highpass") {
    return {
      b0: (1 + cos) / 2 / a0,
      b1: -(1 + cos) / a0,
      b2: (1 + cos) / 2 / a0,
      a1: (-2 * cos) / a0,
      a2: (1 - alpha) / a0,
    };
  }
  return {
    b0: (1 - cos) / 2 / a0,
    b1: (1 - cos) / a0,
    b2: (1 - cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyBiquad(channels: Float32Array[], f: Biquad): Float32Array[] {
  return channels.map((ch) => {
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
  });
}

/**
 * Render the remover. Returns null for the guarded case — remove
 * mode on a mono/dual-mono source with blend under 100% would
 * cancel to (near) silence, so the UI disables it and the render
 * refuses rather than handing back a silent file. Identity
 * settings return exact copies; anything else passes the -1 dB
 * limiter. Output is always stereo.
 */
export function renderVocalRemover(
  channels: Float32Array[],
  sampleRate: number,
  settings: VocalRemoverSettings,
): Float32Array[] | null {
  const s = sanitizeVocalRemover(settings);
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const n = Math.min(left.length, right.length);
  if (isVocalRemoverIdentity(s)) {
    return [Float32Array.from(left.subarray(0, n)), Float32Array.from(right.subarray(0, n))];
  }
  if (s.mode === "remove" && measureCentreEnergy(channels).isMono) return null;
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [l, r] = transformVocalSample(left[i]!, right[i]!, s);
    outL[i] = l;
    outR[i] = r;
  }
  let out: Float32Array[] = [outL, outR];
  if (s.mode === "extract" && s.bandLimit) {
    // Filter the centre only: extract blend mixes side back in,
    // and band-limiting the whole output would dull that too.
    // Rebuild as filtered-mid ± blended side.
    const midCh = new Float32Array(n);
    const sideCh = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const { mid, side } = midSide(left[i]!, right[i]!);
      midCh[i] = mid;
      sideCh[i] = side;
    }
    let filtered = applyBiquad(
      [midCh],
      bandLimitCoefficients("highpass", CENTRE_BAND_LOW_HZ, sampleRate),
    );
    filtered = applyBiquad(
      filtered,
      bandLimitCoefficients("lowpass", CENTRE_BAND_HIGH_HZ, sampleRate),
    );
    const b = s.blendPercent / 100;
    const fL = new Float32Array(n);
    const fR = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      fL[i] = filtered[0]![i]! + b * sideCh[i]!;
      fR[i] = filtered[0]![i]! - b * sideCh[i]!;
    }
    out = [fL, fR];
  }
  return applyLimiter(out, sampleRate);
}

export function vocalRemoverLabel(settings: VocalRemoverSettings): string {
  const s = sanitizeVocalRemover(settings);
  if (s.mode === "remove") {
    if (s.blendPercent === 100) return "Karaoke · unchanged";
    return s.blendPercent === 0
      ? "Karaoke · centre removed"
      : `Karaoke · centre ${s.blendPercent}% left`;
  }
  const parts = ["Centre extracted"];
  if (s.bandLimit) parts.push("band-limited");
  if (s.blendPercent > 0) parts.push(`side ${s.blendPercent}%`);
  return parts.join(" · ");
}

export function vocalRemoverSummary(settings: VocalRemoverSettings): string {
  const s = sanitizeVocalRemover(settings);
  if (s.mode === "remove") {
    return `Remove centre (karaoke backing), centre remaining ${s.blendPercent}%. Mid/side arithmetic, not AI separation — centred bass/kick go too, stereo reverb vocals remain, and the result largely cancels in mono playback.`;
  }
  return `Extract centre (vocal-ish dual mono)${s.bandLimit ? ", band-limited 200 Hz–8 kHz" : ""}, side mixed back ${s.blendPercent}%. Mid/side arithmetic, not AI separation — anything centred comes along.`;
}

export function vocalRemoverFileName(
  sourceName: string,
  settings: VocalRemoverSettings,
  ext: string,
): string {
  const s = sanitizeVocalRemover(settings);
  const base =
    sourceName
      .replace(/\.[a-z0-9]+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clip";
  const tag =
    s.mode === "remove"
      ? s.blendPercent === 0
        ? "karaoke"
        : `karaoke-centre-${s.blendPercent}`
      : `centre-extracted${s.bandLimit ? "-band" : ""}${s.blendPercent > 0 ? `-side-${s.blendPercent}` : ""}`;
  return `${base}-${tag}.${ext}`;
}
