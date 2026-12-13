import { describe, expect, it } from "vitest";
import { minimumRentPaise, rentCoversFee, rentForHours, rentForMinutes } from "@/server/domain/pricing/rent";
import { formatMinutes, parseDayHours, parseHhmm, summarizeHours } from "@/server/domain/shop/opening-hours";
import { actionAllowedInState, can, dashboardClosed, isShopEditable, normalizeRegistration, openWhenClosed } from "@/server/domain/shop/rules";
import { detectImageExt, isValidStorageKey } from "@/server/integrations/storage";

const prices = { hourlyPricePaise: 60_00, dayPricePaise: 500_00 };

describe("rent (§10.2)", () => {
  it("matches the worked examples", () => {
    expect(rentForHours(3, prices)).toBe(180_00);
    expect(rentForHours(10, prices)).toBe(500_00); // capped at the 24-hour price
    expect(rentForHours(26, prices)).toBe(620_00);
  });
  it("handles exact days and rejects non-whole hours", () => {
    expect(rentForHours(24, prices)).toBe(500_00);
    expect(rentForHours(48, prices)).toBe(1000_00);
    expect(() => rentForHours(0, prices)).toThrow();
    expect(() => rentForHours(1.5, prices)).toThrow();
  });

  it("a half hour costs half the hourly price (D-61)", () => {
    expect(rentForMinutes(30, prices)).toBe(30_00); // hourly ₹60
    expect(rentForMinutes(150, prices)).toBe(150_00); // 2 h 30 min
    expect(rentForMinutes(9 * 60 + 30, prices)).toBe(500_00); // capped at the 24-hour price
    expect(rentForMinutes(24 * 60 + 30, prices)).toBe(530_00);
    expect(rentForMinutes(30, { hourlyPricePaise: 75_55, dayPricePaise: 500_00 })).toBe(37_78); // half a paisa rounds up
    expect(() => rentForMinutes(45, prices)).toThrow();
    expect(() => rentForMinutes(0, prices)).toThrow();
  });
  it("minimum rent uses the vehicle's minimum duration", () => {
    expect(minimumRentPaise({ ...prices, reservationFeePaise: 100_00, minDurationHours: 2 })).toBe(120_00);
  });
});

describe("rent ≥ reservation fee (D-06)", () => {
  it("allows a fee covered by the minimum rent", () => {
    expect(rentCoversFee({ ...prices, reservationFeePaise: 120_00, minDurationHours: 2 })).toBe(true);
  });
  it("rejects a fee above the minimum rent", () => {
    expect(rentCoversFee({ ...prices, reservationFeePaise: 150_00, minDurationHours: 2 })).toBe(false);
    expect(rentCoversFee({ ...prices, reservationFeePaise: 100_00, minDurationHours: 1 })).toBe(false);
  });
  it("rejects a 24-hour price below the fee, even with a long minimum", () => {
    expect(rentCoversFee({ hourlyPricePaise: 60_00, dayPricePaise: 90_00, reservationFeePaise: 100_00, minDurationHours: 3 })).toBe(false);
  });
  it("allows per-vehicle fees that differ", () => {
    expect(rentCoversFee({ ...prices, reservationFeePaise: 150_00, minDurationHours: 3 })).toBe(true);
  });
});

describe("opening hours (D-13)", () => {
  it("parses 24-hour times", () => {
    expect(parseHhmm("08:00")).toBe(480);
    expect(parseHhmm("8:30")).toBe(510);
    expect(parseHhmm("24:00")).toBe(1440);
    expect(parseHhmm("24:30")).toBeNull();
    expect(parseHhmm("8 pm")).toBeNull();
    expect(formatMinutes(1260)).toBe("21:00");
  });
  it("requires close after open", () => {
    expect(parseDayHours("08:00", "21:00")).toEqual({ openMinute: 480, closeMinute: 1260 });
    expect(typeof parseDayHours("21:00", "08:00")).toBe("string");
    // Closing at 00:00 means midnight at the end of the day.
    expect(parseDayHours("08:00", "00:00")).toEqual({ openMinute: 480, closeMinute: 1440 });
    expect(parseDayHours("00:00", "00:00")).toEqual({ openMinute: 0, closeMinute: 1440 });
    expect(parseDayHours("08:00", "24:00")).toEqual({ openMinute: 480, closeMinute: 1440 });
    expect(typeof parseDayHours("09:00", "09:00")).toBe("string");
  });
  it("summarizes a week", () => {
    const week = [1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d as 1, openMinute: 480, closeMinute: 1260 }));
    expect(summarizeHours(week)).toBe("Mon–Sat 08:00–21:00 · Sun closed");
  });
});

describe("permissions (§6)", () => {
  it("staff can view and manage blocks, nothing else", () => {
    expect(can("STAFF", "shop.view")).toBe(true);
    expect(can("STAFF", "block.manage")).toBe(true);
    expect(can("STAFF", "shop.closeForAWhile")).toBe(true); // D-41: staff can close for a while too
    for (const a of ["vehicle.edit", "fee.edit", "shop.editProfile", "staff.manage", "lateCharge.edit", "acceptMode.set"] as const) {
      expect(can("STAFF", a)).toBe(false);
    }
  });
  it("owners and admin set the accept mode; staff can't (D-47)", () => {
    expect(can("OWNER", "fee.edit")).toBe(true);
    expect(can("OWNER", "acceptMode.set")).toBe(true);
    expect(can("ADMIN", "acceptMode.set")).toBe(true);
    expect(can("STAFF", "acceptMode.set")).toBe(false);
  });
  it("locked, suspended and rejected shops are read-only", () => {
    expect(isShopEditable("PENDING_APPROVAL")).toBe(true);
    expect(isShopEditable("GRACE")).toBe(true);
    expect(isShopEditable("LOCKED")).toBe(false);
    expect(isShopEditable("SUSPENDED")).toBe(false);
    expect(isShopEditable("REJECTED")).toBe(false);
  });
});

describe("registration numbers and photo files", () => {
  it("normalizes registration numbers", () => {
    expect(normalizeRegistration("gj 06 ab-1234")).toBe("GJ06AB1234");
    expect(normalizeRegistration("22 BH 1234 AA")).toBe("22BH1234AA");
    expect(normalizeRegistration("hello")).toBeNull();
    expect(normalizeRegistration("12345678")).toBeNull();
  });
  it("recognizes images by content and refuses odd storage keys", () => {
    expect(detectImageExt(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
    expect(detectImageExt(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe("png");
    expect(detectImageExt(new TextEncoder().encode("<svg>"))).toBeNull();
    const id = "123e4567-e89b-12d3-a456-426614174000";
    expect(isValidStorageKey(`vehicles/${id}/${id}.jpg`)).toBe(true);
    expect(isValidStorageKey(`vehicles/../../etc/passwd`)).toBe(false);
    expect(isValidStorageKey(`vehicles/${id}/${id}.svg`)).toBe(false);
  });
});

describe("Google Maps links (D-36)", () => {
  it("accepts real Google Maps links", async () => {
    const { normalizeMapsUrl } = await import("@/server/domain/shop/maps");
    expect(normalizeMapsUrl("https://maps.app.goo.gl/AbC123xyz")).toBe("https://maps.app.goo.gl/AbC123xyz");
    expect(normalizeMapsUrl("maps.app.goo.gl/AbC123xyz")).toBe("https://maps.app.goo.gl/AbC123xyz");
    expect(normalizeMapsUrl("https://www.google.com/maps/place/Speedy+Rentals/@22.3,73.1,17z")).toMatch(/^https:\/\/www\.google\.com\/maps\/place/);
    expect(normalizeMapsUrl("  ")).toBeNull();
  });
  it("refuses anything that isn't Google Maps", async () => {
    const { normalizeMapsUrl } = await import("@/server/domain/shop/maps");
    expect(normalizeMapsUrl("https://evil.example.com/maps")).toBe("INVALID");
    expect(normalizeMapsUrl("https://www.google.com/search?q=x")).toBe("INVALID");
    expect(normalizeMapsUrl("javascript:alert(1)")).toBe("INVALID");
    expect(normalizeMapsUrl("https://maps.google.com.evil.io/x")).toBe("INVALID");
  });
  it("falls back to directions from the address", async () => {
    const { directionsUrl } = await import("@/server/domain/shop/maps");
    expect(directionsUrl({ mapsUrl: null, address: "12 RC Dutt Road", area: "Alkapuri", city: "Vadodara" })).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=12%20RC%20Dutt%20Road%2C%20Alkapuri%2C%20Vadodara",
    );
    expect(directionsUrl({ mapsUrl: "https://maps.app.goo.gl/x", address: "a", area: "b", city: "c" })).toBe("https://maps.app.goo.gl/x");
  });
});

describe("locked shops (D-20)", () => {
  it("allow only viewing and subscribing", () => {
    expect(actionAllowedInState("LOCKED", "subscription.manage")).toBe(true);
    expect(actionAllowedInState("LOCKED", "shop.view")).toBe(true);
    expect(actionAllowedInState("LOCKED", "vehicle.edit")).toBe(false);
    expect(actionAllowedInState("LOCKED", "booking.handle")).toBe(true); // D-55: to mark rentals already out as returned
    expect(actionAllowedInState("GRACE", "vehicle.edit")).toBe(true);
  });

  it("can't subscribe before approval, when rejected or suspended", () => {
    for (const s of ["PENDING_APPROVAL", "REJECTED", "SUSPENDED"] as const) expect(actionAllowedInState(s, "subscription.manage")).toBe(false);
  });

  it("close the dashboard for owners and staff, not for admins", () => {
    expect(dashboardClosed("LOCKED", "OWNER")).toBe(true);
    expect(dashboardClosed("LOCKED", "STAFF")).toBe(true);
    expect(dashboardClosed("LOCKED", "ADMIN")).toBe(false);
    expect(dashboardClosed("GRACE", "OWNER")).toBe(false);
  });

  it("only owners and admins manage the subscription", () => {
    expect(can("OWNER", "subscription.manage")).toBe(true);
    expect(can("ADMIN", "subscription.manage")).toBe(true);
    expect(can("STAFF", "subscription.manage")).toBe(false);
  });
});

describe("booking PDF permission (§6, D-22)", () => {
  it("owners and admins may export, staff may not; it works in every shop state, locked included", () => {
    expect(can("OWNER", "export.pdf")).toBe(true);
    expect(can("ADMIN", "export.pdf")).toBe(true);
    expect(can("STAFF", "export.pdf")).toBe(false);
    for (const st of ["PENDING_APPROVAL", "TRIAL", "ACTIVE", "GRACE", "LOCKED", "SUSPENDED", "REJECTED"] as const) {
      expect(actionAllowedInState(st, "export.pdf")).toBe(true);
    }
    expect(openWhenClosed("export.pdf")).toBe(true);
    expect(openWhenClosed("vehicle.edit")).toBe(false);
  });
});

describe("stats permission (§6, §14)", () => {
  it("owners and admins see stats, staff don't (it shows money); a locked shop doesn't open it", () => {
    expect(can("OWNER", "stats.view")).toBe(true);
    expect(can("ADMIN", "stats.view")).toBe(true);
    expect(can("STAFF", "stats.view")).toBe(false);
    expect(actionAllowedInState("ACTIVE", "stats.view")).toBe(true);
    expect(actionAllowedInState("LOCKED", "stats.view")).toBe(false);
    expect(openWhenClosed("stats.view")).toBe(false);
  });
});

describe("locked or suspended shop (D-20, D-55)", () => {
  it("keeps Bookings open to finish rentals already out; a suspended shop can't subscribe; everything else is closed", () => {
    for (const st of ["LOCKED", "SUSPENDED"] as const) {
      expect(actionAllowedInState(st, "booking.handle")).toBe(true);
      expect(actionAllowedInState(st, "vehicle.edit")).toBe(false);
      expect(actionAllowedInState(st, "block.manage")).toBe(false);
      expect(dashboardClosed(st, "OWNER")).toBe(true);
      expect(dashboardClosed(st, "STAFF")).toBe(true);
      expect(dashboardClosed(st, "ADMIN")).toBe(false);
    }
    expect(openWhenClosed("booking.handle")).toBe(true);
    expect(actionAllowedInState("SUSPENDED", "subscription.manage")).toBe(false);
    expect(actionAllowedInState("LOCKED", "subscription.manage")).toBe(true);
    expect(actionAllowedInState("PENDING_APPROVAL", "booking.handle")).toBe(true); // unchanged: editable state
    expect(actionAllowedInState("REJECTED", "booking.handle")).toBe(false);
  });
});
