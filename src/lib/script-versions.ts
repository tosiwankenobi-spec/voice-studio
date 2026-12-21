/**
 * Script version history — pure logic.
 *
 * Versions live in ONE private video_drafts marker row
 * (look = SCRIPT_VERSIONS_MARKER, scenes = one-element array), keyed by
 * script id. One row (not one per script) keeps loads to a single query
 * and avoids N+1 in the Projects hub; caps below keep the row bounded:
 * last 20 versions per script, at most 30 scripts tracked, and a total
 * character budget with oldest versions dropped first. No migration.
 */
export const SCRIPT_VERSIONS_MARKER = "__scriptversions__";
export const MAX_VERSIONS_PER_SCRIPT = 20;
export const MAX_SCRIPTS_TRACKED = 30;
export const MAX_VERSION_CHARS = 50_000;
export const MAX_TOTAL_VERSION_CHARS = 600_000;
export const SNAPSHOT_MIN_INTERVAL_MS = 30_000;

export type VersionSource = "autosave" | "restore";

export type ScriptVersion = {
  id: string;
  /** ISO timestamp the snapshot was taken. */
  at: string;
  text: string;
  source: VersionSource;
};

export type ScriptVersionsState = {
  /** scriptId -> versions, newest first. */
  scripts: Record<string, ScriptVersion[]>;
};

export function emptyScriptVersions(): ScriptVersionsState {
  return { scripts: {} };
}

function cleanVersion(raw: unknown): ScriptVersion | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const text = v["text"];
  const at = v["at"];
  const id = v["id"];
  if (typeof text !== "string" || !text.trim()) return null;
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return null;
  return {
    id: typeof id === "string" && id ? id.slice(0, 80) : `${at}-${text.length}`,
    at,
    text: text.slice(0, MAX_VERSION_CHARS),
    source: v["source"] === "restore" ? "restore" : "autosave",
  };
}

/** Poison-proof parse: junk in, empty/clean state out. Caps enforced. */
export function parseScriptVersions(raw: unknown): ScriptVersionsState {
  if (!raw || typeof raw !== "object") return emptyScriptVersions();
  const scriptsRaw = (raw as Record<string, unknown>)["scripts"];
  if (!scriptsRaw || typeof scriptsRaw !== "object" || Array.isArray(scriptsRaw))
    return emptyScriptVersions();
  const scripts: Record<string, ScriptVersion[]> = {};
  for (const [scriptId, list] of Object.entries(scriptsRaw as Record<string, unknown>)) {
    if (!scriptId || scriptId.length > 80 || !Array.isArray(list)) continue;
    const versions: ScriptVersion[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      const v = cleanVersion(item);
      if (!v || seen.has(v.text)) continue;
      seen.add(v.text);
      versions.push(v);
      if (versions.length >= MAX_VERSIONS_PER_SCRIPT) break;
    }
    versions.sort((a, b) => b.at.localeCompare(a.at));
    if (versions.length) scripts[scriptId] = versions;
  }
  return enforceCaps({ scripts });
}

function totalChars(state: ScriptVersionsState): number {
  let n = 0;
  for (const list of Object.values(state.scripts)) for (const v of list) n += v.text.length;
  return n;
}

/** Drop least-recently-versioned scripts, then oldest versions, to fit caps. */
export function enforceCaps(state: ScriptVersionsState): ScriptVersionsState {
  const entries = Object.entries(state.scripts)
    .map(([id, list]) => [id, list.slice(0, MAX_VERSIONS_PER_SCRIPT)] as const)
    .filter(([, list]) => list.length > 0)
    .sort((a, b) => b[1][0]!.at.localeCompare(a[1][0]!.at))
    .slice(0, MAX_SCRIPTS_TRACKED);
  const scripts: Record<string, ScriptVersion[]> = Object.fromEntries(entries);
  let total = totalChars({ scripts });
  while (total > MAX_TOTAL_VERSION_CHARS) {
    // Find and drop the single oldest version anywhere.
    let oldestId: string | null = null;
    let oldestAt = "";
    for (const [id, list] of Object.entries(scripts)) {
      const last = list[list.length - 1];
      if (last && (!oldestId || last.at < oldestAt)) {
        oldestId = id;
        oldestAt = last.at;
      }
    }
    if (!oldestId) break;
    const dropped = scripts[oldestId]!.pop()!;
    total -= dropped.text.length;
    if (!scripts[oldestId]!.length) delete scripts[oldestId];
  }
  return { scripts };
}

export function versionsFor(state: ScriptVersionsState, scriptId: string | null): ScriptVersion[] {
  if (!scriptId) return [];
  return state.scripts[scriptId] ?? [];
}

/**
 * Add a snapshot. Identical to the newest version (or empty) = no-op,
 * returning the same state reference so callers can skip the write.
 */
export function addVersion(
  state: ScriptVersionsState,
  scriptId: string,
  text: string,
  at: string,
  source: VersionSource,
  id: string,
): ScriptVersionsState {
  const clean = text.slice(0, MAX_VERSION_CHARS);
  if (!scriptId || !clean.trim()) return state;
  const existing = state.scripts[scriptId] ?? [];
  if (existing[0]?.text === clean) return state;
  const version: ScriptVersion = { id, at, text: clean, source };
  return enforceCaps({
    scripts: { ...state.scripts, [scriptId]: [version, ...existing] },
  });
}

export function deleteVersion(
  state: ScriptVersionsState,
  scriptId: string,
  versionId: string,
): ScriptVersionsState {
  const existing = state.scripts[scriptId];
  if (!existing?.some((v) => v.id === versionId)) return state;
  const next = existing.filter((v) => v.id !== versionId);
  const scripts = { ...state.scripts };
  if (next.length) scripts[scriptId] = next;
  else delete scripts[scriptId];
  return { scripts };
}

/**
 * Should the previous saved text be snapshotted before autosave overwrites
 * it? Material edits only, at most once per SNAPSHOT_MIN_INTERVAL_MS —
 * except a big deletion, which always snapshots (never lose a draft).
 */
export function shouldSnapshot(opts: {
  previousSaved: string | null;
  nextText: string;
  lastSnapshotAtMs: number | null;
  lastSnapshotText: string | null;
  nowMs: number;
}): boolean {
  const prev = opts.previousSaved;
  if (!prev || !prev.trim()) return false;
  if (prev === opts.nextText) return false;
  if (prev === opts.lastSnapshotText) return false;
  const bigDeletion =
    opts.nextText.length < prev.length * 0.5 && prev.length - opts.nextText.length > 50;
  if (bigDeletion) return true;
  const material =
    Math.abs(prev.length - opts.nextText.length) >= 20 ||
    changedWordCount(prev, opts.nextText) >= 3;
  if (!material) return false;
  if (
    opts.lastSnapshotAtMs != null &&
    opts.nowMs - opts.lastSnapshotAtMs < SNAPSHOT_MIN_INTERVAL_MS
  )
    return false;
  return true;
}

/** Restoring first snapshots the current editor text so restore is undoable. */
export function restorePlan(
  currentText: string,
  versionText: string,
): { snapshotCurrent: boolean; nextText: string } {
  return {
    snapshotCurrent: !!currentText.trim() && currentText !== versionText,
    nextText: versionText,
  };
}

/** Words added/removed between two texts (multiset difference, both sides). */
export function changedWordCount(a: string, b: string): number {
  const counts = new Map<string, number>();
  for (const w of a.toLowerCase().match(/\S+/g) ?? []) counts.set(w, (counts.get(w) ?? 0) + 1);
  let changed = 0;
  for (const w of b.toLowerCase().match(/\S+/g) ?? []) {
    const n = counts.get(w) ?? 0;
    if (n > 0) counts.set(w, n - 1);
    else changed++;
  }
  for (const n of counts.values()) changed += n;
  return changed;
}

export function wordCount(text: string): number {
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}

/** Signed char delta of a version versus the current editor text. */
export function charDelta(versionText: string, currentText: string): number {
  return versionText.length - currentText.length;
}

export function firstLinePreview(text: string, max = 90): string {
  const line = text.trim().split(/\n/)[0]?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export type DiffSegment = { type: "same" | "add" | "remove"; text: string };

const MAX_DIFF_WORDS = 2_000;

/**
 * Word-level diff (LCS) from `before` to `after`: "add" = in after only,
 * "remove" = in before only. Returns null when either side is too large
 * for a readable diff — callers fall back to counts.
 */
export function diffWords(before: string, after: string): DiffSegment[] | null {
  const a = before.split(/(\s+)/).filter((t) => t.length > 0);
  const b = after.split(/(\s+)/).filter((t) => t.length > 0);
  if (a.length > MAX_DIFF_WORDS * 2 || b.length > MAX_DIFF_WORDS * 2) return null;
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const raw: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  const push = (type: DiffSegment["type"], text: string) => {
    const last = raw[raw.length - 1];
    if (last && last.type === type) last.text += text;
    else raw.push({ type, text });
  };
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push("same", a[i]!);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      push("remove", a[i]!);
      i++;
    } else {
      push("add", b[j]!);
      j++;
    }
  }
  while (i < n) push("remove", a[i++]!);
  while (j < m) push("add", b[j++]!);
  return raw;
}
