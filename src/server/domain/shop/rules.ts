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
  | "acceptMode.set";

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
];

const ALLOWED: Record<ShopRole, readonly ShopAction[]> = {
  STAFF: ["shop.view", "block.manage", "booking.handle", "shop.closeForAWhile"],
  OWNER: OWNER_ACTIONS,
  ADMIN: [...OWNER_ACTIONS, "acceptMode.set"],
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
export const TRIAL_DAYS = 30;

export function trialEndsAt(approvedAt: Date): Date {
  return new Date(approvedAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
}

/** Vehicle registration number, normalized: "gj 06 ab-1234" → "GJ06AB1234". Null if it doesn't look valid. */
export function normalizeRegistration(input: string): string | null {
  const reg = input.toUpperCase().replace(/[\s.\-]/g, "");
  return /^[A-Z0-9]{6,11}$/.test(reg) && /\d/.test(reg) && /[A-Z]/.test(reg) ? reg : null;
}
