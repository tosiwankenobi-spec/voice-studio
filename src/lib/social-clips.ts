import type { Word } from "./audio";

export type SocialClip = { id: string; title: string; start: number; end: number };

/** Local editorial suggestions, not a prediction of engagement. */
export function suggestClips(words: Word[]): SocialClip[] {
  const valid = words.filter((w) => Number.isFinite(w.s) && Number.isFinite(w.e) && w.e > w.s && w.s >= 0);
  const candidates: (SocialClip & { score: number })[] = [];
  for (let i = 0; i < valid.length; i++) {
    const first = valid[i];
    const previous = valid[i - 1];
    if (!first || (previous && !/[.!?]$/.test(previous.w) && first.s - previous.e < 0.7)) continue;
    const phrase: Word[] = [];
    for (const word of valid.slice(i)) {
      if (word.e - first.s > 55 && phrase.length) break;
      phrase.push(word);
      if (word.e - first.s >= 18 && /[.!?]$/.test(word.w)) break;
    }
    const last = phrase.at(-1);
    if (!last || last.e - first.s < 2) continue;
    const text = phrase.map((w) => w.w).join(" ");
    const score = (/(why|how|secret|mistake|lesson|best|never|surprising|tip)\b/i.test(text) ? 3 : 0)
      + (text.includes("?") ? 1 : 0) + Math.min(phrase.length / 30, 1);
    candidates.push({ id: `clip-${i}`, title: phrase.slice(0, 9).map((w) => w.w).join(" "), start: first.s, end: last.e, score });
  }
  const picked: SocialClip[] = [];
  for (const candidate of candidates.sort((a, b) => b.score - a.score || a.start - b.start)) {
    if (picked.some((p) => candidate.start < p.end && candidate.end > p.start)) continue;
    picked.push(candidate);
    if (picked.length === 3) break;
  }
  return picked.sort((a, b) => a.start - b.start);
}

export function clipWords(words: Word[], start: number, end: number): Word[] {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start)
    throw new Error("Choose an end time after the start time.");
  return words.filter((w) => w.e > start && w.s < end).map((w) => ({
    ...w, s: Math.max(0, w.s - start), e: Math.min(end - start, w.e - start),
  }));
}