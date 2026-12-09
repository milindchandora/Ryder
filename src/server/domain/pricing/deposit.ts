/**
 * Security deposit (D-42): each vehicle's owner chooses MONEY (any amount, 0 = no deposit) or a DOCUMENT
 * the customer leaves at the shop (e.g. "Original Aadhaar or college ID"). Collected and returned at the shop.
 * Pure: no database or framework code.
 */
import { formatPaise } from "@/lib/money";

export const DEPOSIT_KINDS = ["MONEY", "DOCUMENT"] as const;
export type DepositKind = (typeof DEPOSIT_KINDS)[number];

export type Deposit = { depositKind: DepositKind; securityDepositPaise: number; depositDocument: string | null };

export const DEFAULT_DEPOSIT_DOCUMENT = "Any one original ID (Aadhaar, college ID or driving licence)";
const DOCUMENT_MAX = 80;

/** Customer-facing text, e.g. "₹1,000 (returned)", "Original Aadhaar (returned)", "No deposit". */
export function describeDeposit(d: Deposit): string {
  if (d.depositKind === "DOCUMENT") return `${d.depositDocument ?? DEFAULT_DEPOSIT_DOCUMENT} (returned)`;
  return d.securityDepositPaise > 0 ? `${formatPaise(d.securityDepositPaise)} (returned)` : "No deposit";
}

/** Validates what the owner typed. Returns an error message, or the cleaned document text. */
export function cleanDepositDocument(text: string): string | { error: string } {
  const clean = text.trim().replace(/\s+/g, " ");
  if (clean.length < 3) return { error: "Say which document the customer leaves at the shop, e.g. Original Aadhaar." };
  if (clean.length > DOCUMENT_MAX) return { error: `Keep the document description under ${DOCUMENT_MAX} characters.` };
  return clean;
}
