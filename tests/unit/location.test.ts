import { describe, expect, it } from "vitest";
import {
  coordsFromMapsUrl,
  distanceKm,
  formatCustomerLocation,
  formatDistance,
  parseCustomerLocation,
  parseLatLng,
  rankShops,
  shopLocation,
  type RankableShop,
} from "@/server/domain/shop/location";

const open = { open: true as const, closesAt: new Date() };
const closed = { open: false as const, opensAt: null };

describe("shop location (D-71)", () => {
  it("reads what the owner typed: both or neither, in range, rounded to 5 decimals", () => {
    expect(parseLatLng("", " ")).toBeNull();
    expect(parseLatLng("22.3071588", "73.1812187")).toEqual({ lat: 22.30716, lng: 73.18122 });
    expect(parseLatLng("22.3", "")).toBe("INVALID");
    expect(parseLatLng("95", "73")).toBe("INVALID");
    expect(parseLatLng("22.3", "abc")).toBe("INVALID");
    expect(parseLatLng("0", "0")).toBe("INVALID");
    expect(parseLatLng("-33.86", "151.2")).toEqual({ lat: -33.86, lng: 151.2 });
  });

  it("takes the position from a full Google Maps link, not from a short one", () => {
    expect(coordsFromMapsUrl("https://www.google.com/maps/place/Shop/@22.3072,73.1812,17z/data=x")).toEqual({ lat: 22.3072, lng: 73.1812 });
    expect(coordsFromMapsUrl("https://maps.google.com/?q=22.31,73.18")).toEqual({ lat: 22.31, lng: 73.18 });
    expect(coordsFromMapsUrl("https://www.google.com/maps/search/?api=1&query=22.31%2C73.18")).toEqual({ lat: 22.31, lng: 73.18 });
    expect(coordsFromMapsUrl("https://maps.app.goo.gl/AbCdEf")).toBeNull();
    expect(coordsFromMapsUrl(null)).toBeNull();
    expect(shopLocation(null, 73)).toBeNull();
    expect(shopLocation(22.3, 73.1)).toEqual({ lat: 22.3, lng: 73.1 });
  });

  it("the customer's cookie holds a rough position (3 decimals) and nothing else", () => {
    expect(formatCustomerLocation({ lat: 22.307159, lng: 73.181219 })).toBe("22.307,73.181");
    expect(parseCustomerLocation("22.307,73.181")).toEqual({ lat: 22.307, lng: 73.181 });
    expect(parseCustomerLocation("22.3071599,73.1812")).toEqual({ lat: 22.307, lng: 73.181 });
    expect(parseCustomerLocation(undefined)).toBeNull();
    expect(parseCustomerLocation("near station")).toBeNull();
    expect(parseCustomerLocation("200,73")).toBeNull();
  });

  it("distances: straight line, shown as 400 m / 1.2 km / 12 km", () => {
    // Vadodara station → Alkapuri is about 1.5 km.
    const km = distanceKm({ lat: 22.3106, lng: 73.1812 }, { lat: 22.3115, lng: 73.1665 });
    expect(km).toBeGreaterThan(1.4);
    expect(km).toBeLessThan(1.6);
    expect(distanceKm({ lat: 22.3, lng: 73.1 }, { lat: 22.3, lng: 73.1 })).toBe(0);
    expect(formatDistance(0.01)).toBe("100 m");
    expect(formatDistance(0.43)).toBe("400 m");
    expect(formatDistance(1.234)).toBe("1.2 km");
    expect(formatDistance(12.6)).toBe("13 km");
  });

  const shop = (name: string, km: number | null, isOpen = true, vehicles = 3): RankableShop & { id: string } => ({
    id: name,
    name,
    vehicles,
    status: isOpen ? open : closed,
    // ~0.009 degrees of latitude per km
    location: km === null ? null : { lat: 22.3 + km * 0.008993, lng: 73.18 },
  });
  const me = { lat: 22.3, lng: 73.18 };

  it("nearest first; inside a 0.5 km band an open shop goes first; shops without a location last", () => {
    const ranked = rankShops([shop("Far", 5), shop("None", null), shop("Near closed", 1.1, false), shop("Near open", 1.4), shop("Nearest", 0.2)], me);
    expect(ranked.map((s) => s.name)).toEqual(["Nearest", "Near open", "Near closed", "Far", "None"]);
    expect(ranked[0].distanceKm).toBeCloseTo(0.2, 1);
    expect(ranked.at(-1)!.distanceKm).toBeNull();
  });

  it("without the customer's location: open first, then more vehicles, then name; no distances", () => {
    const ranked = rankShops([shop("B", 1, true, 3), shop("Closed", 0.1, false, 9), shop("A", 2, true, 3), shop("Big", 3, true, 8)], null);
    expect(ranked.map((s) => s.name)).toEqual(["Big", "A", "B", "Closed"]);
    expect(ranked.every((s) => s.distanceKm === null)).toBe(true);
  });
});
