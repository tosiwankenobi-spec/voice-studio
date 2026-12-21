import { describe, expect, it } from "vitest";
import {
  addVersion,
  charDelta,
  deleteVersion,
  diffWords,
  emptyScriptVersions,
  firstLinePreview,
  MAX_SCRIPTS_TRACKED,
  MAX_TOTAL_VERSION_CHARS,
  MAX_VERSIONS_PER_SCRIPT,
  parseScriptVersions,
  restorePlan,
  shouldSnapshot,
  versionsFor,
  wordCount,
} from "./script-versions";

const at = (min: number) => new Date(Date.UTC(2026, 11, 21, 12, min)).toISOString();

describe("addVersion", () => {
  it("prepends newest first and dedupes identical newest text", () => {
    let s = emptyScriptVersions();
    s = addVersion(s, "a", "first draft", at(0), "autosave", "v1");
    s = addVersion(s, "a", "second draft", at(1), "autosave", "v2");
    expect(versionsFor(s, "a").map((v) => v.id)).toEqual(["v2", "v1"]);
    const same = addVersion(s, "a", "second draft", at(2), "autosave", "v3");
    expect(same).toBe(s);
    expect(addVersion(s, "a", "   ", at(2), "autosave", "v4")).toBe(s);
    expect(addVersion(s, "", "text", at(2), "autosave", "v5")).toBe(s);
  });

  it("caps versions per script, dropping oldest", () => {
    let s = emptyScriptVersions();
    for (let i = 0; i < MAX_VERSIONS_PER_SCRIPT + 5; i++)
      s = addVersion(s, "a", `draft ${i}`, at(i), "autosave", `v${i}`);
    const list = versionsFor(s, "a");
    expect(list).toHaveLength(MAX_VERSIONS_PER_SCRIPT);
    expect(list[0]!.text).toBe(`draft ${MAX_VERSIONS_PER_SCRIPT + 4}`);
  });

  it("caps tracked scripts, dropping least recently versioned", () => {
    let s = emptyScriptVersions();
    for (let i = 0; i < MAX_SCRIPTS_TRACKED + 3; i++)
      s = addVersion(s, `s${i}`, `text ${i}`, at(i), "autosave", `v${i}`);
    expect(Object.keys(s.scripts)).toHaveLength(MAX_SCRIPTS_TRACKED);
    expect(s.scripts["s0"]).toBeUndefined();
    expect(s.scripts[`s${MAX_SCRIPTS_TRACKED + 2}`]).toBeDefined();
  });

  it("enforces the total character budget", () => {
    let s = emptyScriptVersions();
    const big = "x".repeat(50_000);
    for (let i = 0; i < 20; i++)
      s = addVersion(s, `s${i}`, `${big}${i}`, at(i), "autosave", `v${i}`);
    const total = Object.values(s.scripts)
      .flat()
      .reduce((n, v) => n + v.text.length, 0);
    expect(total).toBeLessThanOrEqual(MAX_TOTAL_VERSION_CHARS);
  });
});

describe("parseScriptVersions", () => {
  it("is poison-proof", () => {
    expect(parseScriptVersions(null)).toEqual({ scripts: {} });
    expect(parseScriptVersions("junk")).toEqual({ scripts: {} });
    expect(parseScriptVersions({ scripts: [] })).toEqual({ scripts: {} });
    const parsed = parseScriptVersions({
      scripts: {
        a: [
          { id: "ok", at: at(1), text: "kept", source: "restore" },
          { id: "bad-date", at: "nope", text: "dropped" },
          { text: 42, at: at(2) },
          "junk",
          { id: "dupe", at: at(3), text: "kept" },
        ],
        b: "not-a-list",
      },
    });
    expect(versionsFor(parsed, "a")).toHaveLength(1);
    expect(versionsFor(parsed, "a")[0]!.source).toBe("restore");
    expect(parsed.scripts["b"]).toBeUndefined();
  });
});

describe("deleteVersion", () => {
  it("removes one version and cleans empty scripts", () => {
    let s = addVersion(emptyScriptVersions(), "a", "one", at(0), "autosave", "v1");
    s = deleteVersion(s, "a", "missing");
    expect(versionsFor(s, "a")).toHaveLength(1);
    s = deleteVersion(s, "a", "v1");
    expect(s.scripts["a"]).toBeUndefined();
  });
});

describe("shouldSnapshot", () => {
  const base = {
    previousSaved: "The quick brown fox jumps over the lazy dog near the river bank today at noon.",
    nextText:
      "The quick brown fox jumps over the lazy dog near the river bank tomorrow morning early.",
    lastSnapshotAtMs: null,
    lastSnapshotText: null,
    nowMs: 1_000_000,
  };
  it("snapshots material edits, not identical or trivial ones", () => {
    expect(shouldSnapshot(base)).toBe(true);
    expect(shouldSnapshot({ ...base, nextText: base.previousSaved })).toBe(false);
    expect(shouldSnapshot({ ...base, previousSaved: null })).toBe(false);
    expect(
      shouldSnapshot({ ...base, nextText: base.previousSaved.replace("today", "today!") }),
    ).toBe(false);
  });
  it("throttles to one snapshot per interval", () => {
    expect(shouldSnapshot({ ...base, lastSnapshotAtMs: base.nowMs - 5_000 })).toBe(false);
    expect(shouldSnapshot({ ...base, lastSnapshotAtMs: base.nowMs - 31_000 })).toBe(true);
    expect(shouldSnapshot({ ...base, lastSnapshotText: base.previousSaved })).toBe(false);
  });
  it("always snapshots a big deletion, even inside the interval", () => {
    expect(
      shouldSnapshot({
        ...base,
        nextText: "The quick brown fox.",
        lastSnapshotAtMs: base.nowMs - 1_000,
      }),
    ).toBe(true);
  });
});

describe("restorePlan", () => {
  it("snapshots current text unless it matches the version", () => {
    expect(restorePlan("current words", "old words")).toEqual({
      snapshotCurrent: true,
      nextText: "old words",
    });
    expect(restorePlan("old words", "old words").snapshotCurrent).toBe(false);
    expect(restorePlan("  ", "old words").snapshotCurrent).toBe(false);
  });
});

describe("diffWords and counts", () => {
  it("marks added and removed words", () => {
    const diff = diffWords("the quick fox", "the slow fox runs")!;
    const removed = diff.filter((d) => d.type === "remove").map((d) => d.text.trim());
    const added = diff.filter((d) => d.type === "add").map((d) => d.text.trim());
    expect(removed).toContain("quick");
    expect(added).toContain("slow");
    expect(added).toContain("runs");
    expect(
      diff
        .filter((d) => d.type === "same")
        .map((d) => d.text)
        .join(""),
    ).toContain("fox");
  });
  it("returns null for oversized diffs", () => {
    const big = Array.from({ length: 5_000 }, (_, i) => `w${i}`).join(" ");
    expect(diffWords(big, big)).toBeNull();
  });
  it("counts words, deltas and previews", () => {
    expect(wordCount(" one  two\nthree ")).toBe(3);
    expect(wordCount("")).toBe(0);
    expect(charDelta("12345", "12")).toBe(3);
    expect(charDelta("12", "12345")).toBe(-3);
    expect(firstLinePreview("Hello world\nsecond line")).toBe("Hello world");
    expect(firstLinePreview("x".repeat(200))).toHaveLength(90);
  });
});
