/**
 * Search shows one card per model per shop: identical vehicles (same shop, type, brand, model, and the same
 * rent, fee, deposit and late rule) are grouped, with how many are free. Pure: no database or framework code.
 * Each group also lists its vehicles' registration numbers, so a customer may pick one (D-45).
 */
export type GroupableResult = {
  vehicleId: string;
  registrationNumber: string;
  businessId: string;
  typeName: string;
  brand: string;
  model: string;
  rentPaise: number;
  reservationFeePaise: number;
  securityDepositPaise: number;
  depositKind: string;
  depositDocument: string | null;
  latePerQuarterPaise: number | null;
  /** First photo, if any. A card takes the first photo found among its vehicles. */
  photoKey?: string | null;
};

export type GroupedResult<T> = T & { vehicleIds: string[]; choices: { vehicleId: string; registrationNumber: string }[] };

export function groupIdenticalVehicles<T extends GroupableResult>(results: T[]): GroupedResult<T>[] {
  const groups = new Map<string, GroupedResult<T>>();
  for (const r of results) {
    const key = [
      r.businessId,
      r.typeName,
      r.brand.trim().toLowerCase(),
      r.model.trim().toLowerCase(),
      r.rentPaise,
      r.reservationFeePaise,
      r.depositKind,
      r.securityDepositPaise,
      r.depositDocument ?? "",
      r.latePerQuarterPaise ?? "off",
    ].join("|");
    const g = groups.get(key);
    const choice = { vehicleId: r.vehicleId, registrationNumber: r.registrationNumber };
    if (g) {
      g.vehicleIds.push(r.vehicleId);
      g.choices.push(choice);
      if (!g.photoKey && r.photoKey) g.photoKey = r.photoKey;
    } else groups.set(key, { ...r, vehicleIds: [r.vehicleId], choices: [choice] });
  }
  return [...groups.values()];
}
