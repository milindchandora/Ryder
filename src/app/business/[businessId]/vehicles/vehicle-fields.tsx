import { Field, RupeeInput, TextInput, inputClass } from "@/components/fields";
import type { Vehicle, vehicleTypes } from "@/server/db/schema";
import { paiseToRupeeInput as rupees } from "@/lib/money";

export const VEHICLE_STATUS_LABEL = { ACTIVE: "Active", MAINTENANCE: "Maintenance", INACTIVE: "Inactive" } as const;

type VehicleType = typeof vehicleTypes.$inferSelect;

/** Vehicle form fields. Prices are typed in rupees and stored as paise. */
export function VehicleFields({
  types,
  vehicle,
  defaultFeePaise,
}: {
  types: VehicleType[];
  vehicle?: Vehicle;
  defaultFeePaise: number;
}) {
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
        <Field label="Registration number">
          <TextInput
            name="registrationNumber"
            required
            placeholder="GJ06AB1234"
            className="uppercase"
            defaultValue={vehicle?.registrationNumber}
          />
        </Field>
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
          <Field label="Security deposit (collected at the shop)">
            <RupeeInput name="securityDeposit" placeholder="0" defaultValue={vehicle ? rupees(vehicle.securityDepositPaise) : ""} />
          </Field>
        </div>
      </fieldset>

      <Field label="Description (optional)">
        <textarea name="description" maxLength={1000} rows={3} className={inputClass} defaultValue={vehicle?.description ?? ""} />
      </Field>
    </>
  );
}
