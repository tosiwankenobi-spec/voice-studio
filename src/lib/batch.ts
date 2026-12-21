import { creditsFor, estimateSpeechSeconds } from "./costs";
import { spokenChars } from "./emotion-tags";
import { MAX_LONG_FORM_CHARS } from "./long-form";

/**
 * Batch studio / audiobook queue — pure logic, no React/storage/network.
 *
 * A batch is a list of chapters/scripts, each voiced by one existing speech
 * path (stock Gemini, premium ElevenLabs library, or the user's cloned
 * voice). Estimates come only from costs.ts; emotion tags are direction and
 * never counted (spokenChars strips them, exactly like the server ledger).
 * The queue runs sequentially in the browser tab — there is no server job
 * queue, so the UI must say keep-the-tab-open plainly and never claim
 * background generation.
 */

export type BatchVoice =
  | { kind: "stock"; voice: string; name: string }
  | { kind: "premium"; voiceId: string; name: string }
  | { kind: "cloned"; voiceId: string; name: string };

export type BatchStatus = "queued" | "generating" | "done" | "failed" | "cancelled";

export type BatchItem = {
  id: string;
  title: string;
  text: string;
  voice: BatchVoice;
  /** Included in the next run + estimate. Trimming unchecks, never deletes. */
  included: boolean;
  status: BatchStatus;
  error?: string | undefined;
  /** Private clips-bucket path once saved to My Library. */
  path?: string | undefined;
  /** Audio extension of the saved clip ("mp3" | "wav"). */
  ext?: string | undefined;
  /** Real decoded length once generated, seconds. */
  seconds?: number | undefined;
};

export const MAX_BATCH_ITEMS = 100;

/* ---------------- splitting ---------------- */

export type SplitMode = "auto" | "chapters" | "sections" | "separators";

export type SplitPiece = { title: string; text: string };

const CHAPTER_RE =
  /^(?:#{1,6}\s*)?(chapter|part|section|book|episode|prologue|epilogue|introduction|preface|appendix)\b[\s:.\-–—]*([0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)?[\s:.\-–—]*(.*)$/i;
const MARKDOWN_HEADING_RE = /^#{1,6}\s+(.+?)\s*#*\s*$/;
const SEPARATOR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/;

function titleFromText(text: string, fallback: string): string {
  const first = text
    .replace(/\[[^\]]{1,30}\]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 7)
    .join(" ")
    .slice(0, 60)
    .trim();
  return first || fallback;
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/[:.\-–—\s]+$/, "")
    .trim()
    .slice(0, 120);
}

/** Split on chapter/part/markdown headings. Heading text becomes the title
 *  and is NOT spoken unless the user keeps it in the body. */
export function splitByHeadings(source: string): SplitPiece[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const pieces: SplitPiece[] = [];
  let title: string | null = null;
  let body: string[] = [];
  const flush = (beforeFirstHeading = false) => {
    const text = body.join("\n").trim();
    if (text)
      pieces.push({
        title: title ?? (beforeFirstHeading ? "Introduction" : titleFromText(text, "Chapter 1")),
        text,
      });
    else if (title && pieces.length === 0) {
      // A lone heading with no body yet — keep waiting for its text.
    }
    body = [];
  };
  for (const line of lines) {
    const md = line.match(MARKDOWN_HEADING_RE);
    const trimmed = line.trim();
    const ch = trimmed.match(CHAPTER_RE);
    // A chapter heading is short and not a sentence ("Chapter 1 was hard."
    // is prose): no sentence punctuation inside, and either numbered or a
    // bare structural word (Prologue, Epilogue…).
    const isHeading =
      !!md ||
      (!!ch &&
        trimmed.length <= 90 &&
        !/[.!?]/.test(trimmed.replace(/^(chapter|part|section|book|episode)\s+\d+\./i, "")) &&
        (!!ch[2] || !(ch[3] ?? "").trim() || /[:\-–—]/.test(trimmed)));
    if (isHeading && (md || ch)) {
      flush(title === null && pieces.length === 0);
      title = cleanTitle(md ? md[1]! : line.trim().replace(/^#{1,6}\s*/, ""));
      continue;
    }
    body.push(line);
  }
  flush();
  return pieces;
}

/** Split on --- / *** separator lines. */
export function splitBySeparators(source: string): SplitPiece[] {
  return source
    .replace(/\r\n?/g, "\n")
    .split(/^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/m)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((text, i) => ({ title: titleFromText(text, `Part ${i + 1}`), text }));
}

/** Split on blank lines: each separated section becomes an item. */
export function splitBySections(source: string): SplitPiece[] {
  return source
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n+/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((text, i) => ({ title: titleFromText(text, `Section ${i + 1}`), text }));
}

/**
 * Auto: headings when at least two are present, else --- separators when
 * present, else blank-line sections, else the whole text as one item.
 */
export function splitBatchText(source: string, mode: SplitMode = "auto"): SplitPiece[] {
  const text = source.trim();
  if (!text) return [];
  if (mode === "chapters") return splitByHeadings(text);
  if (mode === "separators") return splitBySeparators(text);
  if (mode === "sections") return splitBySections(text);
  const byHeadings = splitByHeadings(text);
  if (byHeadings.length >= 2) return byHeadings;
  if (SEPARATOR_RE.test(text) || /^\s*(?:-{3,}|\*{3,})\s*$/m.test(text)) {
    const bySep = splitBySeparators(text);
    if (bySep.length >= 2) return bySep;
  }
  const bySections = splitBySections(text);
  if (bySections.length >= 2) return bySections;
  return byHeadings.length ? byHeadings : [{ title: titleFromText(text, "Chapter 1"), text }];
}

/* ---------------- estimates ---------------- */

export type ItemEstimate = {
  /** Characters that will be spoken/charged (tags excluded). */
  spokenChars: number;
  credits: number;
  /** ElevenLabs characters (premium + cloned voices only). */
  premiumChars: number;
  estSeconds: number;
  /** Plain problem that blocks this item, or null. */
  problem: string | null;
};

export function estimateItem(item: Pick<BatchItem, "text" | "voice">): ItemEstimate {
  const text = item.text.trim();
  if (!text)
    return {
      spokenChars: 0,
      credits: 0,
      premiumChars: 0,
      estSeconds: 0,
      problem: "Empty — add text or remove it.",
    };
  if (text.length > MAX_LONG_FORM_CHARS)
    return {
      spokenChars: 0,
      credits: 0,
      premiumChars: 0,
      estSeconds: 0,
      problem: `Too long — keep each chapter under ${MAX_LONG_FORM_CHARS.toLocaleString()} characters. Split it.`,
    };
  let chars: number;
  try {
    chars = spokenChars(text);
  } catch (e) {
    return {
      spokenChars: 0,
      credits: 0,
      premiumChars: 0,
      estSeconds: 0,
      problem: e instanceof Error ? e.message : "Check the emotion tags in this chapter.",
    };
  }
  if (!chars)
    return {
      spokenChars: 0,
      credits: 0,
      premiumChars: 0,
      estSeconds: 0,
      problem: "Nothing to speak — only tags/direction.",
    };
  const premium = item.voice.kind !== "stock";
  return {
    spokenChars: chars,
    credits: creditsFor(premium ? "cloned_tts" : "tts", chars),
    premiumChars: premium ? chars : 0,
    estSeconds: estimateSpeechSeconds(chars),
    problem: null,
  };
}

export type BatchEstimate = {
  items: number;
  credits: number;
  premiumChars: number;
  spokenChars: number;
  estSeconds: number;
  problems: number;
};

/** Totals over included, not-yet-done items (done items never re-charge). */
export function estimateBatch(items: readonly BatchItem[]): BatchEstimate {
  const out: BatchEstimate = {
    items: 0,
    credits: 0,
    premiumChars: 0,
    spokenChars: 0,
    estSeconds: 0,
    problems: 0,
  };
  for (const item of items) {
    if (!item.included || item.status === "done") continue;
    const est = estimateItem(item);
    out.items += 1;
    out.credits += est.credits;
    out.premiumChars += est.premiumChars;
    out.spokenChars += est.spokenChars;
    out.estSeconds += est.estSeconds;
    if (est.problem) out.problems += 1;
  }
  return out;
}

export type BudgetCheck = {
  fits: boolean;
  /** Plain reason it does not fit, or null. */
  reason: string | null;
  /** How many leading included items fit both budgets (for the trim option). */
  fittingPrefix: number;
};

/**
 * Check the included queue against remaining credits and premium characters.
 * Never silently partial-spend: the caller blocks the run and offers the
 * explicit trim-to-fitting-prefix option instead.
 */
export function checkBudget(
  items: readonly BatchItem[],
  creditsLeft: number | null,
  premiumLeft: number | null,
): BudgetCheck {
  const est = estimateBatch(items);
  let fittingPrefix = 0;
  let credits = 0;
  let premium = 0;
  for (const item of items) {
    if (!item.included || item.status === "done") continue;
    const e = estimateItem(item);
    if (e.problem) break;
    if (creditsLeft !== null && credits + e.credits > creditsLeft) break;
    if (premiumLeft !== null && premium + e.premiumChars > premiumLeft) break;
    credits += e.credits;
    premium += e.premiumChars;
    fittingPrefix += 1;
  }
  if (creditsLeft !== null && est.credits > creditsLeft)
    return {
      fits: false,
      reason: `This batch needs ${est.credits.toLocaleString()} credits and you have ${creditsLeft.toLocaleString()} left. Nothing will run until it fits — trim it below or remove chapters.`,
      fittingPrefix,
    };
  if (premiumLeft !== null && est.premiumChars > premiumLeft)
    return {
      fits: false,
      reason: `Premium/cloned voices in this batch need ${est.premiumChars.toLocaleString()} premium characters and you have ${premiumLeft.toLocaleString()} left this month. Switch some chapters to a stock voice or trim the batch.`,
      fittingPrefix,
    };
  return { fits: true, reason: null, fittingPrefix };
}

/** Uncheck included items beyond the first `keep` (trim option). Pure. */
export function trimToPrefix(items: readonly BatchItem[], keep: number): BatchItem[] {
  let seen = 0;
  return items.map((item) => {
    if (!item.included || item.status === "done") return item;
    seen += 1;
    return seen <= keep ? item : { ...item, included: false };
  });
}

/* ---------------- queue state ---------------- */

export function queueProgress(items: readonly BatchItem[]) {
  const active = items.filter((i) => i.included || i.status === "done");
  const done = items.filter((i) => i.status === "done").length;
  const failed = items.filter((i) => i.status === "failed").length;
  const generating = items.some((i) => i.status === "generating");
  const queued = items.filter((i) => i.included && i.status === "queued").length;
  return { total: active.length, done, failed, generating, queued };
}

/** Next item the runner should generate, or null. */
export function nextQueued(items: readonly BatchItem[]): BatchItem | null {
  return items.find((i) => i.included && i.status === "queued") ?? null;
}

export function setStatus(
  items: readonly BatchItem[],
  id: string,
  status: BatchStatus,
  patch: Partial<BatchItem> = {},
): BatchItem[] {
  return items.map((i) => (i.id === id ? { ...i, ...patch, status } : i));
}

/** Cancel: queued items stop; done items stay done (never refunded). */
export function cancelQueue(items: readonly BatchItem[]): BatchItem[] {
  return items.map((i) => (i.status === "queued" ? { ...i, status: "cancelled" as const } : i));
}

/** Re-queue failed/cancelled included items for an explicit retry run. */
export function requeue(items: readonly BatchItem[], onlyId?: string): BatchItem[] {
  return items.map((i) =>
    (i.status === "failed" || i.status === "cancelled") && (!onlyId || i.id === onlyId)
      ? { ...i, status: "queued" as const, error: undefined, included: true }
      : i,
  );
}

/**
 * After a reload/navigation the in-flight item cannot still be generating
 * (no server queue): mark it failed-interrupted so retry is explicit.
 */
export function restoreQueue(items: readonly BatchItem[]): BatchItem[] {
  return items.map((i) =>
    i.status === "generating"
      ? {
          ...i,
          status: "failed" as const,
          error: "Interrupted — the tab left mid-generation. Retry this chapter.",
        }
      : i,
  );
}

/** Errors that mean "stop the whole queue" (budget/cap/auth), not just one item. */
export function isQueueStoppingError(message: string): boolean {
  return /credits|premium.*cap|cap.*premium|trial|sign in|not part of|allowance|characters a month/i.test(
    message,
  );
}

/* ---------------- filenames, chapters, zip ---------------- */

export function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug || "chapter";
}

/** Numbered, de-duplicated export filenames: 01-title.mp3, 02-title.mp3… */
export function batchFileNames(
  items: readonly { title: string; ext?: string | undefined }[],
): string[] {
  const width = Math.max(2, String(items.length).length);
  const used = new Set<string>();
  return items.map((item, i) => {
    const ext = (item.ext || "mp3").replace(/[^a-z0-9]/gi, "").toLowerCase() || "mp3";
    let name = `${String(i + 1).padStart(width, "0")}-${slugifyTitle(item.title)}.${ext}`;
    let n = 2;
    while (used.has(name))
      name = `${String(i + 1).padStart(width, "0")}-${slugifyTitle(item.title)}-${n++}.${ext}`;
    used.add(name);
    return name;
  });
}

export function formatTimestamp(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

/**
 * chapters.txt for the combined file: cumulative start times using real
 * durations plus the join gap. (Embedded MP3 chapter markers aren't
 * available with the in-browser encoder — this file is the honest version.)
 */
export function chaptersText(
  items: readonly { title: string; seconds: number }[],
  gapSeconds = 0,
): string {
  let at = 0;
  const lines = items.map((item, i) => {
    const line = `${formatTimestamp(at)} ${String(i + 1).padStart(2, "0")} ${item.title}`;
    at += Math.max(0, item.seconds) + gapSeconds;
    return line;
  });
  return `${lines.join("\n")}\n`;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Minimal store-only ZIP writer (no compression — audio doesn't compress
 * usefully anyway). Pure and deterministic; opens in every unzip tool.
 */
export function buildZip(files: readonly { name: string; data: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  // Fixed DOS date (2026-01-01) keeps output deterministic for tests.
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 filenames
    local.setUint16(8, 0, true); // store
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, file.data.length, true);
    local.setUint32(22, file.data.length, true);
    local.setUint32(26, name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), name, file.data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, dosTime, true);
    cen.setUint16(14, dosDate, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, file.data.length, true);
    cen.setUint32(24, file.data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + file.data.length;
  }
  const centralSize = central.reduce((sum, c) => sum + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((sum, c) => sum + c.length, 0));
  let at = 0;
  for (const chunk of all) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/* ---------------- Timeline handoff ---------------- */

export type BatchTimelineClip = { title: string; path: string; seconds: number; text: string };

export function batchTimelineKey(userId: string) {
  return `vocalis:batch-timeline:${userId}`;
}

/** Validate a session handoff of finished batch clips (own private paths only). */
export function readBatchTimelineHandoff(
  raw: string | null,
  userId: string,
): BatchTimelineClip[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || !parsed.length || parsed.length > MAX_BATCH_ITEMS) return null;
    const clips: BatchTimelineClip[] = [];
    for (const entry of parsed) {
      const e = entry as Partial<BatchTimelineClip>;
      if (
        typeof e.title !== "string" ||
        typeof e.path !== "string" ||
        !e.path.startsWith(`${userId}/`) ||
        typeof e.seconds !== "number" ||
        !(e.seconds > 0) ||
        e.seconds > 4 * 3600
      )
        return null;
      clips.push({
        title: e.title.slice(0, 120),
        path: e.path,
        seconds: e.seconds,
        text: typeof e.text === "string" ? e.text.slice(0, 5000) : "",
      });
    }
    return clips;
  } catch {
    return null;
  }
}
