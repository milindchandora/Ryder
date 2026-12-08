import { describe, expect, it } from "vitest";
import { formatPaise, parseRupeesToPaise } from "@/lib/money";
import { formatPhone, maskPhone, normalizeIndianMobile } from "@/lib/phone";

describe("money", () => {
  it("parses rupee input into paise without float errors", () => {
    expect(parseRupeesToPaise("150")).toBe(15000);
    expect(parseRupeesToPaise("150.5")).toBe(15050);
    expect(parseRupeesToPaise("0.29")).toBe(29); // 0.29 * 100 = 28.999… in floats
    expect(parseRupeesToPaise("₹1,500.75")).toBe(150075);
  });

  it("rejects invalid amounts", () => {
    for (const bad of ["", "-5", "1.234", "abc", "1e5"]) {
      expect(parseRupeesToPaise(bad)).toBeNull();
    }
  });

  it("formats with Indian digit grouping", () => {
    expect(formatPaise(10000)).toBe("₹100");
    expect(formatPaise(15050)).toBe("₹150.50");
    expect(formatPaise(10000000)).toBe("₹1,00,000");
    expect(formatPaise(5)).toBe("₹0.05");
  });

  it("refuses non-integer or negative paise", () => {
    expect(() => formatPaise(1.5)).toThrow();
    expect(() => formatPaise(-100)).toThrow();
  });
});

describe("phone", () => {
  it("normalizes common Indian mobile formats", () => {
    for (const input of ["9876543210", "09876543210", "+91 98765 43210", "91-9876543210"]) {
      expect(normalizeIndianMobile(input)).toBe("+919876543210");
    }
  });

  it("rejects non-mobile numbers", () => {
    for (const bad of ["12345", "5876543210", "+1 9876543210", "98765432101"]) {
      expect(normalizeIndianMobile(bad)).toBeNull();
    }
  });

  it("formats and masks", () => {
    expect(formatPhone("+919876543210")).toBe("+91 98765 43210");
    expect(maskPhone("+919876543210")).toBe("+91 ******3210");
  });
});
