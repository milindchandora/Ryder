import { describe, expect, it } from "vitest";
import { cleanDepositDocument, describeDeposit, DEFAULT_DEPOSIT_DOCUMENT } from "@/server/domain/pricing/deposit";

describe("security deposit: money or a document (D-42)", () => {
  it("describes each choice for customers", () => {
    expect(describeDeposit({ depositKind: "MONEY", securityDepositPaise: 100000, depositDocument: null })).toBe("₹1,000 (returned)");
    expect(describeDeposit({ depositKind: "MONEY", securityDepositPaise: 0, depositDocument: null })).toBe("No deposit");
    expect(describeDeposit({ depositKind: "DOCUMENT", securityDepositPaise: 0, depositDocument: "Original Aadhaar" })).toBe("Original Aadhaar (returned)");
    expect(describeDeposit({ depositKind: "DOCUMENT", securityDepositPaise: 0, depositDocument: null })).toBe(`${DEFAULT_DEPOSIT_DOCUMENT} (returned)`);
  });

  it("checks the document description", () => {
    expect(cleanDepositDocument("  Original   college ID ")).toBe("Original college ID");
    expect(cleanDepositDocument("")).toHaveProperty("error");
    expect(cleanDepositDocument("x".repeat(81))).toHaveProperty("error");
  });
});
