/**
 * Search results by shop (D-72): every shop with something free for the customer's times, each with its free
 * models cheapest first. Pure: no database or framework code.
 */

export type ResultSort = "near" | "low";

export type ShopResults<S, C> = {
  shop: S;
  /** The shop's free models (one card per model, D-43), cheapest first. */
  cards: C[];
  /** Free vehicles, counting every vehicle of every model. */
  free: number;
  /** The lowest rent among them, for the customer's times. */
  fromRentPaise: number;
};

/**
 * `rankedShops` come in the order customers see shops in (nearest first, or open shops first: rankShops, D-71).
 * "near" keeps that order; "low" puts the shop with the cheapest rent for these times first (that order breaks
 * ties). Shops with nothing free are left out.
 */
export function resultsByShop<S extends { id: string }, C extends { businessId: string; rentPaise: number; vehicleIds: string[] }>(
  rankedShops: S[],
  cards: C[],
  sort: ResultSort,
): ShopResults<S, C>[] {
  const byShop = Map.groupBy(cards, (c) => c.businessId);
  const out = rankedShops.flatMap((shop) => {
    const mine = (byShop.get(shop.id) ?? []).toSorted((a, b) => a.rentPaise - b.rentPaise);
    if (mine.length === 0) return [];
    return [{ shop, cards: mine, free: mine.reduce((n, c) => n + c.vehicleIds.length, 0), fromRentPaise: mine[0].rentPaise }];
  });
  return sort === "low" ? out.toSorted((a, b) => a.fromRentPaise - b.fromRentPaise) : out;
}
