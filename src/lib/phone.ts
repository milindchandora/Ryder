/** Indian mobile number helpers. Phones are stored in E.164 form: `+91XXXXXXXXXX`. */

export type E164Phone = string;

const INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;

/**
 * Accepts "9876543210", "09876543210", "+91 98765 43210", "91-9876543210".
 * Returns `+919876543210`, or null if it isn't a valid Indian mobile number.
 */
export function normalizeIndianMobile(input: string): E164Phone | null {
  let digits = input.replace(/[\s\-()]/g, "");
  if (digits.startsWith("+91")) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return INDIAN_MOBILE_RE.test(digits) ? `+91${digits}` : null;
}

/** `+919876543210` → `+91 98765 43210` */
export function formatPhone(phone: E164Phone): string {
  const local = phone.slice(3);
  return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
}

/** `+919876543210` → `+91 ******3210`, for places that shouldn't show the full number. */
export function maskPhone(phone: E164Phone): string {
  return `+91 ******${phone.slice(-4)}`;
}
