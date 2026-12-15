/**
 * Shop sign-up, approval, profile, opening hours, fees and late charge text.
 * Callers must authorize first (access.ts); these functions validate input and enforce data rules.
 */
import { coordsFromMapsUrl, parseLatLng } from "@/server/domain/shop/location";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/server/db";
import {
  branches,
  businessMembers,
  businessSettings,
  businesses,
  cities,
  openingHours,
  type AcceptMode,
} from "@/server/db/schema";
import { parseRupeesToPaise } from "@/lib/money";
import { normalizeIndianMobile } from "@/lib/phone";
import { parseDayHours, type DayHours, type Weekday } from "@/server/domain/shop/opening-hours";
import { trialEndsAt } from "@/server/domain/subscription/stages";
import { normalizeMapsUrl } from "@/server/domain/shop/maps";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const fail = (error: string) => ({ ok: false as const, error });

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null);

const profileSchema = z.object({
  name: text(80),
  contactPhone: z.string(),
  address: text(300),
  area: text(80),
  mapsUrl: z.string().optional().default(""),
  description: optionalText(1000),
  /** D-71: the shop's position, typed or filled in by "Use my current location". Optional. */
  latitude: z.string().optional().default(""),
  longitude: z.string().optional().default(""),
});

export type ProfileInput = z.input<typeof profileSchema>;

type Profile = Omit<z.output<typeof profileSchema>, "mapsUrl" | "latitude" | "longitude"> & {
  contactPhone: string;
  mapsUrl: string | null;
  latitude: number | null;
  longitude: number | null;
};

function parseProfile(input: ProfileInput): Result<{ value: Profile }> {
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) return fail("Fill in the shop name, address and area.");
  const contactPhone = normalizeIndianMobile(parsed.data.contactPhone);
  if (!contactPhone) return fail("Enter a valid 10-digit mobile number for the shop.");
  const mapsUrl = normalizeMapsUrl(parsed.data.mapsUrl);
  if (mapsUrl === "INVALID") return fail("Paste the shop's link from Google Maps (Share → Copy link).");
  const typed = parseLatLng(parsed.data.latitude, parsed.data.longitude);
  if (typed === "INVALID") return fail("Shop location: tap “Use my current location” at the shop, or enter both latitude and longitude.");
  // No position typed: a full Google Maps link often carries one.
  const at = typed ?? coordsFromMapsUrl(mapsUrl);
  return { ok: true, value: { ...parsed.data, contactPhone, mapsUrl, latitude: at?.lat ?? null, longitude: at?.lng ?? null } };
}

/** Opening hours as typed in the form: weekday → { open, close } or closed. */
export type HoursInput = { weekday: Weekday; closed: boolean; open: string; close: string }[];

function parseHours(input: HoursInput): Result<{ hours: DayHours[] }> {
  const hours: DayHours[] = [];
  for (const d of input) {
    if (d.closed) continue;
    const r = parseDayHours(d.open, d.close);
    if (typeof r === "string") return fail(r);
    hours.push({ weekday: d.weekday, ...r });
  }
  if (hours.length === 0) return fail("The shop must be open at least one day a week.");
  return { ok: true, hours };
}

// ─── Sign-up and approval ─────────────────────────────────────────────────────

export type SignupInput = ProfileInput & { cityId: string; hours: HoursInput };

/** A logged-in user registers a shop. It waits for admin approval; the user becomes its owner. */
export async function registerShop(db: Db, userId: string, input: SignupInput): Promise<Result<{ businessId: string }>> {
  const profile = parseProfile(input);
  if (!profile.ok) return profile;
  const hours = parseHours(input.hours);
  if (!hours.ok) return hours;

  const [city] = await db.select().from(cities).where(eq(cities.id, input.cityId)).limit(1);
  if (!city?.isActive) return fail("Choose a city where RYDER is available.");

  const [existing] = await db.select().from(businessMembers).where(eq(businessMembers.userId, userId)).limit(1);
  if (existing) return fail("This number is already linked to a shop.");

  const p = profile.value;
  const businessId = await db.transaction(async (tx) => {
    const [b] = await tx
      .insert(businesses)
      .values({ name: p.name, cityId: city.id, contactPhone: p.contactPhone, description: p.description })
      .returning({ id: businesses.id });
    await tx.insert(businessMembers).values({ businessId: b.id, userId, role: "OWNER" });
    await tx.insert(businessSettings).values({ businessId: b.id });
    await tx.insert(branches).values({ businessId: b.id, cityId: city.id, address: p.address, area: p.area, mapsUrl: p.mapsUrl, latitude: p.latitude, longitude: p.longitude });
    await tx.insert(openingHours).values(hours.hours.map((h) => ({ businessId: b.id, ...h })));
    return b.id;
  });
  return { ok: true, businessId };
}

/** Admin approves a pending shop: the 30-day trial starts now (D-19). */
export async function approveShop(db: Db, businessId: string, now: Date): Promise<Result> {
  const updated = await db
    .update(businesses)
    .set({ status: "TRIAL", approvedAt: now, trialEndsAt: trialEndsAt(now) })
    .where(and(eq(businesses.id, businessId), eq(businesses.status, "PENDING_APPROVAL")))
    .returning({ id: businesses.id });
  return updated.length ? { ok: true } : fail("Only shops waiting for approval can be approved.");
}

export async function rejectShop(db: Db, businessId: string): Promise<Result> {
  const updated = await db
    .update(businesses)
    .set({ status: "REJECTED" })
    .where(and(eq(businesses.id, businessId), eq(businesses.status, "PENDING_APPROVAL")))
    .returning({ id: businesses.id });
  return updated.length ? { ok: true } : fail("Only shops waiting for approval can be rejected.");
}

/** D-15/D-47: the owner (or admin) chooses MANUAL or AUTO. Bookings already made keep the mode they were made with. */
export async function setAcceptMode(db: Db, businessId: string, mode: AcceptMode): Promise<Result> {
  if (mode !== "MANUAL" && mode !== "AUTO") return fail("Unknown accept mode.");
  await db
    .update(businessSettings)
    .set({ acceptMode: mode, updatedAt: new Date() })
    .where(eq(businessSettings.businessId, businessId));
  return { ok: true };
}

// ─── Profile, hours, fees ─────────────────────────────────────────────────────

export async function updateProfile(db: Db, businessId: string, input: ProfileInput): Promise<Result> {
  const profile = parseProfile(input);
  if (!profile.ok) return profile;
  const p = profile.value;
  await db.transaction(async (tx) => {
    await tx
      .update(businesses)
      .set({ name: p.name, contactPhone: p.contactPhone, description: p.description })
      .where(eq(businesses.id, businessId));
    await tx
      .update(branches)
      .set({ address: p.address, area: p.area, mapsUrl: p.mapsUrl, latitude: p.latitude, longitude: p.longitude })
      .where(eq(branches.businessId, businessId));
  });
  return { ok: true };
}

export async function setOpeningHours(db: Db, businessId: string, input: HoursInput): Promise<Result> {
  const hours = parseHours(input);
  if (!hours.ok) return hours;
  await db.transaction(async (tx) => {
    await tx.delete(openingHours).where(eq(openingHours.businessId, businessId));
    await tx.insert(openingHours).values(hours.hours.map((h) => ({ businessId, ...h })));
  });
  return { ok: true };
}

/** D-03: the fee new vehicles start with. Existing vehicles keep their own fee. */
export async function setDefaultReservationFee(db: Db, businessId: string, feeRupees: string): Promise<Result> {
  const fee = parseRupeesToPaise(feeRupees);
  if (fee === null || fee < 1_00 || fee > 50_000_00) return fail("Enter a reservation fee between ₹1 and ₹50,000.");
  await db
    .update(businessSettings)
    .set({ defaultReservationFeePaise: fee, updatedAt: new Date() })
    .where(eq(businessSettings.businessId, businessId));
  return { ok: true };
}

/** §10.4: the late return charge is on by default; the owner may switch it off (or back on). */
export async function setLateCharge(db: Db, businessId: string, enabled: boolean): Promise<Result> {
  await db
    .update(businessSettings)
    .set({ lateChargeEnabled: enabled, updatedAt: new Date() })
    .where(eq(businessSettings.businessId, businessId));
  return { ok: true };
}

// ─── Reads ────────────────────────────────────────────────────────────────────

export async function getShopDetails(db: Db, businessId: string) {
  const [row] = await db
    .select({ business: businesses, settings: businessSettings, branch: branches, city: cities })
    .from(businesses)
    .innerJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
    .innerJoin(branches, eq(branches.businessId, businesses.id))
    .innerJoin(cities, eq(cities.id, businesses.cityId))
    .where(eq(businesses.id, businessId))
    .limit(1);
  if (!row) return null;
  const hours = await db
    .select({ weekday: openingHours.weekday, openMinute: openingHours.openMinute, closeMinute: openingHours.closeMinute })
    .from(openingHours)
    .where(eq(openingHours.businessId, businessId))
    .orderBy(asc(openingHours.weekday));
  return { ...row, hours: hours as DayHours[] };
}

export type ShopDetails = NonNullable<Awaited<ReturnType<typeof getShopDetails>>>;
