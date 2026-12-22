import { convertResample } from "@/lib/audio-converter";
import { analyzeClipping } from "@/lib/declipper";
import { analyzeAudio, applyLimiter, frameLevelsDb } from "@/lib/enhance";

/**
 * ACX / Audible audiobook compliance checker — pure logic.
 *
 * Checks a recording against ACX's PUBLISHED technical specs
 * (RMS -23 to -18 dB, peak no higher than -3 dB, noise floor no
 * higher than -60 dB RMS, 44.1 kHz, MP3 CBR 192 kbps or higher for
 * submission, 0.5–1 s of room tone at the head, 1–5 s at the tail,
 * each file/chapter no longer than 120 minutes, consistent levels).
 * This is a measurement aid, NOT official ACX certification: ACX
 * also judges performance, content, room-tone consistency and
 * things no meter here can see.
 *
 * Free and browser-local; nothing leaves the device until Save.
 */

export const ACX_SPEC = {
  rmsMinDb: -23,
  rmsMaxDb: -18,
  /** Mid-range RMS the one-click fix aims for. */
  rmsTargetDb: -20.5,
  peakMaxDb: -3,
  noiseFloorMaxDb: -60,
  sampleRate: 44100,
  minMp3BitrateKbps: 192,
  headMinSec: 0.5,
  headMaxSec: 1,
  headTargetSec: 0.75,
  tailMinSec: 1,
  tailMaxSec: 5,
  tailTargetSec: 2,
  maxChapterMinutes: 120,
} as const;

export const ACX_BITRATES = [192, 256, 320] as const;
export type AcxBitrate = (typeof ACX_BITRATES)[number];
export const DEFAULT_ACX_BITRATE: AcxBitrate = 192;

export function sanitizeAcxBitrate(v: unknown): AcxBitrate {
  return (ACX_BITRATES as readonly number[]).includes(v as number)
    ? (v as AcxBitrate)
    : DEFAULT_ACX_BITRATE;
}

/** Frame RMS below this counts as silence/room tone for head/tail. */
export const ACX_SILENCE_DB = -60;

export type AcxStatus = "pass" | "warn" | "fail" | "info";

export type AcxCheck = {
  id: string;
  name: string;
  status: AcxStatus;
  measured: string;
  required: string;
  detail: string;
};

export type AcxMeasurements = {
  seconds: number;
  sampleRate: number;
  channelCount: number;
  rmsDb: number;
  peakDb: number;
  /** Quiet-percentile frame RMS estimate; -120 stands in for digital silence. */
  noiseFloorDb: number;
  loudnessLufs: number;
  clippedPercent: number;
  headSilenceSec: number;
  tailSilenceSec: number;
  /** Spread between loudest and quietest third, dB (level consistency). */
  levelSpreadDb: number;
  silent: boolean;
};

export type AcxReport = {
  measurements: AcxMeasurements;
  checks: AcxCheck[];
  verdict: "pass" | "warn" | "fail";
  verdictText: string;
};

const db = (linear: number) => (linear > 0 ? 20 * Math.log10(linear) : -Infinity);
const lin = (dbValue: number) => Math.pow(10, dbValue / 20);
const fmtDb = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} dB` : "silent");
const fmtSec = (v: number) => `${v.toFixed(2)} s`;

/** Head/tail silence from 10 ms frame RMS of the loudest channel mix. */
export function headTailSilence(
  channels: Float32Array[],
  sampleRate: number,
  thresholdDb = ACX_SILENCE_DB,
): { headSec: number; tailSec: number; firstSample: number; lastSample: number } {
  const n = channels[0]?.length ?? 0;
  if (!n || sampleRate <= 0)
    return { headSec: 0, tailSec: 0, firstSample: 0, lastSample: Math.max(0, n - 1) };
  const frame = Math.max(1, Math.round(sampleRate * 0.01));
  const frames = Math.ceil(n / frame);
  const loud = new Array<boolean>(frames).fill(false);
  for (let f = 0; f < frames; f++) {
    const start = f * frame;
    const end = Math.min(n, start + frame);
    let sum = 0;
    let count = 0;
    for (const ch of channels)
      for (let i = start; i < end; i++) {
        sum += ch[i]! * ch[i]!;
        count++;
      }
    loud[f] = db(Math.sqrt(sum / Math.max(1, count))) > thresholdDb;
  }
  const first = loud.indexOf(true);
  if (first === -1)
    return { headSec: n / sampleRate, tailSec: n / sampleRate, firstSample: 0, lastSample: n - 1 };
  const last = loud.lastIndexOf(true);
  return {
    headSec: (first * frame) / sampleRate,
    tailSec: Math.max(0, (n - (last + 1) * frame) / sampleRate),
    firstSample: first * frame,
    lastSample: Math.min(n - 1, (last + 1) * frame - 1),
  };
}

function noiseFloorEstimate(channels: Float32Array[], sampleRate: number): number {
  // 10th-percentile 50 ms frame RMS, digital silence mapped to -120 dB
  // so silent head/tail doesn't vanish from the estimate. This is an
  // estimate from the quietest frames, not a calibrated room measure.
  const levels = frameLevelsDb(channels, sampleRate)
    .map((l) => (Number.isFinite(l) ? l : -120))
    .sort((a, b) => a - b);
  if (!levels.length) return -120;
  return levels[Math.min(levels.length - 1, Math.floor(levels.length * 0.1))]!;
}

function levelSpread(channels: Float32Array[], sampleRate: number): number {
  // Thirds of the CONTENT only — head/tail room tone would otherwise
  // dominate the spread on short files.
  const { firstSample, lastSample } = headTailSilence(channels, sampleRate);
  const n = Math.max(0, lastSample - firstSample + 1);
  if (n < 3) return 0;
  const thirds: number[] = [];
  for (let t = 0; t < 3; t++) {
    const start = firstSample + Math.floor((n * t) / 3);
    const end = firstSample + Math.floor((n * (t + 1)) / 3);
    let sum = 0;
    let count = 0;
    for (const ch of channels)
      for (let i = start; i < end; i++) {
        sum += ch[i]! * ch[i]!;
        count++;
      }
    thirds.push(db(Math.sqrt(sum / Math.max(1, count))));
  }
  const finite = thirds.filter((v) => Number.isFinite(v));
  if (finite.length < 2) return 0;
  return Math.max(...finite) - Math.min(...finite);
}

export function measureAcx(channels: Float32Array[], sampleRate: number): AcxMeasurements {
  const stats = analyzeAudio(channels, sampleRate);
  const { headSec, tailSec } = headTailSilence(channels, sampleRate);
  return {
    seconds: stats.seconds,
    sampleRate,
    channelCount: channels.length,
    rmsDb: stats.rmsDb,
    peakDb: stats.peakDb,
    noiseFloorDb: noiseFloorEstimate(channels, sampleRate),
    loudnessLufs: stats.loudnessLufs,
    clippedPercent: analyzeClipping(channels, sampleRate, -0.1).clippedPercent,
    headSilenceSec: headSec,
    tailSilenceSec: tailSec,
    levelSpreadDb: levelSpread(channels, sampleRate),
    silent: !Number.isFinite(stats.rmsDb),
  };
}

export function acxChecks(m: AcxMeasurements): AcxCheck[] {
  const s = ACX_SPEC;
  const checks: AcxCheck[] = [];

  const rmsStatus: AcxStatus =
    m.rmsDb >= s.rmsMinDb && m.rmsDb <= s.rmsMaxDb
      ? "pass"
      : m.rmsDb >= s.rmsMinDb - 0.5 && m.rmsDb <= s.rmsMaxDb + 0.5
        ? "warn"
        : "fail";
  checks.push({
    id: "rms",
    name: "RMS level",
    status: rmsStatus,
    measured: fmtDb(m.rmsDb),
    required: `${s.rmsMinDb} to ${s.rmsMaxDb} dB`,
    detail:
      rmsStatus === "pass"
        ? "Inside ACX's RMS window."
        : m.rmsDb < s.rmsMinDb
          ? "Too quiet overall — ACX measures RMS across the whole file, pauses included."
          : "Too loud overall.",
  });

  const peakStatus: AcxStatus =
    m.peakDb <= s.peakMaxDb ? (m.peakDb > s.peakMaxDb - 0.5 ? "warn" : "pass") : "fail";
  checks.push({
    id: "peak",
    name: "Peak level",
    status: peakStatus,
    measured: fmtDb(m.peakDb),
    required: `no higher than ${s.peakMaxDb} dB`,
    detail:
      peakStatus === "fail"
        ? "Peaks are hotter than ACX allows."
        : peakStatus === "warn"
          ? "Passing, but within half a dB of the ceiling."
          : "Comfortably under the ceiling.",
  });

  const noiseStatus: AcxStatus =
    m.noiseFloorDb <= s.noiseFloorMaxDb
      ? "pass"
      : m.noiseFloorDb <= s.noiseFloorMaxDb + 3
        ? "warn"
        : "fail";
  checks.push({
    id: "noise-floor",
    name: "Noise floor (estimate)",
    status: noiseStatus,
    measured: m.noiseFloorDb <= -119 ? "digital silence" : fmtDb(m.noiseFloorDb),
    required: `no higher than ${s.noiseFloorMaxDb} dB RMS`,
    detail:
      "Estimated from the quietest frames. " +
      (noiseStatus === "pass"
        ? "Quiet enough on this estimate."
        : "Background noise may be too present — check room tone in the pauses by ear."),
  });

  checks.push({
    id: "sample-rate",
    name: "Sample rate",
    status: m.sampleRate === s.sampleRate ? "pass" : "fail",
    measured: `${(m.sampleRate / 1000).toFixed(1)} kHz`,
    required: "44.1 kHz",
    detail:
      m.sampleRate === s.sampleRate
        ? "Matches the submission rate."
        : "The fix below resamples to 44.1 kHz.",
  });

  const headStatus: AcxStatus =
    m.headSilenceSec >= s.headMinSec && m.headSilenceSec <= s.headMaxSec
      ? "pass"
      : m.headSilenceSec >= 0.25 && m.headSilenceSec <= 2
        ? "warn"
        : "fail";
  checks.push({
    id: "head",
    name: "Head room tone",
    status: headStatus,
    measured: fmtSec(m.headSilenceSec),
    required: `${s.headMinSec}–${s.headMaxSec} s`,
    detail: "Silence/room tone before the first sound (frames under -60 dB).",
  });

  const tailStatus: AcxStatus =
    m.tailSilenceSec >= s.tailMinSec && m.tailSilenceSec <= s.tailMaxSec
      ? "pass"
      : m.tailSilenceSec >= 0.5 && m.tailSilenceSec <= 8
        ? "warn"
        : "fail";
  checks.push({
    id: "tail",
    name: "Tail room tone",
    status: tailStatus,
    measured: fmtSec(m.tailSilenceSec),
    required: `${s.tailMinSec}–${s.tailMaxSec} s`,
    detail: "Silence/room tone after the last sound.",
  });

  const minutes = m.seconds / 60;
  checks.push({
    id: "duration",
    name: "File length",
    status: minutes <= s.maxChapterMinutes ? "pass" : "fail",
    measured: `${minutes.toFixed(1)} min`,
    required: `each file ≤ ${s.maxChapterMinutes} min`,
    detail: "ACX caps each uploaded file/chapter at 120 minutes.",
  });

  checks.push({
    id: "channels",
    name: "Channels",
    status: m.channelCount === 1 || m.channelCount === 2 ? "pass" : "fail",
    measured: m.channelCount === 1 ? "mono" : m.channelCount === 2 ? "stereo" : `${m.channelCount}`,
    required: "mono or stereo, consistent across files",
    detail: "Keep the same channel layout for every chapter.",
  });

  const spreadStatus: AcxStatus =
    m.levelSpreadDb <= 3 ? "pass" : m.levelSpreadDb <= 6 ? "warn" : "fail";
  checks.push({
    id: "consistency",
    name: "Level consistency",
    status: m.silent ? "fail" : spreadStatus,
    measured: `${m.levelSpreadDb.toFixed(1)} dB spread`,
    required: "consistent levels throughout",
    detail: "RMS spread between the loudest and quietest third of the file.",
  });

  checks.push({
    id: "clipping",
    name: "Clipping",
    status: m.clippedPercent > 0.1 ? "warn" : "pass",
    measured: `${m.clippedPercent.toFixed(2)}% of samples`,
    required: "no audible distortion",
    detail:
      m.clippedPercent > 0.1
        ? "Flat-topped peaks detected — try the De-clipper panel; ACX rejects audible distortion."
        : "No significant flat-topped peaks.",
  });

  checks.push({
    id: "format",
    name: "Submission format",
    status: "info",
    measured: "checked on export",
    required: `MP3 CBR ≥ ${s.minMp3BitrateKbps} kbps, 44.1 kHz`,
    detail: "Export the fixed version as MP3 at 192/256/320 kbps for ACX; WAV is a working file.",
  });

  checks.push({
    id: "lufs",
    name: "Integrated loudness (reference)",
    status: "info",
    measured: Number.isFinite(m.loudnessLufs) ? `${m.loudnessLufs.toFixed(1)} LUFS` : "silent",
    required: "not an ACX spec — reference only",
    detail: "ACX judges RMS, not LUFS; shown so you can compare with podcast targets.",
  });

  return checks;
}

export function acxReport(channels: Float32Array[], sampleRate: number): AcxReport {
  const measurements = measureAcx(channels, sampleRate);
  const checks = acxChecks(measurements);
  const verdict: AcxReport["verdict"] = checks.some((c) => c.status === "fail")
    ? "fail"
    : checks.some((c) => c.status === "warn")
      ? "warn"
      : "pass";
  const fails = checks.filter((c) => c.status === "fail").map((c) => c.name);
  const warns = checks.filter((c) => c.status === "warn").map((c) => c.name);
  const verdictText =
    verdict === "pass"
      ? "Meets ACX's published technical specs on these measurements."
      : verdict === "warn"
        ? `Close — check: ${warns.join(", ")}.`
        : `Not ACX-ready yet — failing: ${fails.join(", ")}.`;
  return { measurements, checks, verdict, verdictText };
}

export type AcxFixResult = {
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
  appliedGainDb: number;
  before: AcxReport;
  after: AcxReport;
  notes: string[];
};

/**
 * One-click fix: resample to 44.1 kHz, trim/pad head to 0.75 s and
 * tail to 2 s of silence, gain to -20.5 dB RMS (mid-range) through
 * a -3 dB ceiling limiter, re-measuring and topping up so the
 * limiter doesn't pull RMS back out of range. Pads are digital
 * silence, not recorded room tone — noted honestly. Silence in,
 * silence out (no gain invented).
 */
export function fixToAcx(channels: Float32Array[], sampleRate: number): AcxFixResult {
  const before = acxReport(channels, sampleRate);
  const targetRate = ACX_SPEC.sampleRate;
  const notes: string[] = [];

  let work = channels.map((ch) =>
    sampleRate === targetRate ? Float32Array.from(ch) : convertResample(ch, sampleRate, targetRate),
  );
  if (sampleRate !== targetRate)
    notes.push(`Resampled ${(sampleRate / 1000).toFixed(1)} kHz → 44.1 kHz.`);

  const { firstSample, lastSample } = headTailSilence(work, targetRate);
  const headPad = Math.round(ACX_SPEC.headTargetSec * targetRate);
  const tailPad = Math.round(ACX_SPEC.tailTargetSec * targetRate);
  const contentLen = Math.max(0, lastSample - firstSample + 1);
  work = work.map((ch) => {
    const out = new Float32Array(headPad + contentLen + tailPad);
    out.set(ch.subarray(firstSample, lastSample + 1), headPad);
    return out;
  });
  notes.push(
    `Head set to ${ACX_SPEC.headTargetSec} s and tail to ${ACX_SPEC.tailTargetSec} s of silence (digital silence pads, not recorded room tone).`,
  );

  let appliedGainDb = 0;
  if (!before.measurements.silent) {
    for (let pass = 0; pass < 4; pass++) {
      const stats = analyzeAudio(work, targetRate);
      if (!Number.isFinite(stats.rmsDb)) break;
      const needDb = ACX_SPEC.rmsTargetDb - stats.rmsDb;
      if (Math.abs(needDb) < 0.05) break;
      const gainDb = Math.max(-24, Math.min(24, needDb));
      const g = lin(gainDb);
      work = work.map((ch) => {
        const out = new Float32Array(ch.length);
        for (let i = 0; i < ch.length; i++) out[i] = ch[i]! * g;
        return out;
      });
      work = applyLimiter(work, targetRate, ACX_SPEC.peakMaxDb);
      appliedGainDb += gainDb;
    }
    notes.push(
      `Gain ${appliedGainDb >= 0 ? "+" : ""}${appliedGainDb.toFixed(1)} dB toward ${ACX_SPEC.rmsTargetDb} dB RMS through a ${ACX_SPEC.peakMaxDb} dB peak ceiling.`,
    );
  } else {
    notes.push("Source is silent — no gain applied.");
  }

  const after = acxReport(work, targetRate);
  return {
    channels: work,
    sampleRate: targetRate,
    seconds: (work[0]?.length ?? 0) / targetRate,
    appliedGainDb,
    before,
    after,
    notes,
  };
}

export const acxLabel = () => "ACX-ready";

export function acxFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "chapter";
  return `${base}-acx-ready.${ext}`;
}

export function acxSummary(report: AcxReport): string {
  const m = report.measurements;
  return `ACX check: ${report.verdictText} RMS ${fmtDb(m.rmsDb)}, peak ${fmtDb(m.peakDb)}, noise floor est. ${m.noiseFloorDb <= -119 ? "digital silence" : fmtDb(m.noiseFloorDb)}, head ${fmtSec(m.headSilenceSec)}, tail ${fmtSec(m.tailSilenceSec)}, ${(m.sampleRate / 1000).toFixed(1)} kHz. Measured against ACX's published specs — not official certification.`;
}
