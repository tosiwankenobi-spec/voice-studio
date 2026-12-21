/**
 * Audiogram maker — pure logic.
 *
 * Turns a clip into a social video with an animated waveform. Peaks are
 * precomputed from the decoded audio (deterministic — the same clip always
 * draws the same waveform, in preview and export alike), and all geometry
 * lives here so it can be regression-tested without a canvas.
 */

export type AudiogramFormat = "9:16" | "1:1" | "16:9";

export const AUDIOGRAM_FORMATS: {
  value: AudiogramFormat;
  label: string;
  w: number;
  h: number;
}[] = [
  { value: "9:16", label: "Shorts / Reels / TikTok · 9:16", w: 1080, h: 1920 },
  { value: "1:1", label: "Square feed · 1:1", w: 1080, h: 1080 },
  { value: "16:9", label: "YouTube · 16:9", w: 1920, h: 1080 },
];

export function audiogramFormat(value: string) {
  return AUDIOGRAM_FORMATS.find((f) => f.value === value) ?? AUDIOGRAM_FORMATS[0]!;
}

/** Export records in real time in the tab, so clips are capped honestly. */
export const AUDIOGRAM_MAX_SECONDS = 180;
export const AUDIOGRAM_MAX_BYTES = 50 * 1024 * 1024;

/** Returns a plain-language block message, or null when export can run. */
export function audiogramBlock(opts: { seconds: number; bytes?: number }): string | null {
  if (!Number.isFinite(opts.seconds) || opts.seconds <= 0)
    return "That clip has no audible length to turn into a video.";
  if (opts.seconds > AUDIOGRAM_MAX_SECONDS)
    return `Audiograms are capped at ${AUDIOGRAM_MAX_SECONDS / 60} minutes — export records in real time in this tab. Trim the clip first with the Clip trimmer on the Studio Sound page, then bring the short version back here.`;
  if (opts.bytes !== undefined && opts.bytes > AUDIOGRAM_MAX_BYTES)
    return "That file is over 50 MB — export a smaller MP3/WAV first.";
  return null;
}

export type AudiogramStyle = "bars" | "line" | "circular";

export const AUDIOGRAM_STYLES: { value: AudiogramStyle; label: string; blurb: string }[] = [
  {
    value: "bars",
    label: "Waveform bars",
    blurb: "Classic podcast bars, played part fills with your accent colour.",
  },
  {
    value: "line",
    label: "Waveform line",
    blurb: "A smooth mirrored line that fills as the clip plays.",
  },
  {
    value: "circular",
    label: "Circular ring",
    blurb: "Bars around a ring — good with a cover image or logo in the middle.",
  },
];

export function isAudiogramStyle(value: unknown): value is AudiogramStyle {
  return value === "bars" || value === "line" || value === "circular";
}

/** How many peak buckets each style draws. */
export function bucketsForStyle(style: AudiogramStyle): number {
  return style === "line" ? 240 : style === "circular" ? 72 : 64;
}

/**
 * Downsample decoded channels to `buckets` peak values (max absolute sample
 * across channels per bucket), normalized so the loudest bucket is 1.
 * Silence stays all-zero — never boosted into fake movement.
 */
export function peaksFromChannels(channels: Float32Array[], buckets: number): number[] {
  const count = Math.max(1, Math.floor(buckets) || 1);
  const length = channels.reduce((m, ch) => Math.max(m, ch.length), 0);
  const out = new Array<number>(count).fill(0);
  if (!length) return out;
  for (let b = 0; b < count; b++) {
    const start = Math.floor((b * length) / count);
    const end = Math.max(start + 1, Math.floor(((b + 1) * length) / count));
    let peak = 0;
    for (const ch of channels) {
      for (let i = start; i < Math.min(end, ch.length); i++) {
        const v = Math.abs(ch[i]!);
        if (v > peak) peak = v;
      }
    }
    out[b] = peak;
  }
  const max = Math.max(...out);
  if (max > 0) for (let b = 0; b < count; b++) out[b] = out[b]! / max;
  return out;
}

/** Playback progress 0..1, clamped; junk input reads as not started. */
export function progressAt(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.min(1, Math.max(0, seconds / duration));
}

/** How many of `count` waveform elements count as "played" at `progress`. */
export function playedCount(count: number, progress: number): number {
  if (count <= 0) return 0;
  return Math.min(count, Math.max(0, Math.round(count * progressAt(progress, 1))));
}

export type Rect = { x: number; y: number; w: number; h: number };

/**
 * Layout regions for a frame: title block up top, waveform in the middle,
 * progress bar near the bottom. Fractions of the frame so preview (small
 * canvas) and export (full size) draw identically.
 */
export function audiogramLayout(
  w: number,
  h: number,
): {
  pad: number;
  title: Rect;
  wave: Rect;
  progress: Rect;
} {
  const pad = Math.round(Math.min(w, h) * 0.08);
  const titleH = Math.round(h * (h > w ? 0.24 : 0.3));
  const progressH = Math.max(6, Math.round(Math.min(w, h) * 0.012));
  const progressY = h - pad - progressH;
  const waveY = pad + titleH;
  return {
    pad,
    title: { x: pad, y: pad, w: w - pad * 2, h: titleH },
    wave: { x: pad, y: waveY, w: w - pad * 2, h: Math.max(40, progressY - waveY - pad) },
    progress: { x: pad, y: progressY, w: w - pad * 2, h: progressH },
  };
}

export type Bar = { x: number; y: number; w: number; h: number };

/** Centred vertical bars inside `rect`; every bar keeps a visible minimum. */
export function barGeometry(peaks: number[], rect: Rect): Bar[] {
  if (!peaks.length) return [];
  const slot = rect.w / peaks.length;
  const barW = Math.max(2, slot * 0.62);
  const minH = Math.max(4, rect.h * 0.03);
  return peaks.map((peak, i) => {
    const h = Math.max(minH, Math.min(1, Math.max(0, peak)) * rect.h);
    return {
      x: rect.x + i * slot + (slot - barW) / 2,
      y: rect.y + (rect.h - h) / 2,
      w: barW,
      h,
    };
  });
}

/** Mirrored line points (top edge) inside `rect`; bottom edge mirrors these. */
export function linePoints(peaks: number[], rect: Rect): { x: number; y: number }[] {
  if (!peaks.length) return [];
  const mid = rect.y + rect.h / 2;
  return peaks.map((peak, i) => ({
    x: rect.x + (peaks.length === 1 ? rect.w / 2 : (i / (peaks.length - 1)) * rect.w),
    y: mid - Math.min(1, Math.max(0, peak)) * (rect.h / 2),
  }));
}

export type RingBar = { x1: number; y1: number; x2: number; y2: number; angle: number };

/** Radial bars around a ring centred in `rect`, starting at the top. */
export function circularBars(peaks: number[], rect: Rect): RingBar[] {
  if (!peaks.length) return [];
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const rOuter = Math.min(rect.w, rect.h) / 2;
  const rInner = rOuter * 0.58;
  return peaks.map((peak, i) => {
    const angle = -Math.PI / 2 + (i / peaks.length) * Math.PI * 2;
    const r2 = rInner + Math.max(0.04, Math.min(1, Math.max(0, peak))) * (rOuter - rInner);
    return {
      x1: cx + Math.cos(angle) * rInner,
      y1: cy + Math.sin(angle) * rInner,
      x2: cx + Math.cos(angle) * r2,
      y2: cy + Math.sin(angle) * r2,
      angle,
    };
  });
}

/**
 * Word-wrap a title to at most `maxLines` lines of `maxChars`, ellipsising
 * overflow. Long single words are hard-split so nothing runs off-frame.
 */
export function wrapTitle(text: string, maxChars: number, maxLines: number): string[] {
  const clean = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean || maxChars < 4 || maxLines < 1) return [];
  const words: string[] = [];
  for (const word of clean.split(" ")) {
    if (word.length <= maxChars) words.push(word);
    else for (let i = 0; i < word.length; i += maxChars) words.push(word.slice(i, i + maxChars));
  }
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (!line) line = word;
    else if (line.length + 1 + word.length <= maxChars) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    }
  }
  if (lines.length < maxLines && line && lines[lines.length - 1] !== line) lines.push(line);
  const shown = lines.slice(0, maxLines);
  const joined = shown.join(" ");
  if (joined.length < clean.length && shown.length) {
    const last = shown[shown.length - 1]!;
    shown[shown.length - 1] = `${last.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
  }
  return shown;
}

/** Safe hex colour or the fallback — manual colour overrides stay valid. */
export function cleanHex(value: string, fallback: string): string {
  return /^#[0-9a-f]{6}$/i.test(value ?? "") ? value : fallback;
}

export function audiogramFileName(title: string, format: AudiogramFormat, ext: string): string {
  const base =
    title
      .replace(/[^\w\- ]+/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 60) || "audiogram";
  return `${base}-audiogram-${format.replace(":", "x")}.${ext.replace(/^\./, "")}`;
}

export const audiogramLabel = (title: string) =>
  `Audiogram · ${title.trim().slice(0, 80) || "Untitled clip"}`;
