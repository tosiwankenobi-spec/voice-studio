import { creditsFor, elevenLabsCharEquivalent, PRICES, type UsageRow } from "./costs";
import type { UsageKind } from "./usage";

/**
 * Usage Insights: pure aggregation over the existing usage_events ledger
 * (kind, units, created_at only — no script text is ever stored there).
 * Credits are recomputed with costs.ts creditsFor, exactly as the ledger
 * charged them, so every breakdown sums to the headline total.
 */

/** Friendly name from costs.ts; unknown kinds are shown as recorded. */
export function kindLabel(kind: string): string {
  return PRICES[kind as UsageKind]?.label ?? kind;
}

export function kindUnit(kind: string): string {
  return PRICES[kind as UsageKind]?.unit ?? "units";
}

export type KindTotal = {
  kind: string;
  label: string;
  unit: string;
  count: number;
  units: number;
  credits: number;
  /** Share of total credits, 0–100. 0 when nothing was charged. */
  pct: number;
};

/** Credits by kind/studio, biggest first; free kinds (0 credits) included. */
export function byKind(rows: readonly UsageRow[]): KindTotal[] {
  const map = new Map<string, KindTotal>();
  let total = 0;
  for (const r of rows) {
    const credits = creditsFor(r.kind, r.units);
    total += credits;
    const k =
      map.get(r.kind) ??
      ({
        kind: r.kind,
        label: kindLabel(r.kind),
        unit: kindUnit(r.kind),
        count: 0,
        units: 0,
        credits: 0,
        pct: 0,
      } satisfies KindTotal);
    k.count += 1;
    k.units += r.units;
    k.credits += credits;
    map.set(r.kind, k);
  }
  const list = [...map.values()].sort(
    (a, b) => b.credits - a.credits || b.count - a.count || a.label.localeCompare(b.label),
  );
  for (const k of list) k.pct = total > 0 ? (k.credits / total) * 100 : 0;
  return list;
}

export function totalCredits(rows: readonly UsageRow[]): number {
  return rows.reduce((sum, r) => sum + creditsFor(r.kind, r.units), 0);
}

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export type DayPoint = {
  /** Day of month, 1-based. */
  day: number;
  date: string;
  credits: number;
  cumulative: number;
  /** Even-pace allowance for this point in the month. */
  pace: number;
  /** True for days after today (pace only, no bar yet). */
  future: boolean;
};

/**
 * Every day of the current month, zero days included. Future days carry
 * pace only so the cumulative-vs-pace chart can show the full runway.
 */
export function dailySeries(
  rows: readonly UsageRow[],
  allowance: number,
  now = new Date(),
): DayPoint[] {
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const perDay = new Array<number>(daysInMonth).fill(0);
  for (const r of rows) {
    const d = new Date(r.created_at);
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
      perDay[d.getDate() - 1] = (perDay[d.getDate() - 1] ?? 0) + creditsFor(r.kind, r.units);
    }
  }
  let cumulative = 0;
  return perDay.map((credits, i) => {
    cumulative += credits;
    const date = new Date(now.getFullYear(), now.getMonth(), i + 1);
    return {
      day: i + 1,
      date: dayKey(date),
      credits,
      cumulative,
      pace: (allowance * (i + 1)) / daysInMonth,
      future: i + 1 > now.getDate(),
    };
  });
}

export type Forecast = {
  /** Credits per elapsed day, today counted as a full day (stated in UI). */
  burnPerDay: number;
  /** Projected month-end total at the current pace, rounded. */
  projected: number;
  daysElapsed: number;
  daysInMonth: number;
  daysLeft: number;
  /** Day of month the allowance runs out at this pace, or null if it won't. */
  runsOutDay: number | null;
  /** True on day 1–2, when the pace is mostly noise. */
  early: boolean;
};

/**
 * Straight-line forecast: burn = used ÷ elapsed days (today included),
 * projected = burn × days in month. Deliberately simple and labelled as
 * such — no fake precision.
 */
export function forecast(used: number, allowance: number, now = new Date()): Forecast {
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysElapsed = now.getDate();
  const burnPerDay = daysElapsed > 0 ? used / daysElapsed : 0;
  const projected = Math.round(burnPerDay * daysInMonth);
  let runsOutDay: number | null = null;
  if (used >= allowance && allowance > 0) {
    runsOutDay = daysElapsed;
  } else if (burnPerDay > 0 && projected > allowance) {
    runsOutDay = Math.min(daysInMonth, Math.ceil(allowance / burnPerDay));
  }
  return {
    burnPerDay,
    projected,
    daysElapsed,
    daysInMonth,
    daysLeft: daysInMonth - daysElapsed,
    runsOutDay,
    early: daysElapsed <= 2,
  };
}

/** Free previews used today (local time), both stock and premium. */
export function previewsToday(rows: readonly UsageRow[], now = new Date()): number {
  const today = dayKey(now);
  return rows.filter(
    (r) =>
      (r.kind === "tts_preview" || r.kind === "elevenlabs_preview") &&
      dayKey(new Date(r.created_at)) === today,
  ).length;
}

export type RecentItem = {
  kind: string;
  label: string;
  units: number;
  unit: string;
  credits: number;
  created_at: string;
};

/** Latest activity, newest first. Kind + credits + time only — no content. */
export function recentActivity(rows: readonly UsageRow[], limit = 20): RecentItem[] {
  return [...rows]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, limit)
    .map((r) => ({
      kind: r.kind,
      label: kindLabel(r.kind),
      units: r.units,
      unit: kindUnit(r.kind),
      credits: creditsFor(r.kind, r.units),
      created_at: r.created_at,
    }));
}

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * CSV of the user's own usage rows: when, what, how much, what it cost,
 * and premium-character equivalents. Oldest first, like a statement.
 */
export function usageCsv(rows: readonly UsageRow[]): string {
  const lines = ["date,kind,label,units,unit,credits,premium_chars"];
  const sorted = [...rows].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const r of sorted) {
    lines.push(
      [
        r.created_at,
        r.kind,
        kindLabel(r.kind),
        r.units,
        kindUnit(r.kind),
        creditsFor(r.kind, r.units),
        elevenLabsCharEquivalent(r.kind, r.units),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}
