import { describe, expect, it, vi } from "vitest";
import { fetchAllPages, PAGE_SIZE } from "./paginate";

/** Simulates PostgREST: never returns more than 1,000 rows per request. */
function cappedSource(total: number) {
  const all = Array.from({ length: total }, (_, i) => i);
  const calls: [number, number][] = [];
  const makePage = vi.fn(async (from: number, to: number) => {
    calls.push([from, to]);
    return { data: all.slice(from, Math.min(to + 1, from + PAGE_SIZE)), error: null };
  });
  return { makePage, calls };
}

describe("fetchAllPages", () => {
  it("counts a heavy user fully past the 1,000-row cap", async () => {
    const { makePage, calls } = cappedSource(2_537);
    const rows = await fetchAllPages(makePage);
    expect(rows).toHaveLength(2_537);
    expect(rows[2_536]).toBe(2_536);
    expect(calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("stops after one short page", async () => {
    const { makePage, calls } = cappedSource(3);
    expect(await fetchAllPages(makePage)).toEqual([0, 1, 2]);
    expect(calls).toHaveLength(1);
  });

  it("handles an exact page multiple with one empty final page", async () => {
    const { makePage, calls } = cappedSource(2_000);
    expect(await fetchAllPages(makePage)).toHaveLength(2_000);
    expect(calls).toHaveLength(3);
  });

  it("handles zero rows", async () => {
    const { makePage } = cappedSource(0);
    expect(await fetchAllPages(makePage)).toEqual([]);
  });

  it("throws on a page error instead of returning a partial count", async () => {
    const boom = new Error("db down");
    let page = 0;
    await expect(
      fetchAllPages(async () =>
        page++ === 0
          ? { data: Array.from({ length: PAGE_SIZE }, (_, i) => i), error: null }
          : { data: null, error: boom },
      ),
    ).rejects.toBe(boom);
  });
});
