/**
 * PostgREST caps every response at 1,000 rows by default, whatever
 * `.limit()` asks for — a `.limit(10000)` usage query silently undercounts
 * heavy users. Page through with `.range()` until a short page arrives.
 * The caller supplies a fresh query per page (builders are mutable) and
 * must order by a stable key (e.g. created_at, id) so pages can't overlap
 * or skip rows between requests.
 */
export const PAGE_SIZE = 1000;

/** Runaway guard only: 10M rows is far beyond any real account. */
const MAX_PAGES = 10_000;

export type PageResult<T> = { data: T[] | null; error: unknown };

export async function fetchAllPages<T>(
  makePage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize = PAGE_SIZE,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * pageSize;
    const { data, error } = await makePage(from, from + pageSize - 1);
    if (error) throw error;
    if (!data) throw new Error("Empty page while paging results.");
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
  throw new Error("Too many rows to page through.");
}
