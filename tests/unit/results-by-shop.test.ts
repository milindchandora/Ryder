import { describe, expect, it } from "vitest";
import { resultsByShop } from "@/server/domain/availability/results-by-shop";

const card = (businessId: string, rentPaise: number, free = 1) => ({ businessId, rentPaise, vehicleIds: Array.from({ length: free }, (_, i) => `${businessId}${rentPaise}${i}`) });
// Already ranked: A nearest, then B, then C, then D.
const shops = [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "D" }];
const cards = [card("B", 15000, 2), card("A", 30000), card("B", 12000), card("C", 9000, 3), card("A", 20000)];

describe("search results by shop (D-72)", () => {
  it("keeps the ranked order, leaves out shops with nothing free, cheapest model first", () => {
    const r = resultsByShop(shops, cards, "near");
    expect(r.map((s) => s.shop.id)).toEqual(["A", "B", "C"]);
    expect(r[0].cards.map((c) => c.rentPaise)).toEqual([20000, 30000]);
    expect(r[1]).toMatchObject({ free: 3, fromRentPaise: 12000 });
    expect(r[2].free).toBe(3);
  });

  it("lowest price: the shop with the cheapest rent for these times first, ranking breaks ties", () => {
    expect(resultsByShop(shops, cards, "low").map((s) => s.shop.id)).toEqual(["C", "B", "A"]);
    expect(resultsByShop(shops, [card("B", 100), card("A", 100)], "low").map((s) => s.shop.id)).toEqual(["A", "B"]);
  });

  it("nothing free anywhere: no shops", () => {
    expect(resultsByShop(shops, [], "near")).toEqual([]);
  });
});
