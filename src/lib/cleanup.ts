import { type Word, type Segment, wordsOnTimeline, totalLength } from "./audio";
export const CLEANUP_DEFAULTS = {
  threshold: 0.7,
  target: 0.35,
  noise: "light" as const,
  loudness: -16,
};
export const LOUDNESS_TARGETS = { YouTube: -14, Podcast: -16, "Phone/voice note": -19 };
export type FillerCategory = "sounds" | "phrases" | "like" | "hedges" | "repeats" | "retakes";
export type Filler = {
  id: string;
  indices: number[];
  label: string;
  reason: string;
  category: FillerCategory;
  start: number;
  end: number;
};
export type FillerOptions = Partial<Record<FillerCategory, boolean>>;
export const FILLER_CATEGORIES: { id: FillerCategory; label: string }[] = [
  { id: "sounds", label: "Um / uh sounds" },
  { id: "phrases", label: "You know / I mean" },
  { id: "like", label: "Filler “like” (careful)" },
  { id: "hedges", label: "Basically / sort of" },
  { id: "repeats", label: "Repeats & false starts" },
  { id: "retakes", label: "Retaken phrases" },
];
const normalized = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const DETERMINER = new Set([
  "a",
  "an",
  "the",
  "this",
  "that",
  "some",
  "any",
  "one",
  "what",
  "which",
]);

/**
 * Filler detection over word timings. "like" is only flagged in clear discourse
 * positions (set off by commas, sentence-initial "Like,", after and/so/but, or
 * before another filler) — never in "I like cats", "looks like rain",
 * "would like", "feel like going" or "like this". "basically"/"sort of" only
 * when they hedge, not when they carry meaning ("basically finished",
 * "a sort of bird"). Retakes: a 3+ word phrase immediately restarted — the
 * first attempt is flagged, the kept take stays.
 */
export function detectFillers(words: Word[], options: FillerOptions = {}): Filler[] {
  const on = (c: FillerCategory) => options[c] !== false;
  const out: Filler[] = [],
    used = new Set<number>();
  const toks = words.map((w) => normalized(w.w));
  const add = (i: number, count: number, reason: string, category: FillerCategory) => {
    const indices = Array.from({ length: count }, (_, k) => i + k);
    if (indices.some((k) => used.has(k) || k >= words.length)) return false;
    indices.forEach((k) => used.add(k));
    out.push({
      id: `${i}-${count}-${category}`,
      indices,
      label: words
        .slice(i, i + count)
        .map((w) => w.w)
        .join(" "),
      reason,
      category,
      start: words[i]?.s ?? 0,
      end: words[i + count - 1]?.e ?? 0,
    });
    return true;
  };
  // Retakes first so their words aren't double-flagged as repeats.
  if (on("retakes")) {
    for (let i = 0; i < words.length; i++) {
      if (used.has(i)) continue;
      for (let len = Math.min(8, Math.floor((words.length - i) / 2)); len >= 3; len--) {
        const phrase = toks.slice(i, i + len);
        if (phrase.some((t) => !t)) continue;
        const again = toks.slice(i + len, i + len * 2);
        const gap = (words[i + len]?.s ?? 0) - (words[i + len - 1]?.e ?? 0);
        if (phrase.join(" ") === again.join(" ") && gap < 2.5) {
          add(i, len, "Retake — phrase restarted", "retakes");
          i += len * 2 - 1;
          break;
        }
      }
    }
  }
  words.forEach((w, i) => {
    if (used.has(i)) return;
    const t = toks[i] ?? "",
      prev = toks[i - 1] ?? "",
      next = words[i + 1],
      nt = toks[i + 1] ?? "",
      rawPrev = words[i - 1]?.w ?? "";
    const near = next ? next.s - w.e < 0.6 : false;
    if (on("sounds") && ["um", "uh", "er", "ah", "hmm", "umm", "uhh", "erm"].includes(t))
      add(i, 1, "Filler sound", "sounds");
    else if (
      on("phrases") &&
      next &&
      near &&
      ((t === "you" && nt === "know") || (t === "i" && nt === "mean"))
    )
      add(i, 2, "Filler phrase", "phrases");
    else if (
      on("hedges") &&
      next &&
      near &&
      (t === "sort" || t === "kind") &&
      nt === "of" &&
      !DETERMINER.has(prev)
    )
      add(i, 2, "Hedge", "hedges");
    else if (
      on("hedges") &&
      t === "basically" &&
      (i === 0 || /[,;:]$/.test(rawPrev) || /,$/.test(w.w))
    )
      add(i, 1, "Hedge", "hedges");
    else if (on("like") && t === "like") {
      const commaBefore = /,$/.test(rawPrev);
      const commaAfter = /,$/.test(w.w);
      const sentenceStart = i === 0 || /[.!?]$/.test(rawPrev);
      const discourse =
        commaBefore ||
        commaAfter ||
        (sentenceStart && !!next) ||
        (["and", "so", "but", "well"].includes(prev) &&
          !["this", "that", "a", "an", "the"].includes(nt)) ||
        ["um", "uh", "er"].includes(nt);
      // Meaningful uses win: verb/preposition "like" after a subject or modal.
      const meaningful =
        [
          "would",
          "feel",
          "feels",
          "felt",
          "look",
          "looks",
          "looked",
          "sound",
          "sounds",
          "seem",
          "seems",
          "i",
          "you",
          "we",
          "they",
          "he",
          "she",
          "it",
          "really",
          "just",
        ].includes(prev) &&
        !commaBefore &&
        !commaAfter;
      if (discourse && !meaningful) add(i, 1, "Filler “like”", "like");
    } else if (on("repeats") && next && t && t === nt && next.s - w.e < 0.7)
      add(i, 1, "Repeated word", "repeats");
    else if (
      on("repeats") &&
      /[-–]$/.test(w.w) &&
      next &&
      t &&
      nt.startsWith(t) &&
      next.s - w.e < 0.7
    )
      add(i, 1, "False start", "repeats");
  });
  return out.sort((a, b) => a.start - b.start);
}

export type CutRange = { start: number; end: number };
/** Merge overlapping/adjacent cut ranges so a cut plan never double-cuts. */
export function mergeCutRanges(ranges: CutRange[], pad = 0.02): CutRange[] {
  const sorted = ranges.filter((r) => r.end > r.start).sort((a, b) => a.start - b.start);
  const out: CutRange[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + pad) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

/**
 * Cut ranges (placed-timeline seconds) for removing the selected word indices:
 * each cut runs from the midpoint of the gap before to the midpoint after, so
 * neighbouring words keep their edges. Adjacent removals merge into one cut.
 */
export function fillerCutPlan(words: Word[], selected: Iterable<number>): CutRange[] {
  const ranges: CutRange[] = [];
  for (const k of selected) {
    const w = words[k];
    if (!w) continue;
    const prev = words[k - 1],
      following = words[k + 1];
    ranges.push({
      start: prev ? (prev.e + w.s) / 2 : w.s,
      end: following ? (w.e + following.s) / 2 : w.e,
    });
  }
  return mergeCutRanges(ranges);
}
export type PauseCut = { start: number; end: number; saved: number };
/** Gaps are found in placed timeline order, never across a removed/rearranged source range. */
export function pauseCuts(
  segs: Segment[],
  words: Word[],
  threshold = 0.7,
  target = 0.35,
  refine: (t: number, radius: number) => number = (t) => t,
): PauseCut[] {
  const placed = wordsOnTimeline(segs, words);
  const cuts: PauseCut[] = [];
  let cursor = 0;
  for (const seg of segs) {
    const inside = placed.filter((p) => p.at >= cursor && p.at < cursor + seg.end - seg.start);
    for (let k = 1; k < inside.length; k++) {
      const left = words[inside[k - 1]?.i ?? -1],
        right = words[inside[k]?.i ?? -1];
      if (!left || !right) continue;
      const gap = right.s - left.e;
      if (gap <= threshold || gap <= target) continue;
      const a = left.e + target / 2,
        b = right.s - target / 2;
      const radius = Math.min(0.06, target / 4);
      const start = Math.max(left.e, Math.min(right.s, refine(a, radius)));
      // Preserve exact target length while refining the first cut to a quiet point.
      const end = Math.min(right.s, start + gap - target);
      if (end > start) cuts.push({ start, end, saved: end - start });
      void b;
    }
    cursor += seg.end - seg.start;
  }
  return cuts;
}
type Coeff = { b: number[]; a: number[] };
export function biquad(input: Float32Array, c: Coeff): Float32Array {
  const out = new Float32Array(input.length);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i] ?? 0;
    const y =
      (c.b[0] ?? 0) * x +
      (c.b[1] ?? 0) * x1 +
      (c.b[2] ?? 0) * x2 -
      (c.a[0] ?? 0) * y1 -
      (c.a[1] ?? 0) * y2;
    out[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return out;
}
export function kWeightingCoefficients(sr: number): { shelf: Coeff; highpass: Coeff } {
  const K = Math.tan((Math.PI * 1681.974450955533) / sr),
    Q = 0.7071752369554196;
  const Vh = 10 ** (3.999843853973347 / 20),
    Vb = Vh ** 0.4996667741545416;
  const d = 1 + K / Q + K * K;
  const H = Math.tan((Math.PI * 38.13547087602444) / sr),
    q = 0.5003270373238773,
    dh = 1 + H / q + H * H;
  return {
    shelf: {
      b: [(Vh + (Vb * K) / Q + K * K) / d, (2 * (K * K - Vh)) / d, (Vh - (Vb * K) / Q + K * K) / d],
      a: [(2 * (K * K - 1)) / d, (1 - K / Q + K * K) / d],
    },
    highpass: { b: [1, -2, 1], a: [(2 * (H * H - 1)) / dh, (1 - H / q + H * H) / dh] },
  };
}
/** BS.1770 K-weighting, 400ms blocks, -70 LUFS absolute / -10 LU relative gating. Mono/stereo. */
export function integratedLoudness(channels: Float32Array[], sr: number): number {
  if (!channels.length || !channels[0]?.length) return -Infinity;
  const c = kWeightingCoefficients(sr);
  const n = channels[0].length,
    block = Math.min(n, Math.round(sr * 0.4)),
    step = Math.max(1, Math.round(sr * 0.1));
  // Bounded memory: stream each channel through both K-weighting filters and keep the running
  // energy only where a 400 ms block starts (start[j]) or ends (end[j]), instead of full-length
  // filtered copies and a per-sample prefix array (~660 MB for 15 min of 48 kHz stereo). Results
  // match the full-buffer version to within 1e-5 LU (intermediates rounded to Float32 as before).
  const count = n >= block ? Math.floor((n - block) / step) + 1 : 0;
  const start = new Float64Array(count),
    end = new Float64Array(count);
  const [s0, s1, s2] = [c.shelf.b[0] ?? 0, c.shelf.b[1] ?? 0, c.shelf.b[2] ?? 0];
  const [sa1, sa2] = [c.shelf.a[0] ?? 0, c.shelf.a[1] ?? 0];
  const [h0, h1, h2] = [c.highpass.b[0] ?? 0, c.highpass.b[1] ?? 0, c.highpass.b[2] ?? 0];
  const [ha1, ha2] = [c.highpass.a[0] ?? 0, c.highpass.a[1] ?? 0];
  channels.forEach((ch, k) => {
    // LFE excluded, surrounds weighted 1.41.
    const w = k === 3 ? 0 : k > 3 ? 1.41 : 1;
    if (!w) return;
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0,
      u1 = 0,
      u2 = 0,
      z1 = 0,
      z2 = 0,
      sum = 0,
      js = 0,
      je = 0;
    for (let i = 0; i <= n; i++) {
      while (js < count && js * step === i) start[js++]! += sum;
      while (je < count && je * step + block === i) end[je++]! += sum;
      if (i === n) break;
      const x = ch[i] ?? 0;
      const y = Math.fround(s0 * x + s1 * x1 + s2 * x2 - sa1 * y1 - sa2 * y2);
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      const z = Math.fround(h0 * y + h1 * u1 + h2 * u2 - ha1 * z1 - ha2 * z2);
      u2 = u1;
      u1 = y;
      z2 = z1;
      z1 = z;
      sum += w * z * z;
    }
  });
  const blocks: number[] = [];
  for (let j = 0; j < count; j++) {
    const e = ((end[j] ?? 0) - (start[j] ?? 0)) / block;
    if (-0.691 + 10 * Math.log10(e) >= -70) blocks.push(e);
  }
  if (!blocks.length) return -Infinity;
  const mean = blocks.reduce((a, b) => a + b, 0) / blocks.length;
  const kept = blocks.filter((e) => e >= mean / 10);
  return -0.691 + 10 * Math.log10(kept.reduce((a, b) => a + b, 0) / kept.length);
}
function gainAndLimit(channels: Float32Array[], sr: number, gain: number) {
  const ceiling = 10 ** (-1 / 20);
  // Linked 5ms lookahead limiter with immediate attack and 80ms release.
  const n = channels[0]?.length ?? 0,
    look = Math.max(1, Math.round(sr * 0.005));
  const peak = new Float32Array(n);
  for (let i = 0; i < n; i++)
    peak[i] = Math.max(...channels.map((c) => Math.abs(c[i] ?? 0))) * gain;
  const maxima = new Float32Array(n),
    queue: number[] = [];
  let head = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (head < queue.length && (queue[head] ?? 0) >= i + look) head++;
    while (queue.length > head && (peak[queue.at(-1) ?? 0] ?? 0) <= (peak[i] ?? 0)) queue.pop();
    queue.push(i);
    maxima[i] = peak[queue[head] ?? i] ?? 0;
  }
  const out = channels.map((c) => new Float32Array(c.length));
  let limiter = 1;
  const release = Math.exp(-1 / (sr * 0.08));
  for (let i = 0; i < n; i++) {
    const desired = Math.min(1, ceiling / Math.max(1e-9, maxima[i] ?? 0));
    limiter = desired < limiter ? desired : desired + release * (limiter - desired);
    channels.forEach((ch, k) => {
      const dst = out[k];
      if (dst) dst[i] = Math.max(-ceiling, Math.min(ceiling, (ch[i] ?? 0) * gain * limiter));
    });
  }
  return out;
}
export function normalizeLoudness(channels: Float32Array[], sr: number, target: number) {
  let out = channels.map((c) => c.slice());
  // Limiting can lower integrated loudness after the initial gain. Recheck and compensate rather
  // than reporting the requested target while the exported recording measures quieter.
  for (let pass = 0; pass < 4; pass++) {
    const measured = integratedLoudness(out, sr);
    if (!Number.isFinite(measured)) return out;
    const difference = target - measured;
    if (Math.abs(difference) < 0.05) break;
    out = gainAndLimit(out, sr, Math.min(10 ** (24 / 20), 10 ** (difference / 20)));
  }
  return out;
}
export function reduceNoise(
  channels: Float32Array[],
  sr: number,
  level: "off" | "light" | "strong",
) {
  if (level === "off") return channels.map((c) => c.slice());
  const K = Math.tan((Math.PI * 80) / sr),
    q = Math.SQRT1_2,
    d = 1 + K / q + K * K;
  const hp = { b: [1 / d, -2 / d, 1 / d], a: [(2 * (K * K - 1)) / d, (1 - K / q + K * K) / d] };
  const filtered = channels.map((c) => biquad(c, hp));
  const n = filtered[0]?.length ?? 0,
    window = Math.min(n, Math.round(sr * 0.5));
  if (!window) return filtered;
  const energy = new Float64Array(n + 1);
  for (let i = 0; i < n; i++)
    energy[i + 1] =
      (energy[i] ?? 0) + filtered.reduce((s, ch) => s + (ch[i] ?? 0) ** 2 / filtered.length, 0);
  let floor = Infinity;
  for (let i = 0; i + window <= n; i += Math.max(1, Math.round(sr * 0.01)))
    floor = Math.min(floor, ((energy[i + window] ?? 0) - (energy[i] ?? 0)) / window);
  const threshold = Math.max(1e-6, Math.sqrt(floor) * (level === "light" ? 2 : 3));
  const minGain = level === "light" ? 0.35 : 0.1,
    out = filtered.map((c) => new Float32Array(c.length));
  let gain = 1;
  const frame = Math.round(sr * 0.02),
    attack = Math.exp(-1 / (sr * 0.003)),
    release = Math.exp(-1 / (sr * 0.12));
  for (let i = 0; i < n; i++) {
    const end = Math.min(n, i + frame);
    const rms = Math.sqrt(((energy[end] ?? 0) - (energy[i] ?? 0)) / Math.max(1, end - i));
    const desired = Math.min(1, Math.max(minGain, (rms / threshold) ** 2));
    const smooth = desired > gain ? attack : release;
    gain = desired + smooth * (gain - desired);
    filtered.forEach((ch, k) => {
      const dst = out[k];
      if (dst) dst[i] = (ch[i] ?? 0) * gain;
    });
  }
  return out;
}
export function placedCleanupWords(segs: Segment[], words: Word[]) {
  return wordsOnTimeline(segs, words).map((p) => ({
    ...(words[p.i] ?? { w: "", s: 0, e: 0 }),
    s: p.at,
    e: Math.min(totalLength(segs), p.at + Math.max(0, (words[p.i]?.e ?? 0) - (words[p.i]?.s ?? 0))),
  }));
}
