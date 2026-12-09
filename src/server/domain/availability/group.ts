/**
 * Search shows one card per model per shop: identical vehicles (same shop, type, brand, model, and the same
 * rent, fee, deposit and late rule) are grouped, with how many are free. Pure: no database or framework code.
 */
export type GroupableResult = {
  vehicleId: string;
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
};

export function groupIdenticalVehicles<T extends GroupableResult>(results: T[]): (T & { vehicleIds: string[] })[] {
  const groups = new Map<string, T & { vehicleIds: string[] }>();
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
    if (g) g.vehicleIds.push(r.vehicleId);
    else groups.set(key, { ...r, vehicleIds: [r.vehicleId] });
  }
  return [...groups.values()];
}
