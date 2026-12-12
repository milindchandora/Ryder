import { DEFAULT_DEPOSIT_DOCUMENT } from "@/server/domain/pricing/deposit";
import { Field, RupeeInput, TextInput, inputClass } from "@/components/fields";
import type { Vehicle, vehicleTypes } from "@/server/db/schema";
import { paiseToRupeeInput as rupees } from "@/lib/money";

export const VEHICLE_STATUS_LABEL = { ACTIVE: "Active", MAINTENANCE: "Maintenance", INACTIVE: "Inactive" } as const;
/** For display: also "Suspended by RYDER" (D-55), which only an admin sets, so it isn't an option in the status menu. */
export const VEHICLE_STATUS_TEXT = { ...VEHICLE_STATUS_LABEL, SUSPENDED: "Suspended by RYDER" } as const;

type VehicleType = typeof vehicleTypes.$inferSelect;

/** Vehicle form fields. Prices are typed in rupees and stored as paise. */
export function VehicleFields({
  types,
  vehicle: editing,
  copyFrom,
  defaultFeePaise,
}: {
  types: VehicleType[];
  /** Editing this vehicle. */
  vehicle?: Vehicle;
  /** Adding new vehicles that start as a copy of this one (everything except the registration number). */
  copyFrom?: Vehicle;
  defaultFeePaise: number;
}) {
  const vehicle = editing ?? copyFrom;
  const adding = !editing;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Type">
          <select name="vehicleTypeId" className={inputClass} defaultValue={vehicle?.vehicleTypeId} required>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Brand">
          <TextInput name="brand" required maxLength={60} placeholder="Honda" defaultValue={vehicle?.brand} />
        </Field>
        <Field label="Model">
          <TextInput name="model" required maxLength={60} placeholder="Activa 6G" defaultValue={vehicle?.model} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {adding ? (
          <Field label="Registration number" hint="Several of the same model? Put one registration number per line — each becomes its own vehicle with these details.">
            <textarea
              name="registrationNumbers"
              required
              rows={3}
              placeholder={"GJ06AB1234\nGJ06AB1235"}
              className={`${inputClass} uppercase`}
            />
          </Field>
        ) : (
          <Field label="Registration number">
            <TextInput
              name="registrationNumber"
              required
              placeholder="GJ06AB1234"
              className="uppercase"
              defaultValue={vehicle?.registrationNumber}
            />
          </Field>
        )}
        <Field label="Model year (optional)">
          <TextInput name="modelYear" inputMode="numeric" placeholder="2023" defaultValue={vehicle?.modelYear ?? ""} />
        </Field>
      </div>

      <fieldset className="space-y-3 rounded-lg bg-neutral-50 p-4">
        <legend className="px-1 text-sm font-medium">Prices</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Hourly price">
            <RupeeInput name="hourlyPrice" required placeholder="60" defaultValue={vehicle ? rupees(vehicle.hourlyPricePaise) : ""} />
          </Field>
          <Field label="24-hour price" hint="Also the most a customer pays for any part of a day">
            <RupeeInput name="dayPrice" required placeholder="500" defaultValue={vehicle ? rupees(vehicle.dayPricePaise) : ""} />
          </Field>
          <Field label="Minimum rental (hours)">
            <TextInput
              name="minDurationHours"
              inputMode="numeric"
              required
              defaultValue={vehicle?.minDurationHours ?? 1}
            />
          </Field>
          <Field label="Reservation fee" hint="Paid online to reserve, deducted from the rent. Must not exceed the minimum rent.">
            <RupeeInput
              name="reservationFee"
              required
              defaultValue={rupees(vehicle?.reservationFeePaise ?? defaultFeePaise)}
            />
          </Field>
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="text-sm font-medium">Security deposit (kept at the shop, returned after the ride)</legend>
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <input type="radio" name="depositKind" value="MONEY" defaultChecked={(vehicle?.depositKind ?? "MONEY") === "MONEY"} />
              <span className="w-40">Money</span>
              <span className="w-40">
                <RupeeInput name="securityDeposit" placeholder="0" defaultValue={vehicle && vehicle.securityDepositPaise > 0 ? rupees(vehicle.securityDepositPaise) : ""} aria-label="Deposit amount" />
              </span>
              <span className="text-xs text-neutral-500">Leave empty or 0 for no deposit</span>
            </label>
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <input type="radio" name="depositKind" value="DOCUMENT" defaultChecked={vehicle?.depositKind === "DOCUMENT"} />
              <span className="w-40">A document instead</span>
              <TextInput
                name="depositDocument"
                maxLength={80}
                placeholder="e.g. Original Aadhaar or college ID"
                defaultValue={vehicle?.depositDocument ?? DEFAULT_DEPOSIT_DOCUMENT}
                className="!w-80"
                aria-label="Which document the customer leaves"
              />
            </label>
          </fieldset>
        </div>
      </fieldset>

      <Field label="Description (optional)">
        <textarea name="description" maxLength={1000} rows={3} className={inputClass} defaultValue={vehicle?.description ?? ""} />
      </Field>
    </>
  );
}
