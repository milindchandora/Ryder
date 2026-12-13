import { describe, expect, it } from "vitest";
import { paginate, type Block } from "@/server/export/paginate";

const row = (n: number, repeat?: Block<string>[]): Block<string> => ({ units: 1, item: `r${n}`, repeat });

describe("PDF pagination", () => {
  it("fills pages up to the limit", () => {
    const pages = paginate([1, 2, 3, 4, 5].map((n) => row(n)), 2);
    expect(pages).toEqual([["r1", "r2"], ["r3", "r4"], ["r5"]]);
  });

  it("repeats the heading and table header on a continued page", () => {
    const repeat = [{ units: 1, item: "head (cont.)" }, { units: 1, item: "th" }];
    const pages = paginate([{ units: 1, item: "head" }, { units: 1, item: "th" }, row(1, repeat), row(2, repeat), row(3, repeat)], 4);
    expect(pages).toEqual([["head", "th", "r1", "r2"], ["head (cont.)", "th", "r3"]]);
  });

  it("keeps a heading with what must follow it", () => {
    const pages = paginate([row(1), row(2), { units: 1, item: "head", keepWithNext: 2 }, { units: 1, item: "th" }, row(3)], 4);
    expect(pages).toEqual([["r1", "r2"], ["head", "th", "r3"]]);
  });

  it("starts a part on a new page without repeating anything", () => {
    const pages = paginate([row(1), { units: 1, item: "part", newPage: true, repeat: [{ units: 1, item: "x" }] }], 10);
    expect(pages).toEqual([["r1"], ["part"]]);
  });

  it("never leaves an empty page", () => {
    expect(paginate([{ units: 1, item: "part", newPage: true }], 5)).toEqual([["part"]]);
    expect(paginate([], 5)).toEqual([[]]);
  });

  it("never puts more units on a page than allowed", () => {
    const repeat = [{ units: 2, item: "head" }, { units: 1, item: "th" }];
    const blocks: Block<string>[] = Array.from({ length: 500 }, (_, i) => row(i, repeat));
    const units = new Map<string, number>([["head", 2], ["th", 1]]);
    for (const page of paginate(blocks, 30)) {
      expect(page.reduce((n, item) => n + (units.get(item) ?? 1), 0)).toBeLessThanOrEqual(30);
    }
  });
});
