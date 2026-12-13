/**
 * Splits the booking PDF into pages ourselves. The PDF library lays a long flowing document out again at every
 * page break, which made a busy shop's month take minutes (load test, 2026-12-14). Every block here has a fixed
 * height in "units" (one table row), so each page is laid out once and a year of bookings stays fast.
 */
export type Block<T> = {
  units: number;
  item: T;
  /** Start a new page here (unless the page is still empty). */
  newPage?: boolean;
  /** Units that must fit after this block on the same page, e.g. a heading keeps its table header and a row. */
  keepWithNext?: number;
  /** Put on top of the new page when this block starts one, e.g. "(continued)" heading + table header. */
  repeat?: Block<T>[];
};

export function paginate<T>(blocks: Block<T>[], pageUnits: number): T[][] {
  const pages: T[][] = [[]];
  let used = 0;
  for (const b of blocks) {
    const page = pages[pages.length - 1];
    const full = used + b.units + (b.keepWithNext ?? 0) > pageUnits;
    if (page.length > 0 && (b.newPage || full)) {
      pages.push([]);
      used = 0;
      if (!b.newPage) {
        for (const r of b.repeat ?? []) {
          pages[pages.length - 1].push(r.item);
          used += r.units;
        }
      }
    }
    pages[pages.length - 1].push(b.item);
    used += b.units;
  }
  return pages;
}
