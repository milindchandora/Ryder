import { expect, test, type Page } from "@playwright/test";
import { confirmedTestBooking, endSession, removeTestCustomer, sessionFor } from "./helpers";
import { BOOKING_STATUS_LABEL } from "../../src/server/domain/booking/labels";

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
