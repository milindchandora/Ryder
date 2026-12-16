import { expect, test, type Page } from "@playwright/test";
import { confirmedTestBooking, endSession, removeTestCustomer, sessionFor, withDb } from "./helpers";
import { BOOKING_STATUS_LABEL } from "../../src/server/domain/booking/labels";
import { getPhotoStorage } from "../../src/server/integrations/storage";

// The demo shop with automatic accept (seeded owner +919000000003). The test makes its own booking and session.
const SHOP = "Demo Rentals 2";
const OWNER = "+919000000003";

const ownerTokens: string[] = [];
test.afterAll(async () => {
  for (const t of ownerTokens) await endSession(t); // every session this file made, and only those
  await removeTestCustomer();
});

async function asOwner(page: Page, baseURL: string) {
  const { token } = await sessionFor(OWNER);
  ownerTokens.push(token);
  await page.context().addCookies([{ name: "ryder_session", value: token, url: baseURL }]);
}

test("shop: another vehicle for a waiting customer, hand over, take back", async ({ page, baseURL }) => {
  const { businessId, bookingId, vehicleId } = await confirmedTestBooking(SHOP);
  await asOwner(page, baseURL!);

  // The bookings list shows it under upcoming pickups.
  await page.goto(`/business/${businessId}/bookings`);
  await expect(page.getByRole("heading", { name: /Upcoming pickups/ })).toBeVisible({ timeout: 30_000 });
  await page.locator(`a[href$="/bookings/${bookingId}"]`).first().click();
  await page.waitForURL(new RegExp(`/bookings/${bookingId}`), { timeout: 30_000 });

  // D-64: give another vehicle (the first one offered), then the page shows the new number.
  const before = await page.locator("h2, h3").filter({ hasText: "·" }).first().innerText();
  await page.getByText(/Booked vehicle not available\?/).click();
  const firstOption = page.locator('input[name="pick"]').first();
  await expect(firstOption).toBeVisible();
  await page.getByRole("button", { name: "Next: confirm with the customer" }).click();
  // D-73: both must agree; without the ticks the browser won't send it.
  await expect(page.getByText("Give this vehicle instead?")).toBeVisible();
  await page.getByLabel("I agree to give this vehicle to the customer.").check();
  await page.getByLabel("The customer agreed to this vehicle and the new rent.").check();
  await page.getByRole("button", { name: "Yes, we both agree — give this vehicle" }).click();
  await expect(page.getByText("Vehicle changed. The customer has been sent the new details.")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("h2, h3").filter({ hasText: "·" }).first()).not.toHaveText(before);
  expect(vehicleId).toBeTruthy();

  // Pickup needs "documents verified".
  await page.getByLabel(/Documents verified/).check();
  await page.getByRole("button", { name: /hand over vehicle/ }).click();
  await expect(page.getByRole("heading", { name: "Return" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("paragraph").filter({ hasText: new RegExp(`^${BOOKING_STATUS_LABEL.ACTIVE}$`) })).toBeVisible();

  // Return.
  await page.getByRole("button", { name: "Mark returned" }).click();
  await expect(page.getByRole("paragraph").filter({ hasText: new RegExp(`^${BOOKING_STATUS_LABEL.COMPLETED}$`) })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Mark returned" })).toHaveCount(0);
});

test("owner: subscription page and booking PDF page open", async ({ page, baseURL }) => {
  const businessId = await shopId();
  await asOwner(page, baseURL!);

  await page.goto(`/business/${businessId}/subscription`);
  await expect(page.getByText(/Starter|Growth|Pro/).first()).toBeVisible({ timeout: 30_000 });

  await page.goto(`/business/${businessId}/export`);
  const pdf = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByRole("link", { name: /Download/i }).or(page.getByRole("button", { name: /Download/i })).first().click();
  const file = await pdf;
  expect(file.suggestedFilename()).toMatch(/^ryder-bookings-.*\.pdf$/);
});

async function shopId(): Promise<string> {
  const { withDb } = await import("./helpers");
  return withDb(async (c) => (await c.query(`SELECT id FROM businesses WHERE name = $1`, [SHOP])).rows[0].id);
}

// D-74: an owner adds a photo, it shows (from Cloudinary when STORAGE_PROVIDER=cloudinary), and removing it deletes it.
// A tiny valid PNG; the browser re-encodes it as JPEG before upload, as it does with phone photos.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test("owner: add a vehicle photo, see it, remove it", async ({ page, baseURL }) => {
  const started = new Date();
  const { businessId, vehicleId } = await withDb(async (c) => {
    const { rows: [v] } = await c.query(
      `SELECT v.id AS "vehicleId", v.business_id AS "businessId" FROM vehicles v JOIN businesses b ON b.id = v.business_id
       WHERE b.name = $1 AND (SELECT count(*) FROM vehicle_photos p WHERE p.vehicle_id = v.id) < 6 ORDER BY v.registration_number LIMIT 1`,
      [SHOP],
    );
    return v as { businessId: string; vehicleId: string };
  });
  try {
    await asOwner(page, baseURL!);
    await page.goto(`/business/${businessId}/vehicles/${vehicleId}`);
    const photos = page.locator('figure img');
    await expect(page.getByRole("button", { name: "Add photo" })).toBeVisible({ timeout: 30_000 });
    const before = await photos.count();

    await page.locator('input[type="file"]').setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: PNG });
    await expect(photos).toHaveCount(before + 1, { timeout: 30_000 });
    const added = photos.last();
    const src = (await added.getAttribute("src"))!;
    if (process.env.STORAGE_PROVIDER === "cloudinary") expect(src).toMatch(/^https:\/\/res\.cloudinary\.com\//);
    // It really loads (not blocked by the security policy, not missing).
    await expect.poll(() => added.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { timeout: 20_000 }).toBe(true);

    page.once("dialog", (d) => d.accept());
    await page.locator("figure").last().getByRole("button", { name: "Remove photo" }).click();
    await expect(photos).toHaveCount(before, { timeout: 20_000 });
    // With only 2 photos left, none can be removed (D-75).
    if (before <= 2) await expect(page.getByRole("button", { name: "Remove photo" })).toHaveCount(0);
  } finally {
    // If the test stopped half way, take its photo row off the demo vehicle again (only rows made during this test).
    await withDb((c) => c.query(`DELETE FROM vehicle_photos WHERE vehicle_id = $1 AND created_at >= $2`, [vehicleId, started]));
  }
});

test("owner: a new vehicle needs at least 2 photos (D-75)", async ({ page, baseURL }) => {
  const REG = "GJ06ZZ9901";
  const REG2 = "GJ06ZZ9902";
  const businessId = await withDb(async (c) => (await c.query(`SELECT id FROM businesses WHERE name = $1`, [SHOP])).rows[0].id as string);
  try {
    await asOwner(page, baseURL!);
    await page.goto(`/business/${businessId}/vehicles/new`);
    await expect(page.getByRole("button", { name: "Choose photos" })).toBeVisible({ timeout: 30_000 });
    await page.locator('input[name="brand"]').fill("Test");
    await page.locator('input[name="model"]').fill("E2E Scooter");
    await page.locator('textarea[name="registrationNumbers"], input[name="registrationNumbers"]').fill(REG);
    await page.locator('input[name="hourlyPrice"]').fill("120");
    await page.locator('input[name="dayPrice"]').fill("500");
    const chooser = page.locator('input[type="file"]:not([name])');

    await chooser.setInputFiles({ name: "one.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByText("1 of 6 · add 1 more")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Add at least 2 photos of the vehicle.")).toBeVisible({ timeout: 30_000 });

    await chooser.setInputFiles({ name: "two.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByText("2 of 6", { exact: true })).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Vehicle saved with its photos.")).toBeVisible({ timeout: 60_000 });
    const photos = page.locator("figure img");
    await expect(photos).toHaveCount(2);
    await expect.poll(() => photos.first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { timeout: 20_000 }).toBe(true);
    await expect(page.getByRole("button", { name: "Remove photo" })).toHaveCount(0);

    // "Add another like this": starts with the 2 copied photos; drop one, add a new one, save.
    await page.getByRole("link", { name: "+ Add another like this" }).click();
    await expect(page.getByText("2 of 6", { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Remove photo 2" }).click();
    await expect(page.getByText("1 of 6 · add 1 more")).toBeVisible();
    await page.locator('form:visible input[type="file"]:not([name])').setInputFiles({ name: "three.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByText("2 of 6", { exact: true })).toBeVisible({ timeout: 10_000 });
    await page.locator('form:visible textarea[name="registrationNumbers"]').fill(REG2);
    await page.locator("form:visible").getByRole("button", { name: "Save" }).click();
    // The first vehicle's page stays (hidden) in the document, so look only at what is shown.
    await expect(page.getByText("Vehicle saved with its photos.").filter({ visible: true })).toBeVisible({ timeout: 60_000 });
    // The new vehicle's page: its 2 photos (one copied, one new) carry its number.
    await expect(page.getByRole("img", { name: new RegExp(REG2) }).filter({ visible: true })).toHaveCount(2);
  } finally {
    // Remove only this test's vehicles and their photo files.
    const keys = await withDb(async (c) => {
      const { rows } = await c.query(
        `SELECT p.storage_key FROM vehicle_photos p JOIN vehicles v ON v.id = p.vehicle_id WHERE v.registration_number = ANY($1)`,
        [[REG, REG2]],
      );
      await c.query(`DELETE FROM vehicles WHERE registration_number = ANY($1) AND business_id = $2`, [[REG, REG2], businessId]);
      return rows.map((r) => r.storage_key as string);
    });
    for (const k of keys) await getPhotoStorage().delete(k);
  }
});
