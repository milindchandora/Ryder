import { describe, expect, it } from "vitest";
import { uuidPrefixRange } from "@/server/admin/queries";

describe("booking number search", () => {
  it("turns a booking number into the range of ids that start with it", () => {
    expect(uuidPrefixRange("B6B269A3")).toEqual({
      lo: "b6b269a3-0000-0000-0000-000000000000",
      hi: "b6b269a3-ffff-ffff-ffff-ffffffffffff",
    });
    expect(uuidPrefixRange("b6b269a3-61")).toEqual({
      lo: "b6b269a3-6100-0000-0000-000000000000",
      hi: "b6b269a3-61ff-ffff-ffff-ffffffffffff",
    });
  });

  it("ignores text that can't be a booking number", () => {
    expect(uuidPrefixRange("b6b")).toBeNull();
    expect(uuidPrefixRange("Ramesh")).toBeNull();
    expect(uuidPrefixRange("9876543210")).not.toBeNull(); // digits are hex too; the phone search runs alongside
  });
});
