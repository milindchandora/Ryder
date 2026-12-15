/**
 * The shop page (D-67, "Pick and go") lists every model a shop has: how many are free for the chosen times
 * ("5 of 6 free"), the free ones to pick from (D-45) and the taken ones crossed out.
 * Two vehicles are the same model when type, brand, model, prices, fee and deposit match: the same rule as the
 * search's same-model cards (D-43), so a model here is exactly one search card. Pure: no database or framework code.
 */
export type ModelFields = {
  typeName: string;
  brand: string;
  model: string;
  hourlyPricePaise: number;
  dayPricePaise: number;
  reservationFeePaise: number;
  depositKind: string;
  securityDepositPaise: number;
  depositDocument: string | null;
};

export type CatalogVehicle = ModelFields & { vehicleId: string; registrationNumber: string };

export type ShopModel<O> = {
  key: string;
  /** One of the model's vehicles, for its name, prices and deposit. */
  sample: CatalogVehicle;
  /** How many of this model the shop has listed (ACTIVE). */
  total: number;
  /** The search's card for this model, or null if none is free for these times. */
  offer: O | null;
  /** Registration numbers not free for these times, in order. */
  taken: string[];
};

export function modelKey(v: ModelFields): string {
  return [
    v.typeName,
    v.brand.trim().toLowerCase(),
    v.model.trim().toLowerCase(),
    v.hourlyPricePaise,
    v.dayPricePaise,
    v.reservationFeePaise,
    v.depositKind,
    v.securityDepositPaise,
    v.depositDocument ?? "",
  ].join("|");
}

/** Models with something free first, cheapest first; then the fully taken ones. */
export function shopModels<O extends ModelFields & { vehicleIds: string[] }>(catalog: CatalogVehicle[], offers: O[]): ShopModel<O>[] {
  const offerByKey = new Map(offers.map((o) => [modelKey(o), o]));
  return [...Map.groupBy(catalog, modelKey)]
    .map(([key, vehicles]) => {
      const offer = offerByKey.get(key) ?? null;
      const free = new Set(offer?.vehicleIds ?? []);
      return {
        key,
        sample: vehicles[0],
        total: vehicles.length,
        offer,
        taken: vehicles
          .filter((v) => !free.has(v.vehicleId))
          .map((v) => v.registrationNumber)
          .sort(),
      };
    })
    .sort(
      (a, b) =>
        Number(!a.offer) - Number(!b.offer) ||
        a.sample.hourlyPricePaise - b.sample.hourlyPricePaise ||
        `${a.sample.brand} ${a.sample.model}`.localeCompare(`${b.sample.brand} ${b.sample.model}`),
    );
}
