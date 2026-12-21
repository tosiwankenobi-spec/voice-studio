/**
 * Pronunciation dictionary — pure matching, metadata and import/export.
 *
 * Entries live in the `pronunciations` table (term + say_as). Per-entry
 * metadata (note, case sensitivity, enabled) and the global on/off switch
 * ride a private video_drafts settings row (see pronunciation-store.ts /
 * pronunciation.server.ts) so no migration is needed.
 *
 * Matching is a single left-to-right pass: longest phrase first, whole-term
 * boundaries, replacement spellings never cascade (no double-apply), and
 * URLs, email addresses and [bracketed direction] spans are never touched.
 * Only the spoken text is substituted — scripts, captions and Library text
 * keep the original spelling.
 */
export type Pronunciation = {
  term: string;
  say_as: string;
  note?: string;
  caseSensitive?: boolean;
  enabled?: boolean;
};

export type PronunciationMeta = { note?: string; caseSensitive?: boolean; enabled?: boolean };
export type PronunciationSettings = {
  enabled: boolean;
  meta: Record<string, PronunciationMeta>;
};

export const PRONUNCIATION_MARKER = "__pronunciation__";
export const MAX_PRONUNCIATION_ENTRIES = 500;
export const MAX_TERM_CHARS = 120;
export const MAX_SAY_AS_CHARS = 240;
export const MAX_NOTE_CHARS = 200;

/** Starter suggestions shown in the UI; never auto-added. */
export const STARTER_PRONUNCIATIONS: Pronunciation[] = [
  { term: "Verolane", say_as: "veh-roh-LANE", note: "Company name" },
  { term: "Vocalis", say_as: "voh-CAL-iss", note: "This studio" },
  { term: "Tuttosi", say_as: "too-TOH-see", note: "Family name" },
];

const metaKey = (term: string) => term.trim().toLowerCase();

/** Poison-proof parse of the stored settings JSON. */
export function parsePronunciationSettings(raw: unknown): PronunciationSettings {
  const settings: PronunciationSettings = { enabled: true, meta: {} };
  if (!raw || typeof raw !== "object") return settings;
  const obj = raw as Record<string, unknown>;
  if (typeof obj["enabled"] === "boolean") settings.enabled = obj["enabled"];
  const meta = obj["meta"];
  if (meta && typeof meta === "object" && !Array.isArray(meta)) {
    for (const [key, value] of Object.entries(meta as Record<string, unknown>)) {
      if (Object.keys(settings.meta).length >= MAX_PRONUNCIATION_ENTRIES) break;
      if (!value || typeof value !== "object") continue;
      const v = value as Record<string, unknown>;
      const entry: PronunciationMeta = {};
      if (typeof v["note"] === "string" && v["note"].trim())
        entry.note = v["note"].trim().slice(0, MAX_NOTE_CHARS);
      if (typeof v["caseSensitive"] === "boolean") entry.caseSensitive = v["caseSensitive"];
      if (typeof v["enabled"] === "boolean") entry.enabled = v["enabled"];
      const cleanKey = key.trim().toLowerCase().slice(0, MAX_TERM_CHARS);
      if (cleanKey) settings.meta[cleanKey] = entry;
    }
  }
  return settings;
}

/** Attach stored metadata to table rows. */
export function mergePronunciationMeta(
  entries: Pronunciation[],
  settings: PronunciationSettings,
): Pronunciation[] {
  return entries.map((e) => ({ ...e, ...(settings.meta[metaKey(e.term)] ?? {}) }));
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;
const PROTECTED = /(https?:\/\/[^\s]+|www\.[^\s]+|[^\s@]+@[^\s@]+\.[^\s@]+|\[[^\]\n]{1,60}\])/giu;

export type PronunciationResult = {
  text: string;
  /** How many substitutions were made. */
  count: number;
  /** Distinct terms substituted, in first-use order. */
  terms: string[];
};

function applyToSpan(text: string, entries: Pronunciation[], result: PronunciationResult): string {
  if (!entries.length || !text) return text;
  let out = "";
  let i = 0;
  while (i < text.length) {
    const prevOk = i === 0 || !WORD_CHAR.test(text[i - 1]!);
    let matched: Pronunciation | null = null;
    if (prevOk) {
      for (const entry of entries) {
        const term = entry.term;
        if (i + term.length > text.length) continue;
        const slice = text.slice(i, i + term.length);
        const equal = entry.caseSensitive
          ? slice === term
          : slice.toLowerCase() === term.toLowerCase();
        if (!equal) continue;
        const next = text[i + term.length];
        if (next !== undefined && WORD_CHAR.test(next)) continue;
        matched = entry;
        break;
      }
    }
    if (matched) {
      out += matched.say_as;
      result.count += 1;
      if (!result.terms.includes(matched.term)) result.terms.push(matched.term);
      i += matched.term.length;
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

/**
 * Substitute spoken text. Disabled entries are skipped; longest terms win;
 * one pass only, so a say_as that contains another term is never re-applied.
 */
export function applyPronunciationsDetailed(
  text: string,
  entries: Pronunciation[],
): PronunciationResult {
  const active = entries
    .filter((e) => e.term.trim() && e.say_as.trim() && e.enabled !== false)
    .map((e) => ({ ...e, term: e.term.trim() }))
    .sort((a, b) => b.term.length - a.term.length);
  const result: PronunciationResult = { text, count: 0, terms: [] };
  if (!active.length || !text) return result;
  let out = "";
  let last = 0;
  for (const match of text.matchAll(PROTECTED)) {
    const start = match.index ?? 0;
    out += applyToSpan(text.slice(last, start), active, result);
    out += match[0];
    last = start + match[0].length;
  }
  out += applyToSpan(text.slice(last), active, result);
  result.text = out;
  return result;
}

export function applyPronunciations(text: string, entries: Pronunciation[]): string {
  return applyPronunciationsDetailed(text, entries).text;
}

/**
 * Substituted text split into plain/replaced parts for diff highlighting.
 * Replaced parts carry the original term so the UI can show both spellings.
 */
export function pronunciationDiffParts(
  text: string,
  entries: Pronunciation[],
): { text: string; replaced: boolean; term?: string }[] {
  const active = entries
    .filter((e) => e.term.trim() && e.say_as.trim() && e.enabled !== false)
    .map((e) => ({ ...e, term: e.term.trim() }))
    .sort((a, b) => b.term.length - a.term.length);
  if (!active.length || !text) return text ? [{ text, replaced: false }] : [];
  const parts: { text: string; replaced: boolean; term?: string }[] = [];
  const pushPlain = (chunk: string) => {
    if (!chunk) return;
    const lastPart = parts[parts.length - 1];
    if (lastPart && !lastPart.replaced) lastPart.text += chunk;
    else parts.push({ text: chunk, replaced: false });
  };
  let last = 0;
  const spans: [number, number][] = [];
  for (const match of text.matchAll(PROTECTED)) {
    const start = match.index ?? 0;
    spans.push([last, start], [start, start + match[0].length]);
    last = start + match[0].length;
  }
  spans.push([last, text.length]);
  spans.forEach(([from, to], spanIndex) => {
    const span = text.slice(from, to);
    if (spanIndex % 2 === 1) {
      pushPlain(span); // protected span (URL/email/[direction])
      return;
    }
    let i = 0;
    let plainStart = 0;
    while (i < span.length) {
      const prevOk = i === 0 || !WORD_CHAR.test(span[i - 1]!);
      let matched: Pronunciation | null = null;
      if (prevOk) {
        for (const entry of active) {
          if (i + entry.term.length > span.length) continue;
          const slice = span.slice(i, i + entry.term.length);
          const equal = entry.caseSensitive
            ? slice === entry.term
            : slice.toLowerCase() === entry.term.toLowerCase();
          if (!equal) continue;
          const next = span[i + entry.term.length];
          if (next !== undefined && WORD_CHAR.test(next)) continue;
          matched = entry;
          break;
        }
      }
      if (matched) {
        pushPlain(span.slice(plainStart, i));
        parts.push({ text: matched.say_as, replaced: true, term: matched.term });
        i += matched.term.length;
        plainStart = i;
      } else i += 1;
    }
    pushPlain(span.slice(plainStart));
  });
  return parts;
}

/** "Dictionary applied: 2 words (Verolane, Vocalis)" — empty when nothing changed. */
export function dictionaryAppliedNote(result: PronunciationResult): string {
  if (!result.count) return "";
  const shown = result.terms.slice(0, 3).join(", ");
  const more = result.terms.length > 3 ? ` +${result.terms.length - 3} more` : "";
  return `Dictionary applied: ${result.count} ${result.count === 1 ? "word" : "words"} (${shown}${more})`;
}

const common = new Set(
  "I A The This That These Those We You He She It They My Our Your Hello Welcome Today Tomorrow Yesterday When Where What Why How In On At To From For And But Or So If Is Are Was Were Have Has Be With Thanks Thank Next First Last Now Here There Please Let Good Great New One Two Three"
    .toLowerCase()
    .split(" "),
);
export function pronunciationSuggestions(text: string, entries: Pronunciation[]) {
  const known = new Set(entries.map((e) => e.term.toLowerCase()));
  return [...new Set(text.match(/\b[A-Z][a-zA-Z]{2,}\b/g) ?? [])]
    .filter((t) => !common.has(t.toLowerCase()) && !known.has(t.toLowerCase()))
    .slice(0, 5);
}

/* ------------------------------ import/export ------------------------------ */

function cleanEntry(raw: unknown): Pronunciation | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const term = typeof r["term"] === "string" ? r["term"].trim().slice(0, MAX_TERM_CHARS) : "";
  const sayAsRaw = r["say_as"] ?? r["sayAs"] ?? r["say it as"];
  const say_as = typeof sayAsRaw === "string" ? sayAsRaw.trim().slice(0, MAX_SAY_AS_CHARS) : "";
  if (!term || !say_as) return null;
  const entry: Pronunciation = { term, say_as };
  if (typeof r["note"] === "string" && r["note"].trim())
    entry.note = r["note"].trim().slice(0, MAX_NOTE_CHARS);
  const cs = r["caseSensitive"] ?? r["case_sensitive"];
  if (cs === true || (typeof cs === "string" && /^(true|yes|1)$/i.test(cs.trim())))
    entry.caseSensitive = true;
  const en = r["enabled"];
  if (en === false || (typeof en === "string" && /^(false|no|0)$/i.test(en.trim())))
    entry.enabled = false;
  return entry;
}

export type PronunciationImport = { entries: Pronunciation[]; skipped: number };

function dedupe(entries: Pronunciation[]): PronunciationImport {
  const seen = new Set<string>();
  const kept: Pronunciation[] = [];
  let skipped = 0;
  for (const entry of entries) {
    const key = metaKey(entry.term);
    if (seen.has(key) || kept.length >= MAX_PRONUNCIATION_ENTRIES) {
      skipped += 1;
      continue;
    }
    seen.add(key);
    kept.push(entry);
  }
  return { entries: kept, skipped };
}

export function parsePronunciationJson(text: string): PronunciationImport {
  const parsed: unknown = JSON.parse(text);
  const list = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === "object" &&
        Array.isArray((parsed as { entries?: unknown }).entries)
      ? (parsed as { entries: unknown[] }).entries
      : null;
  if (!list) throw new Error("JSON must be a list of entries (or an object with an entries list).");
  const cleaned = list.map(cleanEntry);
  const result = dedupe(cleaned.filter((e): e is Pronunciation => e !== null));
  return { entries: result.entries, skipped: result.skipped + cleaned.filter((e) => !e).length };
}

/** Minimal CSV reader: quoted fields, embedded commas/quotes/newlines. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

export function parsePronunciationCsv(text: string): PronunciationImport {
  const rows = parseCsvRows(text);
  if (!rows.length) throw new Error("That CSV is empty.");
  const header = rows[0]!.map((c) => c.trim().toLowerCase());
  const hasHeader =
    header.includes("term") && (header.includes("say_as") || header.includes("say as"));
  const idx = (names: string[]) => header.findIndex((h) => names.includes(h));
  const cols = hasHeader
    ? {
        term: idx(["term", "word", "phrase"]),
        say_as: idx(["say_as", "say as", "say it as", "pronunciation"]),
        note: idx(["note", "notes"]),
        caseSensitive: idx(["case_sensitive", "case sensitive", "casesensitive"]),
        enabled: idx(["enabled", "on"]),
      }
    : { term: 0, say_as: 1, note: 2, caseSensitive: 3, enabled: 4 };
  if (cols.term < 0 || cols.say_as < 0)
    throw new Error("CSV needs term and say_as columns (header row recommended).");
  const body = hasHeader ? rows.slice(1) : rows;
  const cleaned = body.map((r) =>
    cleanEntry({
      term: r[cols.term],
      say_as: r[cols.say_as],
      note: cols.note >= 0 ? r[cols.note] : undefined,
      case_sensitive: cols.caseSensitive >= 0 ? r[cols.caseSensitive] : undefined,
      enabled: cols.enabled >= 0 ? r[cols.enabled] : undefined,
    }),
  );
  const result = dedupe(cleaned.filter((e): e is Pronunciation => e !== null));
  return { entries: result.entries, skipped: result.skipped + cleaned.filter((e) => !e).length };
}

export function parsePronunciationImport(text: string, filename = ""): PronunciationImport {
  const trimmed = text.trim();
  if (
    filename.toLowerCase().endsWith(".csv") ||
    (!trimmed.startsWith("[") && !trimmed.startsWith("{"))
  )
    return parsePronunciationCsv(text);
  return parsePronunciationJson(text);
}

export function exportPronunciationsJson(entries: Pronunciation[]): string {
  return JSON.stringify(
    {
      entries: entries.map((e) => ({
        term: e.term,
        say_as: e.say_as,
        ...(e.note ? { note: e.note } : {}),
        ...(e.caseSensitive ? { case_sensitive: true } : {}),
        ...(e.enabled === false ? { enabled: false } : {}),
      })),
    },
    null,
    2,
  );
}

const csvCell = (value: string) =>
  /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

export function exportPronunciationsCsv(entries: Pronunciation[]): string {
  const lines = ["term,say_as,note,case_sensitive,enabled"];
  for (const e of entries)
    lines.push(
      [
        csvCell(e.term),
        csvCell(e.say_as),
        csvCell(e.note ?? ""),
        e.caseSensitive ? "true" : "false",
        e.enabled === false ? "false" : "true",
      ].join(","),
    );
  return lines.join("\n") + "\n";
}
