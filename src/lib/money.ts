/**
 * Money helpers. All amounts are stored and calculated as integer paise (₹1 = 100 paise).
 * Never use floating-point rupees in calculations.
 */

export type Paise = number;

const RUPEE_INPUT_RE = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/** Throws unless the value is a safe, non-negative whole number of paise. */
export function assertPaise(value: number): asserts value is Paise {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid paise amount: ${value}`);
  }
}

/**
 * Parse a rupee amount typed by a user ("150", "150.5", "1,500.75") into paise.
 * Parses the string directly so no floating-point rounding can occur. Returns null if invalid.
 */
export function parseRupeesToPaise(input: string): Paise | null {
  const cleaned = input.trim().replace(/,/g, "").replace(/^₹\s*/, "");
  const match = RUPEE_INPUT_RE.exec(cleaned);
  if (!match) return null;
  const rupees = Number(match[1]);
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return rupees * 100 + Number(fraction);
}

const groupFormatter = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/** Format paise for display with Indian digit grouping: `₹1,00,000` or `₹150.50`. */
export function formatPaise(paise: Paise): string {
  assertPaise(paise);
  const rupees = Math.trunc(paise / 100);
  const rest = paise % 100;
  const whole = `₹${groupFormatter.format(rupees)}`;
  return rest === 0 ? whole : `${whole}.${String(rest).padStart(2, "0")}`;
}

/** Paise → plain rupee string for a form field: 15000 → "150", 15050 → "150.50". */
export function paiseToRupeeInput(paise: Paise): string {
  assertPaise(paise);
  const rest = paise % 100;
  return rest === 0 ? String(paise / 100) : `${Math.trunc(paise / 100)}.${String(rest).padStart(2, "0")}`;
}
