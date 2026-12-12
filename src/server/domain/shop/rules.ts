/**
 * Shop rules: who may do what (RYDER_INSTRUCTIONS.md §6) and what each shop state allows (§7, §11).
 * Pure — no database or framework code.
 */
import type { BusinessStatus, MemberRole } from "@/server/db/schema";

export type ShopRole = MemberRole | "ADMIN";

export type ShopAction =
  | "shop.view" // see the dashboard, vehicles list, calendar
  | "block.manage" // create/remove blocks (offline bookings, maintenance)
  | "booking.handle" // accept/decline requests, mark pickup and return
  | "shop.closeForAWhile" // D-41: stop new bookings for a few hours, reopen
  | "shop.editProfile" // profile and opening hours
  | "vehicle.edit" // add/edit vehicles, hourly and 24-hour prices, photos
  | "fee.edit" // shop default + per-vehicle reservation fee
  | "lateCharge.edit"
  | "staff.manage"
  | "acceptMode.set"
  | "subscription.manage" // see the plan, pay for a month (D-48)
  | "export.pdf" // download the booking PDF (§12, D-23)
  | "stats.view"; // basic stats: money, bookings, busy % per vehicle (§14)

const OWNER_ACTIONS: ShopAction[] = [
  "shop.view",
  "block.manage",
  "booking.handle",
  "shop.closeForAWhile",
  "shop.editProfile",
  "vehicle.edit",
  "fee.edit",
  "lateCharge.edit",
  "staff.manage",
  "acceptMode.set", // D-47: owners choose automatic or manual themselves
  "subscription.manage",
  "export.pdf",
  "stats.view", // shows money, so owners and admins only, like the PDF
];

const ALLOWED: Record<ShopRole, readonly ShopAction[]> = {
  STAFF: ["shop.view", "block.manage", "booking.handle", "shop.closeForAWhile"],
  OWNER: OWNER_ACTIONS,
  ADMIN: OWNER_ACTIONS,
};

export function can(role: ShopRole, action: ShopAction): boolean {
  return ALLOWED[role].includes(action);
}

/**
 * States in which a shop's setup (profile, vehicles, staff, fees) can be changed.
 * A pending shop can prepare its listing before approval.
 * LOCKED / SUSPENDED / REJECTED shops are read-only (LOCKED keeps Subscribe + PDF export, Phase 6–7).
 */
const EDITABLE: readonly BusinessStatus[] = ["PENDING_APPROVAL", "TRIAL", "ACTIVE", "GRACE"];

export function isShopEditable(status: BusinessStatus): boolean {
  return EDITABLE.includes(status);
}

/** States in which the shop can pay for its plan: after approval, including LOCKED (§11: subscribing restores it). */
const CAN_SUBSCRIBE: readonly BusinessStatus[] = ["TRIAL", "ACTIVE", "GRACE", "LOCKED"];

/** A locked or suspended shop still finishes rentals already out (the vehicle must be marked returned). */
const FINISHING: readonly BusinessStatus[] = ["LOCKED", "SUSPENDED"];

/** Whether `action` is possible in this shop state (who may do it is `can`). */

export function actionAllowedInState(status: BusinessStatus, action: ShopAction): boolean {
  if (action === "shop.view" || action === "export.pdf") return true; // D-22: past records, in every state
  // D-55: the Bookings page stays open so returns can be marked. Its waiting and confirmed bookings are cancelled,
  // and accept/pickup refuse a shop that can't take bookings (shop-actions.ts), so only returns are left.
  if (action === "booking.handle" && FINISHING.includes(status)) return true;
  if (action === "subscription.manage") return CAN_SUBSCRIBE.includes(status);
  return isShopEditable(status);
}

/** D-20, D-22, D-55: what a locked or suspended shop still opens: Subscribe (locked only), the booking PDF, and Bookings to finish rentals already out. */
export function openWhenClosed(action: ShopAction): boolean {
  return action === "subscription.manage" || action === "export.pdf" || action === "booking.handle";
}

/**
 * D-20: a LOCKED shop's dashboard is closed except "Subscribe" and PDF export. Owners and staff are
 * sent to the subscription page; RYDER admins still see everything.
 */
export function dashboardClosed(status: BusinessStatus, role: ShopRole): boolean {
  return (status === "LOCKED" || status === "SUSPENDED") && role !== "ADMIN";
}

export const SHOP_NOT_EDITABLE = "This shop can't be changed in its current state.";

export const STATUS_LABEL: Record<BusinessStatus, string> = {
  PENDING_APPROVAL: "Waiting for approval",
  TRIAL: "Free trial",
  ACTIVE: "Active",
  GRACE: "Payment due",
  LOCKED: "Locked",
  SUSPENDED: "Suspended",
  REJECTED: "Not approved",
};

/** D-19: the free trial starts when admin approves the shop. */
/** Vehicle registration number, normalized: "gj 06 ab-1234" → "GJ06AB1234". Null if it doesn't look valid. */
export function normalizeRegistration(input: string): string | null {
  const reg = input.toUpperCase().replace(/[\s.\-]/g, "");
  return /^[A-Z0-9]{6,11}$/.test(reg) && /\d/.test(reg) && /[A-Z]/.test(reg) ? reg : null;
}

/** At most this many vehicles of the same model can be added in one go. */
export const MAX_VEHICLES_AT_ONCE = 20;

/**
 * Several registration numbers pasted at once (one per line, or separated by commas) to add many vehicles of
 * the same model. Spaces inside a number are allowed ("GJ 06 AB 1234").
 */
export function parseRegistrationList(text: string): { ok: true; registrations: string[] } | { ok: false; error: string } {
  const parts = text.split(/[\n,;]+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return { ok: false, error: "Enter the registration number." };
  if (parts.length > MAX_VEHICLES_AT_ONCE) return { ok: false, error: `Add up to ${MAX_VEHICLES_AT_ONCE} vehicles at a time.` };
  const registrations: string[] = [];
  for (const p of parts) {
    const reg = normalizeRegistration(p);
    if (!reg) return { ok: false, error: `“${p}” isn't a valid registration number (e.g. GJ06AB1234).` };
    if (registrations.includes(reg)) return { ok: false, error: `${reg} is in the list twice.` };
    registrations.push(reg);
  }
  return { ok: true, registrations };
}
