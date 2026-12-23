import { describe, expect, it } from "vitest";
import {
  batchFileNames,
  buildZip,
  cancelQueue,
  chaptersText,
  checkBudget,
  crc32,
  estimateBatch,
  estimateItem,
  formatTimestamp,
  isQueueStoppingError,
  nextQueued,
  readBatchTimelineHandoff,
  requeue,
  restoreQueue,
  setStatus,
  splitBatchText,
  trimToPrefix,
  type BatchItem,
} from "./batch";

const stock = { kind: "stock", voice: "Kore", name: "Kore" } as const;
const premium = { kind: "premium", voiceId: "abc1234567", name: "Rachel" } as const;

function item(patch: Partial<BatchItem> = {}): BatchItem {
  return {
    id: patch.id ?? "1",
    title: "Chapter 1",
    text: "Hello world, this is a chapter.",
    voice: stock,
    included: true,
    status: "queued",
    ...patch,
  };
}

describe("splitBatchText", () => {
  it("splits on Chapter headings and keeps titles out of the spoken text", () => {
    const pieces = splitBatchText(
      "Chapter 1: The Start\nIt began quietly.\n\nChapter 2 — The Middle\nThen it got loud.\n\nChapter 3\nThe end.",
    );
    expect(pieces.map((p) => p.title)).toEqual([
      "Chapter 1: The Start",
      "Chapter 2 — The Middle",
      "Chapter 3",
    ]);
    expect(pieces[0]!.text).toBe("It began quietly.");
    expect(pieces[2]!.text).toBe("The end.");
  });

  it("splits on markdown headings and keeps a preamble as Introduction", () => {
    const pieces = splitBatchText(
      "Some intro words here.\n\n# One\nFirst body.\n\n# Two\nSecond body.",
    );
    expect(pieces.map((p) => p.title)).toEqual(["Introduction", "One", "Two"]);
  });

  it("does not treat prose mentioning a chapter as a heading", () => {
    const pieces = splitBatchText(
      "Chapter 1 was hard for her. She kept going anyway.\n\nLater that day, things changed.",
    );
    expect(pieces).toHaveLength(2); // blank-line sections, not a heading split
    expect(pieces[0]!.text).toContain("Chapter 1 was hard");
  });

  it("splits on --- separators in auto mode", () => {
    const pieces = splitBatchText("First script here.\n\n---\n\nSecond script here.");
    expect(pieces).toHaveLength(2);
    expect(pieces[1]!.text).toBe("Second script here.");
  });

  it("blank-line sections mode splits every section", () => {
    const pieces = splitBatchText("Para one.\n\nPara two.\n\nPara three.", "sections");
    expect(pieces).toHaveLength(3);
  });

  it("single block stays one item; empty text yields none", () => {
    expect(splitBatchText("Just one script.")).toHaveLength(1);
    expect(splitBatchText("   ")).toEqual([]);
  });
});

describe("estimates", () => {
  it("stock voice: 4 credits per 1,000 spoken chars, tags excluded", () => {
    const est = estimateItem(item({ text: `[whispers] ${"a".repeat(1500)} [pause]` }));
    expect(est.spokenChars).toBe(1500);
    expect(est.credits).toBe(6);
    expect(est.premiumChars).toBe(0);
    expect(est.problem).toBeNull();
  });

  it("premium/cloned voice: 12 credits per 1,000 and premium chars counted", () => {
    const est = estimateItem(item({ text: "b".repeat(2000), voice: premium }));
    expect(est.credits).toBe(24);
    expect(est.premiumChars).toBe(2000);
  });

  it("flags empty, tags-only and over-long chapters", () => {
    expect(estimateItem(item({ text: " " })).problem).toMatch(/Empty/);
    expect(estimateItem(item({ text: "[calm] [pause]" })).problem).toMatch(/Nothing to speak/);
    expect(estimateItem(item({ text: "x".repeat(50001) })).problem).toMatch(/Too long/);
  });

  it("batch totals skip excluded and done items", () => {
    const items = [
      item({ id: "1", text: "a".repeat(1000) }),
      item({ id: "2", text: "a".repeat(1000), included: false }),
      item({ id: "3", text: "a".repeat(1000), status: "done" }),
    ];
    const est = estimateBatch(items);
    expect(est.items).toBe(1);
    expect(est.credits).toBe(4);
  });
});

describe("budget check + trim", () => {
  const items = [1, 2, 3].map((n) => item({ id: String(n), text: "a".repeat(1000) })); // 4 credits each

  it("blocks when credits are short and reports the fitting prefix", () => {
    const check = checkBudget(items, 8, null);
    expect(check.fits).toBe(false);
    expect(check.reason).toMatch(/needs 12 credits and you have 8 left/);
    expect(check.fittingPrefix).toBe(2);
  });

  it("blocks on premium characters", () => {
    const prem = [item({ text: "a".repeat(3000), voice: premium })];
    const check = checkBudget(prem, 100, 2000);
    expect(check.fits).toBe(false);
    expect(check.reason).toMatch(/premium characters/);
  });

  it("trim unchecks beyond the prefix without deleting", () => {
    const trimmed = trimToPrefix(items, 2);
    expect(trimmed.map((i) => i.included)).toEqual([true, true, false]);
    expect(checkBudget(trimmed, 8, null).fits).toBe(true);
  });
});

describe("queue state", () => {
  const items = [item({ id: "1" }), item({ id: "2" }), item({ id: "3", included: false })];

  it("nextQueued respects inclusion and order", () => {
    expect(nextQueued(items)?.id).toBe("1");
    expect(nextQueued(setStatus(items, "1", "done"))?.id).toBe("2");
  });

  it("cancel stops queued only; done stays done", () => {
    const cancelled = cancelQueue(setStatus(items, "1", "done"));
    expect(cancelled.map((i) => i.status)).toEqual(["done", "cancelled", "cancelled"]);
  });

  it("retry re-queues failed/cancelled, optionally one item", () => {
    const failed = setStatus(items, "2", "failed", { error: "boom" });
    const retried = requeue(failed, "2");
    expect(retried[1]!.status).toBe("queued");
    expect(retried[1]!.error).toBeUndefined();
  });

  it("restore marks an interrupted generating item failed, never silently done", () => {
    const restored = restoreQueue(setStatus(items, "1", "generating"));
    expect(restored[0]!.status).toBe("failed");
    expect(restored[0]!.error).toMatch(/Interrupted/);
  });

  it("budget/auth errors stop the queue; provider hiccups don't", () => {
    expect(isQueueStoppingError("This needs 5 credits and you have 2 left")).toBe(true);
    expect(isQueueStoppingError("Premium voices are capped at 5,000 characters a month")).toBe(
      true,
    );
    expect(isQueueStoppingError("AI request failed (500): upstream")).toBe(false);
  });
});

describe("export naming + chapters", () => {
  it("numbered slug filenames with de-duplication", () => {
    expect(
      batchFileNames([
        { title: "Chapter 1: The Start!", ext: "mp3" },
        { title: "Chapter 1: The Start!", ext: "wav" },
        { title: "Épilogue", ext: "mp3" },
      ]),
    ).toEqual(["01-chapter-1-the-start.mp3", "02-chapter-1-the-start.wav", "03-epilogue.mp3"]);
  });

  it("chapters.txt carries cumulative timestamps incl. gap", () => {
    const text = chaptersText(
      [
        { title: "One", seconds: 65 },
        { title: "Two", seconds: 3600 },
        { title: "Three", seconds: 10 },
      ],
      1,
    );
    expect(text).toBe("0:00 01 One\n1:06 02 Two\n1:01:07 03 Three\n");
    expect(formatTimestamp(0)).toBe("0:00");
  });
});

describe("zip writer", () => {
  it("produces a parseable store-only zip", () => {
    const zip = buildZip([
      { name: "01-one.mp3", data: new TextEncoder().encode("hello") },
      { name: "chapters.txt", data: new TextEncoder().encode("0:00 01 One\n") },
    ]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50); // local header
    // End-of-central-directory is the last 22 bytes, 2 entries.
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const centralAt = view.getUint32(end + 16, true);
    expect(view.getUint32(centralAt, true)).toBe(0x02014b50);
    expect(crc32(new TextEncoder().encode("hello"))).toBe(0x3610a686);
    expect(new TextDecoder().decode(zip)).toContain("01-one.mp3");
  });
});

describe("timeline handoff validation", () => {
  it("accepts own paths, rejects foreign or junk payloads", () => {
    const good = JSON.stringify([
      { title: "Ch 1", path: "user-1/abc.mp3", seconds: 42, text: "hi" },
    ]);
    expect(readBatchTimelineHandoff(good, "user-1")).toHaveLength(1);
    const foreign = JSON.stringify([{ title: "Ch 1", path: "other/abc.mp3", seconds: 42 }]);
    expect(readBatchTimelineHandoff(foreign, "user-1")).toBeNull();
    expect(readBatchTimelineHandoff("not json", "user-1")).toBeNull();
    expect(readBatchTimelineHandoff(null, "user-1")).toBeNull();
  });
});
