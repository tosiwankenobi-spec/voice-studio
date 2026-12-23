import { applyLimiter } from "./enhance";

/**
 * DC offset & balance fixer — pure measurement/render logic.
 *
 * DC offset is a constant shift of the waveform away from zero
 * (cheap interfaces, faulty preamps, some transfers). It wastes
 * headroom, makes edits click, and skews loudness meters. The
 * fix is exact: subtract each channel's mean. Balance compares
 * channel RMS (after DC removal, so offset can't fake loudness)
 * and corrects by attenuating the louder channel only — never
 * boosting into clipping. Stereo polarity is the L/R correlation;
 * strongly negative suggests one channel is inverted, but that
 * can be intentional in music, so flipping is opt-in only.
 * Classic measurement, not AI. Free, browser-local.
 */

export const DC_SIGNIFICANT = 0.001; // -60 dBFS mean shift
export const BALANCE_SIGNIFICANT_DB = 1;
export const POLARITY_CORRELATION = -0.5;

export interface DcChannelStats {
  dc: number;
  peak: number;
  peakDb: number;
  rms: number;
  rmsDb: number;
}

export interface DcAnalysis {
  ok: boolean;
  reason: string | null;
  stereo: boolean;
  channels: DcChannelStats[];
  /** Left RMS minus right RMS in dB (DC removed); null if mono/silent. */
  balanceDb: number | null;
  /** L/R correlation -1..1; null if mono/silent. */
  correlation: number | null;
  hasDc: boolean;
  balanceOff: boolean;
  polaritySuspect: boolean;
  healthy: boolean;
  diagnosis: string[];
}

export interface DcFixOptions {
  removeDc: boolean;
  balance: boolean;
  flipRight: boolean;
}

const toDb = (lin: number) => (lin > 0 ? 20 * Math.log10(lin) : -Infinity);

export function analyseDcOffset(channels: Float32Array[]): DcAnalysis {
  const usable = channels.filter((c) => c.length > 0).slice(0, 2);
  const empty: DcAnalysis = {
    ok: false,
    reason: "Not enough signal to measure — add a recording with actual audio.",
    stereo: false,
    channels: [],
    balanceDb: null,
    correlation: null,
    hasDc: false,
    balanceOff: false,
    polaritySuspect: false,
    healthy: false,
    diagnosis: [],
  };
  if (!usable.length) return empty;

  const stats: DcChannelStats[] = usable.map((ch) => {
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < ch.length; i++) {
      sum += ch[i]!;
      peak = Math.max(peak, Math.abs(ch[i]!));
    }
    const dc = sum / ch.length;
    let sq = 0;
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i]! - dc;
      sq += v * v;
    }
    const rms = Math.sqrt(sq / ch.length);
    return { dc, peak, peakDb: toDb(peak), rms, rmsDb: toDb(rms) };
  });

  if (stats.every((s) => s.rms < 1e-5)) return { ...empty, channels: stats };

  const stereo = usable.length === 2;
  let balanceDb: number | null = null;
  let correlation: number | null = null;
  if (stereo && stats[0]!.rms > 0 && stats[1]!.rms > 0) {
    balanceDb = stats[0]!.rmsDb - stats[1]!.rmsDb;
    const [l, r] = usable as [Float32Array, Float32Array];
    const n = Math.min(l.length, r.length);
    let cov = 0;
    for (let i = 0; i < n; i++)
      cov += (l[i]! - stats[0]!.dc) * (r[i]! - stats[1]!.dc);
    correlation = Math.max(
      -1,
      Math.min(1, cov / n / (stats[0]!.rms * stats[1]!.rms)),
    );
  }

  const hasDc = stats.some((s) => Math.abs(s.dc) > DC_SIGNIFICANT);
  const balanceOff = balanceDb !== null && Math.abs(balanceDb) > BALANCE_SIGNIFICANT_DB;
  const polaritySuspect = correlation !== null && correlation < POLARITY_CORRELATION;
  const healthy = !hasDc && !balanceOff && !polaritySuspect;

  const diagnosis: string[] = [];
  if (hasDc) {
    const worst = Math.max(...stats.map((s) => Math.abs(s.dc)));
    diagnosis.push(
      `DC offset found (${(worst * 100).toFixed(2)}% of full scale) — the waveform sits off-centre`,
    );
  }
  if (balanceOff && balanceDb !== null) {
    diagnosis.push(
      `${balanceDb > 0 ? "Left" : "Right"} channel is ${Math.abs(balanceDb).toFixed(1)} dB louder`,
    );
  }
  if (polaritySuspect) {
    diagnosis.push(
      "Channels look polarity-inverted (strong negative correlation) — mono playback would cancel much of the sound",
    );
  }
  if (healthy) {
    diagnosis.push(
      stereo
        ? "No DC offset, balance is fine, polarity looks normal"
        : "No DC offset — this mono recording is centred",
    );
  }

  return {
    ok: true,
    reason: null,
    stereo,
    channels: stats,
    balanceDb,
    correlation,
    hasDc,
    balanceOff,
    polaritySuspect,
    healthy,
    diagnosis,
  };
}

/**
 * Render the correction. Healthy/no-op settings return an exact
 * copy (no limiter). Balance attenuates the louder channel only.
 */
export function renderDcFix(
  channels: Float32Array[],
  sampleRate: number,
  options: DcFixOptions,
): Float32Array[] {
  const analysis = analyseDcOffset(channels);
  const doDc = options.removeDc && analysis.hasDc;
  const doBalance = options.balance && analysis.balanceOff && analysis.balanceDb !== null;
  const doFlip = options.flipRight && channels.length >= 2;
  if (!doDc && !doBalance && !doFlip) return channels.map((c) => new Float32Array(c));

  const gains = channels.map(() => 1);
  if (doBalance && analysis.balanceDb !== null) {
    // Attenuate whichever side is louder by the full difference.
    if (analysis.balanceDb > 0) gains[0] = Math.pow(10, -analysis.balanceDb / 20);
    else gains[1] = Math.pow(10, analysis.balanceDb / 20);
  }

  const out = channels.map((ch, idx) => {
    const dc = doDc ? (analysis.channels[idx]?.dc ?? 0) : 0;
    const gain = gains[idx] ?? 1;
    const sign = doFlip && idx === 1 ? -1 : 1;
    const rendered = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) rendered[i] = (ch[i]! - dc) * gain * sign;
    return rendered;
  });
  return applyLimiter(out, sampleRate);
}

export function dcFixLabel(analysis: DcAnalysis, options: DcFixOptions): string {
  const parts: string[] = [];
  if (options.removeDc && analysis.hasDc) parts.push("DC fixed");
  if (options.balance && analysis.balanceOff) parts.push("balanced");
  if (options.flipRight && analysis.stereo) parts.push("polarity flipped");
  return parts.length ? parts.join(" · ") : "DC checked · no change";
}

export function dcFixFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-dc-fixed.${ext}`;
}

export function formatDc(dc: number): string {
  const pct = dc * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(3)}% FS`;
}
