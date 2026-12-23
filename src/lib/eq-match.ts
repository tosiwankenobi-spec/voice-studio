import { analyseAutoEq } from "@/lib/auto-eq";
import { EQ_BANDS, formatBandFreq, formatGainDb, renderEq, sanitizeEqGains } from "@/lib/eq";

/**
 * EQ match (Studio Sound page) — measure the long-term spectrum of
 * a reference clip A and a second clip B in the 5-band EQ's bands
 * (reusing auto-eq's measurement and eq.ts rendering — no forks),
 * then EQ B so its average tone moves toward A's. The per-band
 * difference is mean-centred so overall level is roughly preserved
 * (level matching is the Loudness match panel's job), scaled by a
 * strength control and clamped to ±8 dB so it can't go wild.
 *
 * Honest limits: this matches average tone, not mic, room or voice
 * identity; different content in the two clips (music vs speech, a
 * different speaker) skews the measurement. Similar material —
 * ideally the same voice — works best. Judge by ear. Free,
 * browser-local, nothing leaves the device until Save.
 */

export const EQ_MATCH_MAX_DB = 8;
export const EQ_MATCH_DEFAULT_STRENGTH = 0.7;

export type EqMatchAnalysis = {
  ok: boolean;
  /** Why not, when ok is false (silence / too short in either clip). */
  reason: string | null;
  /** Strength applied, 0..1. */
  strength: number;
  /** Measured band power density of A, dB relative to its mid band. */
  aMeasuredDb: number[];
  /** Measured band power density of B, dB relative to its mid band. */
  bMeasuredDb: number[];
  /** A minus B per band, mean-centred (the full-strength correction). */
  differenceDb: number[];
  /** Correction to apply to B: difference × strength, clamped ±8 dB. */
  gains: number[];
  /** Plain-language per-band findings, only where measurements support them. */
  diagnosis: string[];
  analysedSecondsA: number;
  analysedSecondsB: number;
};

const zeros = () => EQ_BANDS.map(() => 0);

const insufficient = (reason: string, strength: number): EqMatchAnalysis => ({
  ok: false,
  reason,
  strength,
  aMeasuredDb: zeros(),
  bMeasuredDb: zeros(),
  differenceDb: zeros(),
  gains: zeros(),
  diagnosis: [],
  analysedSecondsA: 0,
  analysedSecondsB: 0,
});

/** Strength as a 0..1 fraction; junk becomes the default. */
export function sanitizeEqMatchStrength(strength: number): number {
  if (!Number.isFinite(strength)) return EQ_MATCH_DEFAULT_STRENGTH;
  return Math.min(1, Math.max(0, strength));
}

const roundHalf = (v: number) => Math.round(v * 2) / 2;

/** Gains for a measured difference at a strength: scaled, clamped, half-dB. */
export function eqMatchGains(differenceDb: readonly number[], strength: number): number[] {
  const s = sanitizeEqMatchStrength(strength);
  return EQ_BANDS.map((_, i) => {
    const gain = (differenceDb[i] ?? 0) * s;
    return roundHalf(Math.min(EQ_MATCH_MAX_DB, Math.max(-EQ_MATCH_MAX_DB, gain)));
  });
}

/**
 * Analyse reference A and clip B and compute the correction for B.
 * Either clip near-silent or under ~1 s of active audio gives an
 * honest cannot-measure state naming which clip is the problem.
 */
export function analyseEqMatch(
  aChannels: Float32Array[],
  aRate: number,
  bChannels: Float32Array[],
  bRate: number,
  strength: number = EQ_MATCH_DEFAULT_STRENGTH,
): EqMatchAnalysis {
  const s = sanitizeEqMatchStrength(strength);
  const a = analyseAutoEq(aChannels, aRate);
  const b = analyseAutoEq(bChannels, bRate);
  if (!a.ok || !b.ok) {
    const which = !a.ok && !b.ok ? "Both clips are" : !a.ok ? "Clip A is" : "Clip B is";
    return insufficient(
      `${which} too quiet or too short to measure — EQ match needs at least a second of clear audio in each clip, so there is no honest tone to match.`,
      s,
    );
  }

  const raw = a.measuredDb.map((db, i) => db - b.measuredDb[i]!);
  const mean = raw.reduce((acc, d) => acc + d, 0) / raw.length;
  const differenceDb = raw.map((d) => d - mean);
  const gains = eqMatchGains(differenceDb, s);

  const diagnosis = differenceDb.flatMap((d, i) => {
    const band = EQ_BANDS[i]!;
    if (d >= 2)
      return [
        `${band.label} (${formatBandFreq(band.freq)}): clip B is ${d.toFixed(1)} dB quieter than A here — ${formatGainDb(gains[i]!)} applied`,
      ];
    if (d <= -2)
      return [
        `${band.label} (${formatBandFreq(band.freq)}): clip B is ${Math.abs(d).toFixed(1)} dB stronger than A here — ${formatGainDb(gains[i]!)} applied`,
      ];
    return [];
  });
  if (!diagnosis.length)
    diagnosis.push("The two clips already have a similar average tone — little correction needed");

  return {
    ok: true,
    reason: null,
    strength: s,
    aMeasuredDb: a.measuredDb,
    bMeasuredDb: b.measuredDb,
    differenceDb,
    gains,
    diagnosis,
    analysedSecondsA: a.analysedSeconds,
    analysedSecondsB: b.analysedSeconds,
  };
}

/** Render clip B with the match gains via the shared EQ. Flat = exact copy. */
export function renderEqMatch(
  bChannels: Float32Array[],
  bRate: number,
  gains: readonly number[],
): Float32Array[] {
  const clamped = EQ_BANDS.map((_, i) =>
    Math.min(EQ_MATCH_MAX_DB, Math.max(-EQ_MATCH_MAX_DB, gains[i] ?? 0)),
  );
  return renderEq(bChannels, bRate, sanitizeEqGains(clamped));
}

export function eqMatchLabel(strength: number): string {
  return `EQ matched · ${Math.round(sanitizeEqMatchStrength(strength) * 100)}%`;
}

export function eqMatchFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-eq-matched.${ext}`;
}

export function eqMatchSummary(analysis: EqMatchAnalysis): string {
  if (!analysis.ok) return analysis.reason ?? "Cannot measure these clips.";
  const biggest = analysis.gains.reduce(
    (best, g, i) => (Math.abs(g) > Math.abs(analysis.gains[best]!) ? i : best),
    0,
  );
  if (Math.abs(analysis.gains[biggest]!) < 0.5) {
    return "Clip B already sounds tonally close to clip A — the correction is under half a dB in every band.";
  }
  const band = EQ_BANDS[biggest]!;
  return `Clip B EQ'd toward clip A at ${Math.round(analysis.strength * 100)}% strength — biggest move ${formatGainDb(analysis.gains[biggest]!)} in the ${band.label.toLowerCase()} band (${formatBandFreq(band.freq)}). Overall level is roughly preserved; use Loudness match if the levels also differ.`;
}
