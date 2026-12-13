import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as fontkit from "fontkit";
import { parseExportRange } from "@/server/export/bookings";
import { withoutLayoutTables } from "@/server/export/pdf";

describe("booking PDF range (D-59)", () => {
  it("allows up to 3 months (92 days)", () => {
    expect(parseExportRange("2026-07-01", "2026-09-30").ok).toBe(true); // 92 days
    expect(parseExportRange("2026-10-01", "2026-12-31").ok).toBe(true); // 92 days
    expect(parseExportRange("2026-07-01", "2026-10-01")).toEqual({ ok: false, error: "Choose at most 3 months (92 days) at a time." });
  });
});

describe("PDF font without layout tables", () => {
  for (const file of ["NotoSans-Regular.ttf", "NotoSans-Bold.ttf"]) {
    it(`${file} keeps every glyph and width, drops shaping`, () => {
      const original = readFileSync(`src/server/export/fonts/${file}`);
      const plain = fontkit.create(withoutLayoutTables(original));
      const full = fontkit.create(original);
      expect(plain.directory.tables.GSUB).toBeUndefined();
      expect(plain.directory.tables.GPOS).toBeUndefined();
      expect(plain.numGlyphs).toBe(full.numGlyphs);
      for (const ch of ["₹", "A", "z", "0", "–", "·", "…", "÷"]) {
        const cp = ch.codePointAt(0)!;
        expect(plain.hasGlyphForCodePoint(cp)).toBe(true);
        expect(plain.glyphForCodePoint(cp).advanceWidth).toBe(full.glyphForCodePoint(cp).advanceWidth);
      }
    });
  }
});
