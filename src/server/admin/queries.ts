/**
 * What the admin panel reads (§14 Admin: overview, shops, vehicles, customers, bookings, plans).
 * Read-only. Every caller must check the admin first (requireAdmin): these return every shop's data.
 */
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, lt, lte, ne, or, sql, sum, type SQL } from "drizzle-orm";
import {
  bookings,
  branches,
  businessMembers,
  businesses,
  cities,
  plans,
  subscriptionPayments,
  users,
  vehicles,
  type BusinessStatus,
} from "@/server/db/schema";
import type { BookingStatus } from "@/server/domain/booking/lifecycle";
import { countActiveVehicles, countActiveVehiclesByShop, shopVehicleLimit, shopVehicleLimits } from "@/server/subscriptions/limits";
import type { DbOrTx } from "@/server/bookings/core";

/** Bookings the shop served (same rule as the PDF and Stats, report.ts `counts`). */
const SERVED: BookingStatus[] = ["CONFIRMED", "ACTIVE", "COMPLETED"];
const DAY_MS = 24 * 60 * 60 * 1000;
/** Lists show at most this many rows; search narrows them. */
export const ADMIN_LIST_LIMIT = 200;

/** `%term%` for ILIKE, with the user's own % and _ taken literally. */
function like(q: string) {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Digits of a phone search, so "98765 43210" finds +919876543210. */
const digits = (q: string) => q.replace(/\D/g, "");

/** "#B6B269A3" → the range of booking ids starting with those hex digits, so the primary key finds them. */
export function uuidPrefixRange(q: string): { lo: string; hi: string } | null {
  const hex = q.toLowerCase().replace(/-/g, "");
  if (hex.length < 4 || hex.length > 32 || !/^[0-9a-f]+$/.test(hex)) return null;
  const uuid = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return { lo: uuid(hex.padEnd(32, "0")), hi: uuid(hex.padEnd(32, "f")) };
}

export async function platformOverview(db: DbOrTx, now: Date, monthStart: Date) {
  const [byState, [active], [customers], [month], [subs]] = await Promise.all([
    db.select({ status: businesses.status, n: count() }).from(businesses).groupBy(businesses.status),
    db.select({ n: count() }).from(vehicles).where(eq(vehicles.status, "ACTIVE")),
    db.select({ n: count() }).from(users).where(eq(users.isAdmin, false)),
    db
      .select({ n: count(), rent: sum(bookings.rentPaise).mapWith(Number) })
      .from(bookings)
      .where(and(inArray(bookings.status, SERVED), gte(bookings.startAt, monthStart), lt(bookings.startAt, now))),
    db
      .select({ n: count(), paise: sum(subscriptionPayments.amountPaise).mapWith(Number) })
      .from(subscriptionPayments)
      .where(and(eq(subscriptionPayments.status, "PAID"), gte(subscriptionPayments.paidAt, monthStart))),
  ]);
  const states = Object.fromEntries(byState.map((r) => [r.status, r.n])) as Partial<Record<BusinessStatus, number>>;
  return {
    states,
    shops: byState.reduce((n, r) => n + r.n, 0),
    activeVehicles: active.n,
    users: customers.n,
    monthBookings: month.n,
    monthRentPaise: month.rent ?? 0,
    monthPayments: subs.n,
    monthSubscriptionPaise: subs.paise ?? 0,
  };
}

export async function countPendingShops(db: DbOrTx): Promise<number> {
  const [r] = await db.select({ n: count() }).from(businesses).where(eq(businesses.status, "PENDING_APPROVAL"));
  return r.n;
}

/** Owner (first OWNER member) of each shop. */
async function ownersOf(db: DbOrTx, shopIds: string[]) {
  if (shopIds.length === 0) return new Map<string, { name: string | null; phone: string }>();
  const rows = await db
    .select({ businessId: businessMembers.businessId, name: users.name, phone: users.phone })
    .from(businessMembers)
    .innerJoin(users, eq(users.id, businessMembers.userId))
    .where(and(eq(businessMembers.role, "OWNER"), inArray(businessMembers.businessId, shopIds)))
    .orderBy(asc(businessMembers.createdAt));
  const map = new Map<string, { name: string | null; phone: string }>();
  for (const r of rows) if (!map.has(r.businessId)) map.set(r.businessId, { name: r.name, phone: r.phone });
  return map;
}

export async function listShops(db: DbOrTx, opts: { now: Date; status?: BusinessStatus; q?: string }) {
  const where: SQL[] = [];
  if (opts.status) where.push(eq(businesses.status, opts.status));
  if (opts.q) {
    const p = digits(opts.q);
    const any = [ilike(businesses.name, like(opts.q)), ilike(branches.area, like(opts.q))];
    if (p.length >= 4) any.push(ilike(businesses.contactPhone, like(p)));
    where.push(or(...any)!);
  }
  const shops = await db
    .select({
      id: businesses.id,
      name: businesses.name,
      status: businesses.status,
      createdAt: businesses.createdAt,
      trialEndsAt: businesses.trialEndsAt,
      paidUntil: businesses.paidUntil,
      contactPhone: businesses.contactPhone,
      planName: plans.name,
      area: branches.area,
      address: branches.address,
      city: cities.name,
    })
    .from(businesses)
    .innerJoin(cities, eq(cities.id, businesses.cityId))
    .leftJoin(branches, eq(branches.businessId, businesses.id))
    .leftJoin(plans, eq(plans.id, businesses.planId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(businesses.createdAt))
    .limit(ADMIN_LIST_LIMIT);

  const ids = shops.map((s) => s.id);
  const since = new Date(opts.now.getTime() - 30 * DAY_MS);
  const recent = ids.length
    ? await db
        .select({ businessId: bookings.businessId, n: count(), rent: sum(bookings.rentPaise).mapWith(Number) })
        .from(bookings)
        .where(and(inArray(bookings.businessId, ids), inArray(bookings.status, SERVED), gte(bookings.startAt, since), lt(bookings.startAt, opts.now)))
        .groupBy(bookings.businessId)
    : [];
  const recentOf = new Map(recent.map((r) => [r.businessId, r]));
  const owners = await ownersOf(db, ids);
  const active = await countActiveVehiclesByShop(db, ids);
  const limits = await shopVehicleLimits(db, ids, opts.now);

  return shops.map((s) => ({
    ...s,
    owner: owners.get(s.id) ?? null,
    activeVehicles: active.get(s.id) ?? 0,
    vehicleLimit: limits.get(s.id) ?? null,
    bookings30: recentOf.get(s.id)?.n ?? 0,
    rent30Paise: recentOf.get(s.id)?.rent ?? 0,
  }));
}

export async function shopStatusCounts(db: DbOrTx) {
  const rows = await db.select({ status: businesses.status, n: count() }).from(businesses).groupBy(businesses.status);
  return Object.fromEntries(rows.map((r) => [r.status, r.n])) as Partial<Record<BusinessStatus, number>>;
}

export async function getShopForAdmin(db: DbOrTx, businessId: string, now: Date) {
  const [shop] = await db
    .select({
      id: businesses.id,
      name: businesses.name,
      status: businesses.status,
      description: businesses.description,
      contactPhone: businesses.contactPhone,
      createdAt: businesses.createdAt,
      approvedAt: businesses.approvedAt,
      trialEndsAt: businesses.trialEndsAt,
      paidUntil: businesses.paidUntil,
      suspendedAt: businesses.suspendedAt,
      suspendedReason: businesses.suspendedReason,
      planName: plans.name,
      area: branches.area,
      address: branches.address,
      city: cities.name,
    })
    .from(businesses)
    .innerJoin(cities, eq(cities.id, businesses.cityId))
    .leftJoin(branches, eq(branches.businessId, businesses.id))
    .leftJoin(plans, eq(plans.id, businesses.planId))
    .where(eq(businesses.id, businessId))
    .limit(1);
  if (!shop) return null;
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const [[recent], members, owners] = await Promise.all([
    db
      .select({ n: count(), rent: sum(bookings.rentPaise).mapWith(Number) })
      .from(bookings)
      .where(and(eq(bookings.businessId, businessId), inArray(bookings.status, SERVED), gte(bookings.startAt, since), lt(bookings.startAt, now))),
    db
      .select({ role: businessMembers.role, name: users.name, phone: users.phone })
      .from(businessMembers)
      .innerJoin(users, eq(users.id, businessMembers.userId))
      .where(eq(businessMembers.businessId, businessId))
      .orderBy(asc(businessMembers.createdAt)),
    ownersOf(db, [businessId]),
  ]);
  return {
    ...shop,
    owner: owners.get(businessId) ?? null,
    staff: members.filter((m) => m.role === "STAFF"),
    activeVehicles: await countActiveVehicles(db, businessId),
    vehicleLimit: await shopVehicleLimit(db, businessId, now),
    bookings30: recent?.n ?? 0,
    rent30Paise: recent?.rent ?? 0,
  };
}

export async function listVehicles(db: DbOrTx, opts: { q?: string; businessId?: string }) {
  const where: SQL[] = [];
  if (opts.businessId) where.push(eq(vehicles.businessId, opts.businessId));
  if (opts.q) {
    const reg = opts.q.replace(/[\s-]/g, "");
    where.push(
      or(
        ilike(vehicles.registrationNumber, like(reg)),
        ilike(vehicles.brand, like(opts.q)),
        ilike(vehicles.model, like(opts.q)),
        ilike(businesses.name, like(opts.q)),
      )!,
    );
  }
  return db
    .select({
      id: vehicles.id,
      businessId: vehicles.businessId,
      shopName: businesses.name,
      brand: vehicles.brand,
      model: vehicles.model,
      registrationNumber: vehicles.registrationNumber,
      hourlyPricePaise: vehicles.hourlyPricePaise,
      dayPricePaise: vehicles.dayPricePaise,
      reservationFeePaise: vehicles.reservationFeePaise,
      minDurationHours: vehicles.minDurationHours,
      depositKind: vehicles.depositKind,
      securityDepositPaise: vehicles.securityDepositPaise,
      status: vehicles.status,
      suspendedReason: vehicles.suspendedReason,
    })
    .from(vehicles)
    .innerJoin(businesses, eq(businesses.id, vehicles.businessId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(asc(businesses.name), asc(vehicles.brand), asc(vehicles.model), asc(vehicles.registrationNumber))
    .limit(ADMIN_LIST_LIMIT);
}

/** Everyone who isn't an admin, with their bookings and any shop role. */
export async function listCustomers(db: DbOrTx, opts: { q?: string }) {
  const where: SQL[] = [eq(users.isAdmin, false)];
  if (opts.q) {
    const p = digits(opts.q);
    const any = [ilike(users.name, like(opts.q))];
    if (p.length >= 4) any.push(ilike(users.phone, like(p)));
    where.push(or(...any)!);
  }
  const people = await db
    .select({ id: users.id, name: users.name, phone: users.phone, createdAt: users.createdAt })
    .from(users)
    .where(and(...where))
    .orderBy(desc(users.createdAt))
    .limit(ADMIN_LIST_LIMIT);
  const ids = people.map((p) => p.id);
  if (ids.length === 0) return [];
  const [booked, roles] = await Promise.all([
    db
      .select({
        userId: bookings.customerId,
        all: count(),
        served: sql<number>`count(*) filter (where ${inArray(bookings.status, SERVED)})`.mapWith(Number),
        last: sql<Date | null>`max(${bookings.startAt})`.mapWith((v) => (v ? new Date(v) : null)),
      })
      .from(bookings)
      .where(and(inArray(bookings.customerId, ids), ne(bookings.status, "HOLD")))
      .groupBy(bookings.customerId),
    db
      .select({ userId: businessMembers.userId, role: businessMembers.role, shop: businesses.name, businessId: businesses.id })
      .from(businessMembers)
      .innerJoin(businesses, eq(businesses.id, businessMembers.businessId))
      .where(inArray(businessMembers.userId, ids)),
  ]);
  const bookedOf = new Map(booked.map((b) => [b.userId, b]));
  return people.map((p) => ({
    ...p,
    bookings: bookedOf.get(p.id)?.all ?? 0,
    served: bookedOf.get(p.id)?.served ?? 0,
    lastBookingAt: bookedOf.get(p.id)?.last ?? null,
    roles: roles.filter((r) => r.userId === p.id),
  }));
}

export async function listBookings(db: DbOrTx, opts: { q?: string; status?: BookingStatus; businessId?: string }) {
  // Checkouts still being paid are noise for admins; they're seen per shop in the calendar.
  const where: SQL[] = [ne(bookings.status, "HOLD"), or(ne(bookings.status, "EXPIRED"), isNotNull(bookings.acceptDeadline))!];
  if (opts.status) where.push(eq(bookings.status, opts.status));
  if (opts.businessId) where.push(eq(bookings.businessId, opts.businessId));
  if (opts.q) {
    // Scale: find the matching customers, vehicles, shops and booking numbers first, then each one's newest
    // bookings through its own index. (One OR across the joined tables read every booking: 4 s at 1M.)
    const q = opts.q.trim().replace(/^#/, "");
    const p = digits(q);
    const newest = (match: SQL) =>
      db.select({ id: bookings.id }).from(bookings).where(and(...where, match)).orderBy(desc(bookings.startAt)).limit(ADMIN_LIST_LIMIT);
    const people = db
      .select({ id: users.id })
      .from(users)
      .where(or(ilike(users.name, like(q)), p.length >= 4 ? ilike(users.phone, like(p)) : undefined));
    const fleet = db.select({ id: vehicles.id }).from(vehicles).where(ilike(vehicles.registrationNumber, like(q.replace(/[\s-]/g, ""))));
    const shops = db.select({ id: businesses.id }).from(businesses).where(ilike(businesses.name, like(q)));
    const range = uuidPrefixRange(q);
    const found = await Promise.all([
      newest(inArray(bookings.customerId, people)),
      newest(inArray(bookings.vehicleId, fleet)),
      newest(inArray(bookings.businessId, shops)),
      range ? newest(and(gte(bookings.id, range.lo), lte(bookings.id, range.hi))!) : [],
    ]);
    const ids = [...new Set(found.flat().map((r) => r.id))];
    if (ids.length === 0) return [];
    where.push(inArray(bookings.id, ids));
  }
  return db
    .select({
      id: bookings.id,
      businessId: bookings.businessId,
      shopName: businesses.name,
      status: bookings.status,
      startAt: bookings.startAt,
      endAt: bookings.endAt,
      rentPaise: bookings.rentPaise,
      reservationFeePaise: bookings.reservationFeePaise,
      vehicle: sql<string>`${vehicles.brand} || ' ' || ${vehicles.model}`,
      registrationNumber: vehicles.registrationNumber,
      customerName: users.name,
      customerPhone: users.phone,
    })
    .from(bookings)
    .innerJoin(businesses, eq(businesses.id, bookings.businessId))
    .innerJoin(vehicles, eq(vehicles.id, bookings.vehicleId))
    .innerJoin(users, eq(users.id, bookings.customerId))
    .where(and(...where))
    .orderBy(desc(bookings.startAt))
    .limit(ADMIN_LIST_LIMIT);
}

/** Every plan, with how many shops last paid for it. */
export async function listPlansForAdmin(db: DbOrTx) {
  const [rows, used] = await Promise.all([
    db.select().from(plans).orderBy(asc(plans.maxVehicles)),
    db.select({ planId: businesses.planId, n: count() }).from(businesses).where(isNotNull(businesses.planId)).groupBy(businesses.planId),
  ]);
  const usedOf = new Map(used.map((u) => [u.planId, u.n]));
  return rows.map((p) => ({ ...p, shops: usedOf.get(p.id) ?? 0 }));
}
