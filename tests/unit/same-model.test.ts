import { describe, expect, it } from "vitest";
import { MAX_VEHICLES_AT_ONCE, parseRegistrationList } from "@/server/domain/shop/rules";
import { groupIdenticalVehicles, type GroupableResult } from "@/server/domain/availability/group";

describe("several registration numbers at once", () => {
  it("one per line or comma-separated; spaces inside a number are fine", () => {
    expect(parseRegistrationList("GJ06AB1234\ngj 06 ab 1235 , GJ06-AB-1236\n\n")).toEqual({
      ok: true,
      registrations: ["GJ06AB1234", "GJ06AB1235", "GJ06AB1236"],
    });
  });

  it("refuses empty, invalid, repeated or too many", () => {
    expect(parseRegistrationList("  ").ok).toBe(false);
    expect(parseRegistrationList("GJ06AB1234\nhello")).toMatchObject({ ok: false, error: expect.stringContaining("hello") });
    expect(parseRegistrationList("GJ06AB1234\nGJ 06 AB 1234")).toMatchObject({ ok: false, error: expect.stringContaining("twice") });
    const many = Array.from({ length: MAX_VEHICLES_AT_ONCE + 1 }, (_, i) => `GJ06AB${String(1000 + i)}`).join("\n");
    expect(parseRegistrationList(many).ok).toBe(false);
  });
});

describe("search groups identical vehicles into one card", () => {
  const activa = (id: string, extra: Partial<GroupableResult> = {}): GroupableResult => ({
    vehicleId: id,
    registrationNumber: `GJ06AB${id}`,
    businessId: "shop1",
    typeName: "Scooter",
    brand: "Honda",
    model: "Activa 6G",
    rentPaise: 18000,
    reservationFeePaise: 10000,
    securityDepositPaise: 100000,
    depositKind: "MONEY",
    depositDocument: null,
    latePerQuarterPaise: 1500,
    ...extra,
  });

  it("same shop, model and prices → one card with all vehicle ids (brand/model case ignored)", () => {
    const g = groupIdenticalVehicles([activa("a"), activa("b", { model: "activa 6g " }), activa("c")]);
    expect(g).toHaveLength(1);
    expect(g[0].vehicleIds).toEqual(["a", "b", "c"]);
  });

  it("a card shows the first photo found among its vehicles", () => {
    const g = groupIdenticalVehicles([activa("1", { photoKey: null }), activa("2", { photoKey: "vehicles/2/a.jpg" })]);
    expect(g[0].photoKey).toBe("vehicles/2/a.jpg");
  });

  it("lists each vehicle's registration number so the customer can pick one (D-45)", () => {
    const g = groupIdenticalVehicles([activa("1"), activa("2")]);
    expect(g[0].choices).toEqual([
      { vehicleId: "1", registrationNumber: "GJ06AB1" },
      { vehicleId: "2", registrationNumber: "GJ06AB2" },
    ]);
  });

  it("different shop, price, fee or deposit → separate cards", () => {
    const g = groupIdenticalVehicles([
      activa("a"),
      activa("b", { businessId: "shop2" }),
      activa("c", { rentPaise: 21000 }),
      activa("d", { reservationFeePaise: 15000 }),
      activa("e", { depositKind: "DOCUMENT", securityDepositPaise: 0, depositDocument: "Aadhaar" }),
    ]);
    expect(g).toHaveLength(5);
  });
});
