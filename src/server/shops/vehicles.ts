/**
 * Vehicles, prices, reservation fees and photos.
 * D-06 (rent ≥ fee) is checked here on every save, and again by a database CHECK constraint.
 */
import { randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray, max, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/server/db";
import { branches, vehiclePhotos, vehicleTypes, vehicles, type VehicleStatus } from "@/server/db/schema";
import { parseRupeesToPaise, type Paise } from "@/lib/money";
import { MIN_RENT_BELOW_FEE, rentCoversFee } from "@/server/domain/pricing/rent";
import { cleanDepositDocument, type DepositKind } from "@/server/domain/pricing/deposit";
import { normalizeRegistration, parseRegistrationList } from "@/server/domain/shop/rules";
import { detectImageExt, type PhotoStorage } from "@/server/integrations/storage";
import { checkVehicleRoom } from "@/server/subscriptions/limits";
import type { Result } from "./shops";

const fail = (error: string) => ({ ok: false as const, error });

/** Raw form values (strings), as typed by the owner. Prices are in rupees. */
export type VehicleInput = {
  vehicleTypeId: string;
  brand: string;
  model: string;
  registrationNumber: string;
  modelYear: string;
  description: string;
  hourlyPrice: string;
  dayPrice: string;
  reservationFee: string;
  minDurationHours: string;
  securityDeposit: string;
  /** D-42: "MONEY" (default) or "DOCUMENT". */
  depositKind?: string;
  depositDocument?: string;
};

const LIMITS = {
  hourly: 50_000_00,
  day: 5_00_000_00,
  fee: 50_000_00,
  deposit: 10_00_000_00,
  minHours: 720,
};

const shape = z.object({
  vehicleTypeId: z.uuid(),
  brand: z.string().trim().min(1).max(60),
  model: z.string().trim().min(1).max(60),
  description: z.string().trim().max(1000),
});

function money(value: string, label: string, maxPaise: Paise, allowZero = false): Paise | string {
  const p = parseRupeesToPaise(value || (allowZero ? "0" : ""));
  if (p === null) return `Enter ${label} in rupees, e.g. 150.`;
  if ((!allowZero && p < 1_00) || p > maxPaise) return `${label[0].toUpperCase()}${label.slice(1)} is out of range.`;
  return p;
}

type ParsedVehicle = {
  vehicleTypeId: string;
  brand: string;
  model: string;
  registrationNumber: string;
  modelYear: number | null;
  description: string | null;
  hourlyPricePaise: Paise;
  dayPricePaise: Paise;
  reservationFeePaise: Paise;
  minDurationHours: number;
  securityDepositPaise: Paise;
  depositKind: DepositKind;
  depositDocument: string | null;
};

export function parseVehicleInput(input: VehicleInput, now: Date): Result<{ value: ParsedVehicle }> {
  const base = shape.safeParse(input);
  if (!base.success) return fail("Choose a vehicle type and fill in brand and model.");

  const registrationNumber = normalizeRegistration(input.registrationNumber);
  if (!registrationNumber) return fail("Enter a valid registration number, e.g. GJ06AB1234.");

  let modelYear: number | null = null;
  if (input.modelYear.trim()) {
    modelYear = Number(input.modelYear);
    if (!Number.isInteger(modelYear) || modelYear < 1990 || modelYear > now.getUTCFullYear() + 1) {
      return fail("Enter a valid model year.");
    }
  }

  const minDurationHours = Number(input.minDurationHours);
  if (!Number.isInteger(minDurationHours) || minDurationHours < 1 || minDurationHours > LIMITS.minHours) {
    return fail("Minimum rental must be a whole number of hours (1 or more).");
  }

  const hourly = money(input.hourlyPrice, "hourly price", LIMITS.hourly);
  if (typeof hourly === "string") return fail(hourly);
  const day = money(input.dayPrice, "24-hour price", LIMITS.day);
  if (typeof day === "string") return fail(day);
  const fee = money(input.reservationFee, "reservation fee", LIMITS.fee);
  if (typeof fee === "string") return fail(fee);
  const depositKind: DepositKind = input.depositKind === "DOCUMENT" ? "DOCUMENT" : "MONEY";
  let deposit: Paise = 0;
  let depositDocument: string | null = null;
  if (depositKind === "MONEY") {
    const d = money(input.securityDeposit, "security deposit", LIMITS.deposit, true);
    if (typeof d === "string") return fail(d);
    deposit = d;
  } else {
    const doc = cleanDepositDocument(input.depositDocument ?? "");
    if (typeof doc !== "string") return fail(doc.error);
    depositDocument = doc;
  }

  const value: ParsedVehicle = {
    vehicleTypeId: base.data.vehicleTypeId,
    brand: base.data.brand,
    model: base.data.model,
    description: base.data.description || null,
    registrationNumber,
    modelYear,
    hourlyPricePaise: hourly,
    dayPricePaise: day,
    reservationFeePaise: fee,
    minDurationHours,
    securityDepositPaise: deposit,
    depositKind,
    depositDocument,
  };
  if (!rentCoversFee(value)) return fail(MIN_RENT_BELOW_FEE);
  return { ok: true, value };
}

async function checkTypeAndRegistration(db: Db, v: ParsedVehicle, exceptVehicleId?: string): Promise<string | null> {
  const [type] = await db.select().from(vehicleTypes).where(eq(vehicleTypes.id, v.vehicleTypeId)).limit(1);
  if (!type?.isEnabled) return "This vehicle type isn't available on RYDER yet.";
  const [dup] = await db
    .select({ id: vehicles.id })
    .from(vehicles)
    .where(
      exceptVehicleId
        ? and(eq(vehicles.registrationNumber, v.registrationNumber), ne(vehicles.id, exceptVehicleId))
        : eq(vehicles.registrationNumber, v.registrationNumber),
    )
    .limit(1);
  return dup ? "A vehicle with this registration number is already listed on RYDER." : null;
}

function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
}

export async function createVehicle(
  db: Db,
  businessId: string,
  input: VehicleInput,
  now: Date,
): Promise<Result<{ vehicleId: string }>> {
  const parsed = parseVehicleInput(input, now);
  if (!parsed.ok) return parsed;
  const problem = await checkTypeAndRegistration(db, parsed.value);
  if (problem) return fail(problem);

  const [branch] = await db.select({ id: branches.id }).from(branches).where(eq(branches.businessId, businessId)).limit(1);
  if (!branch) return fail("Complete the shop profile first.");
  try {
    return await db.transaction(async (tx) => {
      const full = await checkVehicleRoom(tx, businessId, 1, now);
      if (full) return fail(full);
      const [v] = await tx
        .insert(vehicles)
        .values({ ...parsed.value, businessId, branchId: branch.id })
        .returning({ id: vehicles.id });
      return { ok: true as const, vehicleId: v.id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) return fail("A vehicle with this registration number is already listed on RYDER.");
    throw e;
  }
}

export async function updateVehicle(
  db: Db,
  businessId: string,
  vehicleId: string,
  input: VehicleInput,
  now: Date,
  /** Also give every other vehicle of the same model in this shop the same prices, fee, minimum and deposit. */
  opts: { applyToSameModel?: boolean } = {},
): Promise<Result> {
  const parsed = parseVehicleInput(input, now);
  if (!parsed.ok) return parsed;
  const problem = await checkTypeAndRegistration(db, parsed.value, vehicleId);
  if (problem) return fail(problem);
  try {
    return await db.transaction(async (tx): Promise<Result> => {
      // Same-model vehicles are found from the vehicle as it was (what the owner saw on the page).
      const siblings = opts.applyToSameModel ? await sameModelVehicles(tx, businessId, vehicleId) : [];
      const updated = await tx
        .update(vehicles)
        .set({ ...parsed.value, updatedAt: now })
        .where(and(eq(vehicles.id, vehicleId), eq(vehicles.businessId, businessId)))
        .returning({ id: vehicles.id });
      if (!updated.length) return fail("Vehicle not found.");
      if (siblings.length) {
        const p = parsed.value;
        await tx
          .update(vehicles)
          .set({
            hourlyPricePaise: p.hourlyPricePaise,
            dayPricePaise: p.dayPricePaise,
            reservationFeePaise: p.reservationFeePaise,
            minDurationHours: p.minDurationHours,
            depositKind: p.depositKind,
            securityDepositPaise: p.securityDepositPaise,
            depositDocument: p.depositDocument,
            updatedAt: now,
          })
          .where(and(eq(vehicles.businessId, businessId), inArray(vehicles.id, siblings.map((v) => v.id))));
      }
      return { ok: true };
    });
  } catch (e) {
    if (isUniqueViolation(e)) return fail("A vehicle with this registration number is already listed on RYDER.");
    throw e;
  }
}

const STATUSES: VehicleStatus[] = ["ACTIVE", "MAINTENANCE", "INACTIVE"];

export async function setVehicleStatus(db: Db, businessId: string, vehicleId: string, status: string, now = new Date()): Promise<Result> {
  if (!STATUSES.includes(status as VehicleStatus)) return fail("Unknown status.");
  return db.transaction(async (tx) => {
    const [v] = await tx
      .select({ status: vehicles.status })
      .from(vehicles)
      .where(and(eq(vehicles.id, vehicleId), eq(vehicles.businessId, businessId)))
      .limit(1);
    if (!v) return fail("Vehicle not found.");
    if (v.status === "SUSPENDED") return fail("RYDER has suspended this vehicle. Contact RYDER support.");
    // §11: switching a vehicle on must fit the plan's ACTIVE limit.
    if (status === "ACTIVE" && v.status !== "ACTIVE") {
      const full = await checkVehicleRoom(tx, businessId, 1, now);
      if (full) return fail(full);
    }
    await tx
      .update(vehicles)
      .set({ status: status as VehicleStatus, updatedAt: now })
      .where(and(eq(vehicles.id, vehicleId), eq(vehicles.businessId, businessId)));
    return { ok: true as const };
  });
}

// ─── Photos ───────────────────────────────────────────────────────────────────

/** Every vehicle has 2 to 6 photos (D-34, D-75). */
export const PHOTO_LIMITS = { minPerVehicle: 2, maxPerVehicle: 6, maxBytes: 5 * 1024 * 1024 };

const TOO_FEW_PHOTOS = `Add at least ${PHOTO_LIMITS.minPerVehicle} photos of the vehicle.`;
const TOO_MANY_PHOTOS = `A vehicle can have up to ${PHOTO_LIMITS.maxPerVehicle} photos.`;

/** Checks one uploaded photo's size and type (by its content, not its name). */
function checkPhoto(bytes: Uint8Array): Result<{ ext: NonNullable<ReturnType<typeof detectImageExt>> }> {
  if (bytes.byteLength === 0) return fail("Choose a photo to upload.");
  if (bytes.byteLength > PHOTO_LIMITS.maxBytes) return fail("Photo is too large (max 5 MB).");
  const ext = detectImageExt(bytes);
  if (!ext) return fail("Upload a JPG, PNG or WebP photo.");
  return { ok: true, ext };
}

/** Locks the vehicle row, so two uploads or removals at once can't pass the photo limits together. */
async function lockVehicle(tx: DbOrTx, businessId: string, vehicleId: string) {
  const [v] = await tx
    .select({ id: vehicles.id })
    .from(vehicles)
    .where(and(eq(vehicles.id, vehicleId), eq(vehicles.businessId, businessId)))
    .for("update")
    .limit(1);
  return v;
}

export async function addVehiclePhoto(
  db: Db,
  storage: PhotoStorage,
  businessId: string,
  vehicleId: string,
  bytes: Uint8Array,
): Promise<Result> {
  const checked = checkPhoto(bytes);
  if (!checked.ok) return checked;
  const [v] = await db
    .select({ id: vehicles.id })
    .from(vehicles)
    .where(and(eq(vehicles.id, vehicleId), eq(vehicles.businessId, businessId)))
    .limit(1);
  if (!v) return fail("Vehicle not found.");

  const storageKey = `vehicles/${vehicleId}/${randomUUID()}.${checked.ext}`;
  await storage.put(storageKey, bytes);
  const saved = await db.transaction(async (tx): Promise<Result> => {
    if (!(await lockVehicle(tx, businessId, vehicleId))) return fail("Vehicle not found.");
    const [{ n, last }] = await tx
      .select({ n: count(), last: max(vehiclePhotos.position) })
      .from(vehiclePhotos)
      .where(eq(vehiclePhotos.vehicleId, vehicleId));
    if (n >= PHOTO_LIMITS.maxPerVehicle) return fail(TOO_MANY_PHOTOS);
    await tx.insert(vehiclePhotos).values({ vehicleId, storageKey, position: (last ?? -1) + 1 });
    return { ok: true };
  });
  if (!saved.ok) await storage.delete(storageKey);
  return saved;
}

export async function removeVehiclePhoto(
  db: Db,
  storage: PhotoStorage,
  businessId: string,
  photoId: string,
): Promise<Result> {
  const [photo] = await db
    .select({ id: vehiclePhotos.id, vehicleId: vehiclePhotos.vehicleId, storageKey: vehiclePhotos.storageKey })
    .from(vehiclePhotos)
    .innerJoin(vehicles, eq(vehicles.id, vehiclePhotos.vehicleId))
    .where(and(eq(vehiclePhotos.id, photoId), eq(vehicles.businessId, businessId)))
    .limit(1);
  if (!photo) return fail("Photo not found.");
  const removed = await db.transaction(async (tx): Promise<Result> => {
    if (!(await lockVehicle(tx, businessId, photo.vehicleId))) return fail("Photo not found.");
    const [{ n }] = await tx.select({ n: count() }).from(vehiclePhotos).where(eq(vehiclePhotos.vehicleId, photo.vehicleId));
    if (n <= PHOTO_LIMITS.minPerVehicle) {
      return fail(`A vehicle needs at least ${PHOTO_LIMITS.minPerVehicle} photos. Add the new photo first, then remove this one.`);
    }
    const gone = await tx.delete(vehiclePhotos).where(eq(vehiclePhotos.id, photo.id)).returning({ id: vehiclePhotos.id });
    return gone.length ? { ok: true } : fail("Photo not found.");
  });
  if (removed.ok) await storage.delete(photo.storageKey);
  return removed;
}

/** Runs `work` on every item, at most `limit` at a time; waits for each batch to finish, then throws if any failed. */
async function inBatches<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += limit) {
    const results = await Promise.allSettled(items.slice(i, i + limit).map(work));
    const failed = results.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
  }
}

/**
 * Adds one or more vehicles of the same model together with their photos (D-75): all or nothing.
 * `photos.uploads` are new photos; for "Add another like this", `photos.copy` also copies the chosen photos of that
 * vehicle (the owner can drop some and add others). Together 2–6. Every new vehicle gets its own copy of each photo,
 * so removing one never touches another vehicle.
 */
export async function createVehiclesWithPhotos(
  db: Db,
  storage: PhotoStorage,
  businessId: string,
  input: VehicleInput,
  registrationText: string,
  photos: { uploads: Uint8Array[]; copy?: { fromVehicleId: string; photoIds: string[] } },
  now: Date,
): Promise<Result<{ vehicleIds: string[] }>> {
  const kept = photos.copy ? new Set(photos.copy.photoIds) : new Set<string>();
  if (kept.size + photos.uploads.length < PHOTO_LIMITS.minPerVehicle) return fail(TOO_FEW_PHOTOS);
  if (kept.size + photos.uploads.length > PHOTO_LIMITS.maxPerVehicle) return fail(TOO_MANY_PHOTOS);
  const files: { bytes: Uint8Array; ext: string }[] = [];
  if (photos.copy && kept.size) {
    // Only photos of that vehicle, in this shop, in their own order.
    const source = await getVehicle(db, businessId, photos.copy.fromVehicleId);
    if (!source) return fail("Vehicle not found.");
    for (const p of source.photos.filter((p) => kept.has(p.id))) {
      const bytes = await storage.get(p.storageKey);
      const ext = bytes && detectImageExt(bytes);
      if (bytes && ext) files.push({ bytes, ext });
    }
  }
  for (const bytes of photos.uploads) {
    const checked = checkPhoto(bytes);
    if (!checked.ok) return checked;
    files.push({ bytes, ext: checked.ext });
  }
  if (files.length < PHOTO_LIMITS.minPerVehicle) return fail(TOO_FEW_PHOTOS);

  const created = await createVehicles(db, businessId, input, registrationText, now);
  if (!created.ok) return created;

  const rows = created.vehicleIds.flatMap((vehicleId) =>
    files.map((f, position) => ({ vehicleId, position, bytes: f.bytes, storageKey: `vehicles/${vehicleId}/${randomUUID()}.${f.ext}` })),
  );
  const uploaded: string[] = [];
  try {
    await inBatches(rows, 6, async (r) => {
      await storage.put(r.storageKey, r.bytes);
      uploaded.push(r.storageKey);
    });
    await db.insert(vehiclePhotos).values(rows.map(({ vehicleId, storageKey, position }) => ({ vehicleId, storageKey, position })));
    return created;
  } catch {
    // Undo: the vehicles are brand new (no bookings yet), so they and their photos go again.
    await db.delete(vehicles).where(and(eq(vehicles.businessId, businessId), inArray(vehicles.id, created.vehicleIds)));
    await inBatches(uploaded, 6, (k) => storage.delete(k).catch(() => undefined));
    return fail("The photos couldn't be saved, so the vehicle wasn't added. Please try again.");
  }
}

// ─── Reads ────────────────────────────────────────────────────────────────────

export async function listVehicles(db: Db, businessId: string) {
  return db
    .select({ vehicle: vehicles, typeName: vehicleTypes.name })
    .from(vehicles)
    .innerJoin(vehicleTypes, eq(vehicleTypes.id, vehicles.vehicleTypeId))
    .where(eq(vehicles.businessId, businessId))
    .orderBy(asc(vehicles.brand), asc(vehicles.model), asc(vehicles.registrationNumber));
}

export async function getVehicle(db: Db, businessId: string, vehicleId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(vehicleId)) return null;
  const [vehicle] = await db
    .select()
    .from(vehicles)
    .where(and(eq(vehicles.id, vehicleId), eq(vehicles.businessId, businessId)))
    .limit(1);
  if (!vehicle) return null;
  const photos = await db
    .select()
    .from(vehiclePhotos)
    .where(eq(vehiclePhotos.vehicleId, vehicleId))
    .orderBy(asc(vehiclePhotos.position));
  return { vehicle, photos };
}

export async function listEnabledVehicleTypes(db: Db) {
  return db.select().from(vehicleTypes).where(eq(vehicleTypes.isEnabled, true)).orderBy(asc(vehicleTypes.name));
}

// ─── Several vehicles of the same model ──────────────────────────────────────

type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Other vehicles in this shop with the same type, brand and model (ignoring case). */
export async function sameModelVehicles(db: DbOrTx, businessId: string, vehicleId: string) {
  const [v] = await db.select().from(vehicles).where(and(eq(vehicles.id, vehicleId), eq(vehicles.businessId, businessId))).limit(1);
  if (!v) return [];
  return db
    .select({ id: vehicles.id, registrationNumber: vehicles.registrationNumber })
    .from(vehicles)
    .where(
      and(
        eq(vehicles.businessId, businessId),
        ne(vehicles.id, vehicleId),
        eq(vehicles.vehicleTypeId, v.vehicleTypeId),
        sql`lower(${vehicles.brand}) = lower(${v.brand})`,
        sql`lower(${vehicles.model}) = lower(${v.model})`,
      ),
    )
    .orderBy(asc(vehicles.registrationNumber));
}

/**
 * Adds one or more vehicles of the same model at once: same details and prices, one registration number each.
 * All or nothing — if any number is invalid or already on RYDER, none are added.
 */
export async function createVehicles(
  db: Db,
  businessId: string,
  input: VehicleInput,
  registrationText: string,
  now: Date,
): Promise<Result<{ vehicleIds: string[] }>> {
  const list = parseRegistrationList(registrationText);
  if (!list.ok) return fail(list.error);
  const parsed = parseVehicleInput({ ...input, registrationNumber: list.registrations[0] }, now);
  if (!parsed.ok) return parsed;
  const problem = await checkTypeAndRegistration(db, parsed.value);
  if (problem) return fail(problem);
  const taken = await db
    .select({ reg: vehicles.registrationNumber })
    .from(vehicles)
    .where(inArray(vehicles.registrationNumber, list.registrations));
  if (taken.length) return fail(`Already listed on RYDER: ${taken.map((t) => t.reg).join(", ")}.`);

  const [branch] = await db.select({ id: branches.id }).from(branches).where(eq(branches.businessId, businessId)).limit(1);
  if (!branch) return fail("Complete the shop profile first.");
  try {
    return await db.transaction(async (tx) => {
      const full = await checkVehicleRoom(tx, businessId, list.registrations.length, now);
      if (full) return fail(full);
      const rows = await tx
        .insert(vehicles)
        .values(list.registrations.map((registrationNumber) => ({ ...parsed.value, registrationNumber, businessId, branchId: branch.id })))
        .returning({ id: vehicles.id });
      return { ok: true as const, vehicleIds: rows.map((r) => r.id) };
    });
  } catch (e) {
    if (isUniqueViolation(e)) return fail("One of these registration numbers is already listed on RYDER.");
    throw e;
  }
}

