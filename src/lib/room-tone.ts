import { applyLimiter } from "./enhance";

/**
 * Room tone matcher (Studio Sound page) — pure, browser-local,
 * free, no credits, nothing leaves the device until Save.
 *
 * Editors patch cuts with matching room tone so an edit does not
 * drop to dead digital silence, which the ear hears instantly.
 * This panel finds the quietest clean stretch of the recording
 * (or a stretch the user picks), then tiles that actual room
 * sound — alternating forward and reversed passes with equal-
 * power crossfades — into a seamless, loopable bed at the same
 * level, and can also fill near-silent gaps in the clip itself
 * with that tone. Because the bed is built from the recording's
 * own quiet section, its level and spectral shape match the room
 * by construction; the render is then RMS-matched exactly.
 *
 * Honest limits: generated from your recording's quiet section,
 * not AI. If no clean quiet section exists (speech or noise
 * throughout), the bed will carry whatever was in the quietest
 * stretch — recording 5–10 seconds of plain room tone at the
 * start of a session beats any repair. Level/spectrum matching
 * is approximate; judge by ear.
 */

export type RoomToneSettings = {
  /** Bed length, seconds. */
  lengthSeconds: number;
  /** Level trim relative to the source room tone, dB. */
  levelDb: number;
};

export const DEFAULT_ROOM_TONE: RoomToneSettings = { lengthSeconds: 30, levelDb: 0 };

export const MIN_ROOM_TONE_SECONDS = 5;
export const MAX_ROOM_TONE_SECONDS = 120;
export const MIN_ROOM_TONE_LEVEL_DB = -12;
export const MAX_ROOM_TONE_LEVEL_DB = 12;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export function sanitizeRoomTone(s: RoomToneSettings): RoomToneSettings {
  return {
    lengthSeconds: Math.round(
      clamp(
        finiteOr(s.lengthSeconds, DEFAULT_ROOM_TONE.lengthSeconds),
        MIN_ROOM_TONE_SECONDS,
        MAX_ROOM_TONE_SECONDS,
      ),
    ),
    levelDb: clamp(
      finiteOr(s.levelDb, 0),
      MIN_ROOM_TONE_LEVEL_DB,
      MAX_ROOM_TONE_LEVEL_DB,
    ),
  };
}

export type RoomToneQuality = "good" | "silence" | "noisy";

export type QuietSection = {
  startSeconds: number;
  endSeconds: number;
  /** RMS of the section across channels, dBFS. */
  rmsDb: number;
  peakDb: number;
  quality: RoomToneQuality;
  /** Plain-language warning when quality is not good, else null. */
  warning: string | null;
};

function channelRms(channels: Float32Array[], start: number, end: number): number {
  let sum = 0;
  let count = 0;
  for (const ch of channels) {
    const e = Math.min(end, ch.length);
    for (let i = start; i < e; i++) {
      sum += ch[i]! * ch[i]!;
      count++;
    }
  }
  return count ? Math.sqrt(sum / count) : 0;
}

function qualityFor(rmsDb: number): { quality: RoomToneQuality; warning: string | null } {
  if (!Number.isFinite(rmsDb) || rmsDb < -70) {
    return {
      quality: "silence",
      warning:
        "The quietest section is essentially digital silence — there is no room tone to match. Record 5–10 seconds of the room with nobody talking and use that recording.",
    };
  }
  if (rmsDb > -35) {
    return {
      quality: "noisy",
      warning:
        "Even the quietest section is fairly loud, so the bed may carry speech or noise. Recording 5–10 seconds of plain room tone gives a much cleaner match.",
    };
  }
  return { quality: "good", warning: null };
}

function describeSection(
  channels: Float32Array[],
  sampleRate: number,
  start: number,
  end: number,
): QuietSection {
  const rmsDb = toDb(channelRms(channels, start, end));
  let peak = 0;
  for (const ch of channels) {
    const e = Math.min(end, ch.length);
    for (let i = start; i < e; i++) peak = Math.max(peak, Math.abs(ch[i]!));
  }
  const { quality, warning } = qualityFor(rmsDb);
  return {
    startSeconds: sampleRate > 0 ? start / sampleRate : 0,
    endSeconds: sampleRate > 0 ? end / sampleRate : 0,
    rmsDb,
    peakDb: toDb(peak),
    quality,
    warning,
  };
}

/**
 * Find the quietest clean stretch: lowest-RMS sliding window
 * (default 2 s) over 50 ms frames, scored by mean frame energy
 * with a penalty for loud frames inside so a window containing
 * one cough loses to a slightly louder but even window.
 */
export function findQuietSection(
  channels: Float32Array[],
  sampleRate: number,
  windowSeconds = 2,
): QuietSection {
  const n = channels[0]?.length ?? 0;
  if (!n || sampleRate <= 0) {
    return {
      startSeconds: 0,
      endSeconds: 0,
      rmsDb: -Infinity,
      peakDb: -Infinity,
      quality: "silence",
      warning: "No audio loaded yet.",
    };
  }
  const frame = Math.max(1, Math.round(sampleRate * 0.05));
  const frames = Math.ceil(n / frame);
  const frameEnergy = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    const rms = channelRms(channels, f * frame, Math.min(n, (f + 1) * frame));
    frameEnergy[f] = rms * rms;
  }
  const winFrames = Math.max(1, Math.min(frames, Math.round(windowSeconds / 0.05)));
  let bestStart = 0;
  let bestScore = Infinity;
  // Prefix sums for window mean; max frame tracked with a simple scan
  // per window is fine at these sizes (<= 15 min -> 18k frames).
  const prefix = new Float64Array(frames + 1);
  for (let f = 0; f < frames; f++) prefix[f + 1] = prefix[f]! + frameEnergy[f]!;
  for (let s = 0; s + winFrames <= frames; s++) {
    const mean = (prefix[s + winFrames]! - prefix[s]!) / winFrames;
    let maxE = 0;
    for (let f = s; f < s + winFrames; f++) maxE = Math.max(maxE, frameEnergy[f]!);
    // Penalise uneven windows: a cough inside room tone is worse
    // than uniformly slightly louder tone.
    const score = mean + 0.25 * maxE;
    if (score < bestScore) {
      bestScore = score;
      bestStart = s;
    }
  }
  const start = bestStart * frame;
  const end = Math.min(n, start + winFrames * frame);
  return describeSection(channels, sampleRate, start, end);
}

/** Describe a user-picked section (clamped inside the clip). */
export function manualSection(
  channels: Float32Array[],
  sampleRate: number,
  startSeconds: number,
  endSeconds: number,
): QuietSection {
  const n = channels[0]?.length ?? 0;
  const dur = sampleRate > 0 ? n / sampleRate : 0;
  let a = clamp(finiteOr(startSeconds, 0), 0, Math.max(0, dur - 0.1));
  let b = clamp(finiteOr(endSeconds, a + 2), a + 0.1, Math.max(a + 0.1, dur));
  if (b > dur) {
    b = dur;
    a = Math.max(0, b - 0.1);
  }
  return describeSection(
    channels,
    sampleRate,
    Math.floor(a * sampleRate),
    Math.min(n, Math.ceil(b * sampleRate)),
  );
}

/**
 * Tile the section into `totalSamples` of seamless tone:
 * alternating forward/reversed passes, equal-power crossfade
 * joins, then a loop crossfade of tail into head so the bed
 * itself loops without a click. Deterministic — no randomness.
 */
function tileSection(
  section: Float32Array[],
  totalSamples: number,
  fadeSamples: number,
): Float32Array[] {
  const segLen = section[0]?.length ?? 0;
  const out = section.map(() => new Float32Array(totalSamples));
  if (!segLen || !totalSamples) return out;
  const fade = Math.max(0, Math.min(fadeSamples, Math.floor(segLen / 2)));
  const stride = Math.max(1, segLen - fade);
  // Generate totalSamples + fade so the tail can crossfade into the head.
  const rawLen = totalSamples + fade;
  const raw = section.map(() => new Float32Array(rawLen));
  let tile = 0;
  for (let pos = 0; pos < rawLen; pos += stride, tile++) {
    const reversed = tile % 2 === 1;
    for (let c = 0; c < section.length; c++) {
      const src = section[c]!;
      const dst = raw[c]!;
      for (let i = 0; i < segLen && pos + i < rawLen; i++) {
        const v = reversed ? src[segLen - 1 - i]! : src[i]!;
        if (tile > 0 && i < fade) {
          const t = i / fade;
          const gIn = Math.sin((t * Math.PI) / 2);
          const gOut = Math.cos((t * Math.PI) / 2);
          dst[pos + i] = dst[pos + i]! * gOut + v * gIn;
        } else {
          dst[pos + i] = v;
        }
      }
    }
  }
  for (let c = 0; c < section.length; c++) {
    const dst = out[c]!;
    const src = raw[c]!;
    for (let i = 0; i < totalSamples; i++) dst[i] = src[i]!;
    // Loop join: blend the extra tail into the head.
    for (let i = 0; i < fade && i < totalSamples; i++) {
      const t = i / fade;
      const gHead = Math.sin((t * Math.PI) / 2);
      const gTail = Math.cos((t * Math.PI) / 2);
      dst[i] = src[i]! * gHead + src[totalSamples + i]! * gTail;
    }
  }
  return out;
}

function extractSection(
  channels: Float32Array[],
  sampleRate: number,
  section: QuietSection,
): Float32Array[] {
  const start = Math.max(0, Math.floor(section.startSeconds * sampleRate));
  const end = Math.min(channels[0]?.length ?? 0, Math.ceil(section.endSeconds * sampleRate));
  return channels.map((ch) => ch.slice(start, Math.max(start, end)));
}

export type RoomToneBed = {
  channels: Float32Array[];
  seconds: number;
  /** RMS of the finished bed, dBFS. */
  rmsDb: number;
  section: QuietSection;
};

/** Generate the loopable room-tone bed at matched level. */
export function renderRoomToneBed(
  channels: Float32Array[],
  sampleRate: number,
  section: QuietSection,
  settings: RoomToneSettings,
): RoomToneBed {
  const clean = sanitizeRoomTone(settings);
  const total = Math.round(clean.lengthSeconds * sampleRate);
  const seg = extractSection(channels, sampleRate, section);
  const fade = Math.round(0.25 * sampleRate);
  const bed = tileSection(seg, total, fade);
  // Exact RMS match to the section (crossfades dip uncorrelated
  // noise slightly), then the user's level trim.
  const targetRms =
    channelRms(seg, 0, seg[0]?.length ?? 0) * Math.pow(10, clean.levelDb / 20);
  const bedRms = channelRms(bed, 0, total);
  if (bedRms > 0 && targetRms > 0) {
    const g = targetRms / bedRms;
    for (const ch of bed) for (let i = 0; i < ch.length; i++) ch[i] = ch[i]! * g;
  }
  const limited = applyLimiter(bed, sampleRate);
  return {
    channels: limited,
    seconds: clean.lengthSeconds,
    rmsDb: toDb(channelRms(limited, 0, total)),
    section,
  };
}

export type GapFill = {
  channels: Float32Array[];
  gaps: Array<{ startSeconds: number; endSeconds: number }>;
  filledSeconds: number;
};

/**
 * Replace near-silent gaps (>= 0.3 s, below the room tone level)
 * with generated tone at matched level, crossfaded at the edges.
 * Audio outside gaps is sample-identical to the original.
 */
export function fillSilentGaps(
  channels: Float32Array[],
  sampleRate: number,
  section: QuietSection,
  settings: RoomToneSettings,
): GapFill {
  const clean = sanitizeRoomTone(settings);
  const n = channels[0]?.length ?? 0;
  const out = channels.map((ch) => new Float32Array(ch));
  const gaps: GapFill["gaps"] = [];
  if (!n || sampleRate <= 0 || section.quality === "silence") {
    return { channels: out, gaps, filledSeconds: 0 };
  }
  const frame = Math.max(1, Math.round(sampleRate * 0.05));
  const frames = Math.ceil(n / frame);
  // Dead silence sits well under the room tone; anything at or
  // above the tone level is real room sound and stays.
  const thresholdDb = Math.min(-45, section.rmsDb - 3);
  const silent: boolean[] = [];
  for (let f = 0; f < frames; f++) {
    const rms = channelRms(channels, f * frame, Math.min(n, (f + 1) * frame));
    silent.push(toDb(rms) < thresholdDb);
  }
  const minFrames = Math.max(1, Math.round(0.3 / 0.05));
  const seg = extractSection(channels, sampleRate, section);
  const fade = Math.round(0.05 * sampleRate);
  let filled = 0;
  let f = 0;
  while (f < frames) {
    if (!silent[f]) {
      f++;
      continue;
    }
    let e = f;
    while (e < frames && silent[e]) e++;
    if (e - f >= minFrames) {
      const start = f * frame;
      const end = Math.min(n, e * frame);
      const len = end - start;
      const tone = tileSection(seg, len, Math.round(0.25 * sampleRate));
      const targetRms =
        channelRms(seg, 0, seg[0]?.length ?? 0) * Math.pow(10, clean.levelDb / 20);
      const toneRms = channelRms(tone, 0, len);
      const g = toneRms > 0 && targetRms > 0 ? targetRms / toneRms : 0;
      for (let c = 0; c < out.length; c++) {
        const dst = out[c]!;
        const src = tone[c] ?? tone[0]!;
        for (let i = 0; i < len; i++) {
          let v = src[i]! * g;
          // Crossfade edges into the surrounding original audio.
          if (i < fade) {
            const t = i / fade;
            v = dst[start + i]! * Math.cos((t * Math.PI) / 2) + v * Math.sin((t * Math.PI) / 2);
          } else if (i >= len - fade) {
            const t = (len - i) / fade;
            v = dst[start + i]! * Math.cos((t * Math.PI) / 2) + v * Math.sin((t * Math.PI) / 2);
          }
          dst[start + i] = v;
        }
      }
      gaps.push({ startSeconds: start / sampleRate, endSeconds: end / sampleRate });
      filled += len / sampleRate;
    }
    f = e;
  }
  return { channels: out, gaps, filledSeconds: filled };
}

export const roomToneLabel = (s: RoomToneSettings) =>
  `Room tone · ${sanitizeRoomTone(s).lengthSeconds}s`;

export function roomToneFileName(sourceName: string, s: RoomToneSettings, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "-") || "recording";
  return `${base}-room-tone-${sanitizeRoomTone(s).lengthSeconds}s.${ext}`;
}

export function roomToneSummary(section: QuietSection, s: RoomToneSettings): string {
  const clean = sanitizeRoomTone(s);
  return (
    `Room tone bed ${clean.lengthSeconds}s from quiet section ` +
    `${section.startSeconds.toFixed(1)}–${section.endSeconds.toFixed(1)}s ` +
    `at ${section.rmsDb.toFixed(1)} dBFS` +
    (clean.levelDb ? `, level ${clean.levelDb > 0 ? "+" : ""}${clean.levelDb} dB` : "") +
    "."
  );
}
