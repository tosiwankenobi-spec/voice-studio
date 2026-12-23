import { describe, expect, it } from "vitest";
import {
  byKind,
  dailySeries,
  forecast,
  kindLabel,
  previewsToday,
  recentActivity,
  totalCredits,
  usageCsv,
} from "./usage-insights";
import type { UsageRow } from "./costs";

const row = (kind: string, units: number, created_at: string): UsageRow => ({
  kind,
  units,
  created_at,
});

// Local-time timestamps so day bucketing is timezone-stable in tests.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();

describe("kind naming", () => {
  it("maps known kinds to friendly labels, unknown as-is", () => {
    expect(kindLabel("tts")).toBe("Stock voice speech");
    expect(kindLabel("agent_help")).toBe("Vera help");
    expect(kindLabel("voice_changer")).toBe("Voice changer");
    expect(kindLabel("some_future_kind")).toBe("some_future_kind");
  });
});

describe("byKind aggregation", () => {
  const rows = [
    row("tts", 500, at(2026, 12, 21)), // 2 credits
    row("tts", 2500, at(2026, 12, 21)), // 10 credits
    row("cloned_tts", 1000, at(2026, 12, 20)), // 12 credits
    row("agent_help", 5, at(2026, 12, 21)), // free
    row("translation", 83, at(2026, 12, 21)), // 1 credit
  ];
  it("sums to the headline total with counts and percentages", () => {
    const kinds = byKind(rows);
    expect(totalCredits(rows)).toBe(25);
    expect(kinds.reduce((s, k) => s + k.credits, 0)).toBe(25);
    const tts = kinds.find((k) => k.kind === "tts")!;
    expect(tts).toMatchObject({ count: 2, units: 3000, credits: 12, pct: 48 });
    const help = kinds.find((k) => k.kind === "agent_help")!;
    expect(help.credits).toBe(0);
    expect(help.pct).toBe(0);
    expect(kinds[0]!.kind).toBe("tts"); // biggest first
  });
  it("empty rows give an empty breakdown, no NaN percentages", () => {
    expect(byKind([])).toEqual([]);
    expect(byKind([row("agent_help", 1, at(2026, 12, 1))])[0]!.pct).toBe(0);
  });
});

describe("dailySeries", () => {
  it("includes zero days, cumulative and pace, marks future days", () => {
    const now = new Date(2026, 11, 21, 12); // Dec 21
    const rows = [row("tts", 2000, at(2026, 12, 1)), row("claude", 1, at(2026, 12, 21))];
    const days = dailySeries(rows, 2000, now);
    expect(days).toHaveLength(31);
    expect(days[0]!).toMatchObject({ day: 1, credits: 8, cumulative: 8, future: false });
    expect(days[1]!.credits).toBe(0);
    expect(days[20]!).toMatchObject({ day: 21, credits: 2, cumulative: 10 });
    expect(days[30]!.future).toBe(true);
    expect(days[30]!.pace).toBe(2000);
    expect(days[20]!.pace).toBeCloseTo((2000 * 21) / 31);
  });
  it("ignores rows from other months", () => {
    const now = new Date(2026, 11, 21, 12);
    const days = dailySeries([row("tts", 9000, at(2026, 11, 30))], 2000, now);
    expect(days.every((d) => d.credits === 0)).toBe(true);
  });
});

describe("forecast", () => {
  it("Jeff's shape: 67 used on Dec 21 of 2,000 won't run out", () => {
    const f = forecast(67, 2000, new Date(2026, 11, 21, 12));
    expect(f.daysElapsed).toBe(21);
    expect(f.daysLeft).toBe(10);
    expect(f.burnPerDay).toBeCloseTo(67 / 21);
    expect(f.projected).toBe(99);
    expect(f.runsOutDay).toBeNull();
    expect(f.early).toBe(false);
  });
  it("day 1 is flagged early and still computes", () => {
    const f = forecast(10, 2000, new Date(2026, 11, 1, 9));
    expect(f.early).toBe(true);
    expect(f.projected).toBe(310);
    expect(f.runsOutDay).toBeNull();
  });
  it("zero use projects zero and never runs out", () => {
    const f = forecast(0, 2000, new Date(2026, 11, 15));
    expect(f).toMatchObject({ burnPerDay: 0, projected: 0, runsOutDay: null });
  });
  it("over pace names the run-out day", () => {
    const f = forecast(1500, 2000, new Date(2026, 11, 10, 12));
    expect(f.projected).toBe(4650);
    expect(f.runsOutDay).toBe(14); // ceil(2000 / 150)
  });
  it("already at the allowance runs out today", () => {
    const f = forecast(2000, 2000, new Date(2026, 11, 20));
    expect(f.runsOutDay).toBe(20);
  });
});

describe("previewsToday + recentActivity", () => {
  const now = new Date(2026, 11, 21, 18);
  const rows = [
    row("tts_preview", 100, at(2026, 12, 21, 9)),
    row("elevenlabs_preview", 100, at(2026, 12, 21, 10)),
    row("tts_preview", 100, at(2026, 12, 20, 10)),
    row("tts", 500, at(2026, 12, 21, 11)),
  ];
  it("counts only today's free previews", () => {
    expect(previewsToday(rows, now)).toBe(2);
  });
  it("recent is newest first, labelled, capped, content-free", () => {
    const recent = recentActivity(rows, 2);
    expect(recent).toHaveLength(2);
    expect(recent[0]!).toMatchObject({ kind: "tts", label: "Stock voice speech", credits: 2 });
    expect(recent[1]!.kind).toBe("elevenlabs_preview");
    expect(Object.keys(recent[0]!)).not.toContain("text");
  });
});

describe("usageCsv", () => {
  it("statement format with premium equivalents, oldest first", () => {
    const csv = usageCsv([
      row("voice_changer", 60, at(2026, 12, 21)),
      row("tts", 500, at(2026, 12, 20)),
      row("cloned_tts", 1000, at(2026, 12, 21)),
    ]);
    const lines = csv.trim().split("\n");
    expect(lines[0]!).toBe("date,kind,label,units,unit,credits,premium_chars");
    expect(lines[1]!).toContain("tts,Stock voice speech,500,characters,2,0");
    expect(lines[2]!).toContain("voice_changer,Voice changer,60,seconds,20,1000");
    expect(lines[3]!).toContain("cloned_tts,Your-voice speech,1000,characters,12,1000");
  });
  it("empty export is just the header", () => {
    expect(usageCsv([])).toBe("date,kind,label,units,unit,credits,premium_chars\n");
  });
});
