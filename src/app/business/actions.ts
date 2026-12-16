"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { authorizeShop, getCurrentUser } from "@/server/auth/dal";
import type { FormState } from "@/components/action-form";
import type { ShopAction } from "@/server/domain/shop/rules";
import { WEEKDAYS } from "@/server/domain/shop/opening-hours";
import {
  registerShop,
  setDefaultReservationFee,
  setLateCharge,
  setOpeningHours,
  updateProfile,
  type HoursInput,
  type Result,
  setAcceptMode,
} from "@/server/shops/shops";
import {
  addVehiclePhoto,
  createVehiclesWithPhotos,
  removeVehiclePhoto,
  setVehicleStatus,
  updateVehicle,
  type VehicleInput,
} from "@/server/shops/vehicles";
import { addStaff, removeStaff } from "@/server/shops/staff";
import { getPhotoStorage } from "@/server/integrations/storage";
import { isIstDate, istDateMinuteToUtc, systemClock } from "@/lib/time";
import { createBlock, removeBlock } from "@/server/availability/occupancy";
import { parseHhmm } from "@/server/domain/shop/opening-hours";
import type { AcceptMode, BlockReason } from "@/server/db/schema";

// Every action below: (1) authorizeShop — login, role, own shop, shop state; (2) validate in the service; (3) refresh.

const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
};

function hoursFromForm(fd: FormData): HoursInput {
  return WEEKDAYS.map(({ day }) => ({
    weekday: day,
    closed: fd.get(`closed_${day}`) === "on",
    open: str(fd, `open_${day}`),
    close: str(fd, `close_${day}`),
  }));
}

function profileFromForm(fd: FormData) {
  return {
    name: str(fd, "name"),
    contactPhone: str(fd, "contactPhone"),
    address: str(fd, "address"),
    area: str(fd, "area"),
    mapsUrl: str(fd, "mapsUrl"),
    description: str(fd, "description"),
    latitude: str(fd, "latitude"),
    longitude: str(fd, "longitude"),
  };
}

function vehicleFromForm(fd: FormData): VehicleInput {
  const keys = [
    "vehicleTypeId",
    "brand",
    "model",
    "registrationNumber",
    "modelYear",
    "description",
    "hourlyPrice",
    "dayPrice",
    "reservationFee",
    "minDurationHours",
    "securityDeposit",
    "depositKind",
    "depositDocument",
  ] as const;
  return Object.fromEntries(keys.map((k) => [k, str(fd, k)])) as VehicleInput;
}

/** Authorize, run, refresh the page, and turn the result into form state. */
async function run(
  businessId: string,
  action: ShopAction,
  fn: () => Promise<Result>,
  message = "Saved.",
): Promise<FormState> {
  const auth = await authorizeShop(businessId, action);
  if (!auth.ok) return { error: auth.error };
  const result = await fn();
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message };
}

// ─── Sign-up ──────────────────────────────────────────────────────────────────

export async function registerShopAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Please log in again." };
  const result = await registerShop(db, user.id, {
    ...profileFromForm(fd),
    cityId: str(fd, "cityId"),
    hours: hoursFromForm(fd),
  });
  if (!result.ok) return { error: result.error };
  redirect(`/business/${result.businessId}`);
}

// ─── Profile, hours, fees, late charge (owner/admin) ──────────────────────────

export async function updateProfileAction(businessId: string, _prev: FormState, fd: FormData) {
  return run(businessId, "shop.editProfile", () => updateProfile(db, businessId, profileFromForm(fd)));
}

export async function setOpeningHoursAction(businessId: string, _prev: FormState, fd: FormData) {
  return run(businessId, "shop.editProfile", () => setOpeningHours(db, businessId, hoursFromForm(fd)));
}

export async function setAcceptModeAction(businessId: string, _prev: FormState, fd: FormData) {
  return run(businessId, "acceptMode.set", () => setAcceptMode(db, businessId, String(fd.get("mode")) as AcceptMode), "Saved.");
}

export async function setDefaultFeeAction(businessId: string, _prev: FormState, fd: FormData) {
  return run(businessId, "fee.edit", () => setDefaultReservationFee(db, businessId, str(fd, "fee")));
}

export async function setLateChargeAction(businessId: string, _prev: FormState, fd: FormData) {
  return run(businessId, "lateCharge.edit", () =>
    setLateCharge(db, businessId, fd.get("enabled") === "on"),
  );
}

// ─── Vehicles (owner/admin) ───────────────────────────────────────────────────

/**
 * Adds one vehicle, or several of the same model (one registration number per line), with their photos (D-75).
 * Photos come from the form (2–6): new ones, plus, with `copyFrom`, the photos of that vehicle the owner kept.
 */
export async function createVehicleAction(businessId: string, copyFrom: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const auth = await authorizeShop(businessId, "vehicle.edit");
  if (!auth.ok) return { error: auth.error };
  const files = fd.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  const uploads = await Promise.all(files.map(async (f) => new Uint8Array(await f.arrayBuffer())));
  const photoIds = fd.getAll("copyPhoto").map(String);
  const photos = { uploads, copy: copyFrom ? { fromVehicleId: copyFrom, photoIds } : undefined };
  const result = await createVehiclesWithPhotos(
    db, getPhotoStorage(), businessId, vehicleFromForm(fd), str(fd, "registrationNumbers"), photos, systemClock(),
  );
  if (!result.ok) return { error: result.error };
  if (result.vehicleIds.length === 1) redirect(`/business/${businessId}/vehicles/${result.vehicleIds[0]}?created=1`);
  redirect(`/business/${businessId}/vehicles?added=${result.vehicleIds.length}`);
}

export async function updateVehicleAction(businessId: string, vehicleId: string, _prev: FormState, fd: FormData) {
  const applyToSameModel = fd.get("applyToSameModel") === "on";
  return run(
    businessId,
    "vehicle.edit",
    () => updateVehicle(db, businessId, vehicleId, vehicleFromForm(fd), systemClock(), { applyToSameModel }),
    applyToSameModel ? "Saved — prices updated on every vehicle of this model." : "Saved.",
  );
}

export async function setVehicleStatusAction(businessId: string, vehicleId: string, _prev: FormState, fd: FormData) {
  return run(businessId, "vehicle.edit", () => setVehicleStatus(db, businessId, vehicleId, str(fd, "status")), "Status updated.");
}

export async function addPhotoAction(businessId: string, vehicleId: string, _prev: FormState, fd: FormData) {
  return run(
    businessId,
    "vehicle.edit",
    async () => {
      const file = fd.get("photo");
      if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a photo to upload." };
      return addVehiclePhoto(db, getPhotoStorage(), businessId, vehicleId, new Uint8Array(await file.arrayBuffer()));
    },
    "Photo added.",
  );
}

export async function removePhotoAction(businessId: string, photoId: string): Promise<FormState> {
  return run(businessId, "vehicle.edit", () => removeVehiclePhoto(db, getPhotoStorage(), businessId, photoId), "Photo removed.");
}

// ─── Staff (owner/admin) ──────────────────────────────────────────────────────

export async function addStaffAction(businessId: string, _prev: FormState, fd: FormData) {
  return run(businessId, "staff.manage", () => addStaff(db, businessId, str(fd, "phone"), str(fd, "name")), "Staff member added.");
}

export async function removeStaffAction(businessId: string, userId: string): Promise<FormState> {
  return run(businessId, "staff.manage", () => removeStaff(db, businessId, userId), "Removed.");
}

// ─── Blocks (staff, owner, admin) ─────────────────────────────────────────────

function istMoment(date: string, time: string): Date | null {
  const minute = parseHhmm(time);
  return isIstDate(date) && minute !== null ? istDateMinuteToUtc(date, minute) : null;
}

export async function createBlockAction(businessId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const auth = await authorizeShop(businessId, "block.manage");
  if (!auth.ok) return { error: auth.error };
  const start = istMoment(str(fd, "startDate"), str(fd, "startTime"));
  const end = istMoment(str(fd, "endDate"), str(fd, "endTime"));
  if (!start || !end) return { error: "Enter dates and 24-hour times, e.g. 14:00." };
  const result = await createBlock({ db, clock: systemClock }, businessId, auth.user.id, {
    vehicleId: str(fd, "vehicleId"),
    start,
    end,
    reason: str(fd, "reason") as BlockReason,
    note: str(fd, "note"),
  });
  if (!result.ok) return { error: result.error };
  redirect(`/business/${businessId}/calendar?date=${str(fd, "startDate")}`);
}

export async function removeBlockAction(businessId: string, blockId: string, date: string): Promise<FormState> {
  const auth = await authorizeShop(businessId, "block.manage");
  if (!auth.ok) return { error: auth.error };
  const result = await removeBlock({ db, clock: systemClock }, businessId, auth.user.id, blockId);
  if (!result.ok) return { error: result.error };
  redirect(`/business/${businessId}/calendar?date=${isIstDate(date) ? date : ""}`);
}
