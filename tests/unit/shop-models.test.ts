import { describe, expect, it } from "vitest";
import { modelKey, shopModels, type CatalogVehicle } from "@/server/domain/availability/shop-models";
import { openStatus } from "@/server/domain/shop/closing";
import type { DayHours } from "@/server/domain/shop/opening-hours";

const v = (id: string, reg: string, over: Partial<CatalogVehicle> = {}): CatalogVehicle => ({
  vehicleId: id,
  registrationNumber: reg,
  typeName: "Scooter",
  brand: "Honda",
  model: "Activa 6G",
  hourlyPricePaise: 6000,
  dayPricePaise: 50000,
  reservationFeePaise: 15000,
  depositKind: "MONEY",
  securityDepositPaise: 100000,
  depositDocument: null,
  ...over,
});
const offerOf = (vs: CatalogVehicle[]) => ({ ...vs[0], vehicleIds: vs.map((x) => x.vehicleId) });

describe("shop page models (D-67)", () => {
  const a1 = v("a1", "GJ06AB1235");
  const a2 = v("a2", "GJ06AB1234");
  const a3 = v("a3", "GJ06EF3456");
  const jupiter = v("j1", "GJ06JJ0001", { brand: "TVS", model: "Jupiter", hourlyPricePaise: 5500 });
  const pulsar = v("p1", "GJ06PP0001", { typeName: "Bike", brand: "Bajaj", model: "Pulsar 150", hourlyPricePaise: 8000 });

  it("groups a shop's vehicles by model with free and taken counts", () => {
    const models = shopModels([a1, a2, a3, jupiter, pulsar], [offerOf([a1, a2]), offerOf([jupiter])]);
    expect(models.map((m) => [m.sample.model, m.total, m.offer?.vehicleIds.length ?? 0, m.taken])).toEqual([
      ["Jupiter", 1, 1, []], // free ones first, cheapest first
      ["Activa 6G", 3, 2, ["GJ06EF3456"]],
      ["Pulsar 150", 1, 0, ["GJ06PP0001"]], // nothing free: last, with no offer
    ]);
  });

  it("uses the same-model rule as search cards: a different price or deposit is another model", () => {
    const dearer = v("a4", "GJ06AB9999", { hourlyPricePaise: 7000 });
    const docDeposit = v("a5", "GJ06AB8888", { depositKind: "DOCUMENT", securityDepositPaise: 0, depositDocument: "Aadhaar" });
    expect(new Set([a1, dearer, docDeposit].map(modelKey)).size).toBe(3);
    expect(modelKey(a1)).toBe(modelKey(v("x", "Y", { brand: " honda ", model: "ACTIVA 6G" })));
    expect(shopModels([a1, dearer], [])).toHaveLength(2);
  });

  it("lists taken numbers in order and ignores an offer the catalog doesn't know", () => {
    const [m] = shopModels([a3, a1, a2], [offerOf([v("zz", "GJ00ZZ0000", { model: "Gone" })])]);
    expect(m.offer).toBeNull();
    expect(m.taken).toEqual(["GJ06AB1234", "GJ06AB1235", "GJ06EF3456"]);
  });
});

const ist = (date: string, hh: number, mm = 0) => new Date(Date.parse(`${date}T00:00:00Z`) + (hh * 60 + mm - 330) * 60_000);
const hours: DayHours[] = [0, 1, 2, 3, 5, 6].map((w) => ({ weekday: w as DayHours["weekday"], openMinute: 8 * 60, closeMinute: 21 * 60 }));
// 2026-12-09 is a Wednesday; this shop is shut on Thursdays (4).

describe("open now on the shop page (D-67)", () => {
  it("open inside today's hours, until today's closing", () => {
    expect(openStatus(ist("2026-12-09", 14), hours, null)).toEqual({ open: true, closesAt: ist("2026-12-09", 21) });
    expect(openStatus(ist("2026-12-09", 8), hours, null).open).toBe(true);
  });

  it("closed before or after hours: says when it opens next, skipping shut days", () => {
    expect(openStatus(ist("2026-12-09", 6), hours, null)).toEqual({ open: false, opensAt: ist("2026-12-09", 8) });
    expect(openStatus(ist("2026-12-09", 21), hours, null)).toEqual({ open: false, opensAt: ist("2026-12-11", 8) });
    expect(openStatus(ist("2026-12-09", 14), [], null)).toEqual({ open: false, opensAt: null });
  });

  it("'Open for bookings' off (D-41) counts as closed until the next opening after it", () => {
    expect(openStatus(ist("2026-12-09", 14), hours, ist("2026-12-09", 21))).toEqual({ open: false, opensAt: ist("2026-12-11", 8) });
    expect(openStatus(ist("2026-12-09", 14), hours, ist("2026-12-09", 13)).open).toBe(true); // lapsed already
  });
});
