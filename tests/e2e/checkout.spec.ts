import { expect, test } from "@playwright/test";
import { istDate, removeTestCustomer, testCustomerSession } from "./helpers";

test.afterAll(removeTestCustomer);

test("search → vehicle → reserve → checkout opens Razorpay, with nothing blocked by the security policy", async ({ page, context, baseURL }) => {
  const blocked: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) blocked.push(m.text());
  });
  page.on("pageerror", (e) => blocked.push(`page error: ${e.message}`));

  const token = await testCustomerSession();
  await context.addCookies([{ name: "ryder_session", value: token, url: baseURL! }]);

  const day = istDate(1);
  await page.goto(`/search?day=${day}&from=10:00&until=${day}&to=12:00`);
  // D-72: results come as one card per shop, each linking to its shop page.
  await expect(page.getByText(/(shop has|shops have) a vehicle free/)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('a[href^="/shops/"]').first()).toBeVisible();
  const card = page.locator('a[href^="/vehicles/"]').first();
  await expect(card).toBeVisible();
  await card.click();
  await page.waitForURL(/\/vehicles\//, { timeout: 30_000 });

  await expect(page.getByText("Online payment charge", { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Reserve — pay ₹/ }).click();
  await page.waitForURL(/\/checkout\//);
  await expect(page.getByText("We're holding this vehicle for you")).toBeVisible();

  const pay = page.getByRole("button", { name: /^Pay ₹[\d,]+ now$/ });
  await expect(pay).toBeEnabled({ timeout: 20_000 }); // Razorpay's script loaded
  await pay.click();
  // Razorpay's payment window is an iframe from razorpay.com.
  await expect.poll(() => page.frames().some((f) => /razorpay\.com/.test(f.url())), { timeout: 20_000 }).toBe(true);

  expect(blocked).toEqual([]);
});

test("Shops button → shop page (D-67, D-69): pick a number, reserve it", async ({ page, context, baseURL }) => {
  const token = await testCustomerSession();
  await context.addCookies([{ name: "ryder_session", value: token, url: baseURL! }]);

  const day = istDate(1);
  // D-69: the Shops button in the header lists every shop; each opens its page.
  await page.goto(`/search?day=${day}&from=15:00&until=${day}&to=17:00`);
  await page.getByRole("link", { name: "Shops", exact: true }).click();
  await page.waitForURL(/\/shops(\?|$)/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: /^Shops in / })).toBeVisible({ timeout: 30_000 });
  await page.locator('a[href^="/shops/"]').first().click();
  await page.waitForURL(/\/shops\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.getByText(/^\d+ of \d+ free$/).first()).toBeVisible({ timeout: 30_000 });

  // The first model with something free is open; pick a model that offers numbers, else reserve the open one.
  const open = page.locator("details[open]").first();
  const numbers = open.locator('input[name="vehicle"]:not([value="any"])');
  let picked: string | null = null;
  if ((await numbers.count()) > 0) {
    const chip = open.locator('label:has(input[name="vehicle"]:not([value="any"]))').first();
    picked = (await chip.innerText()).trim();
    await chip.click();
    await expect(numbers.first()).toBeChecked();
  }
  await open.getByRole("button", { name: /^Reserve — pay ₹/ }).click();
  await page.waitForURL(/\/checkout\//, { timeout: 30_000 });
  await expect(page.getByText("We're holding this vehicle for you")).toBeVisible();
  if (picked) await expect(page.getByText(picked).first()).toBeVisible();
});

test("home (D-70): a shop's swipe row opens the shop and its vehicles", async ({ page }) => {
  await page.goto("/");
  const all = page.getByRole("link", { name: /^All \d+ →$/ }).first();
  await expect(all).toBeVisible({ timeout: 30_000 });
  await all.click();
  await page.waitForURL(/\/shops\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.getByText(/^\d+ of \d+ free$|^None free$/).first()).toBeVisible({ timeout: 30_000 });

  await page.goto("/");
  await page.locator('ul a[href^="/vehicles/"]').first().click();
  await page.waitForURL(/\/vehicles\//, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("security headers are sent", async ({ request }) => {
  const res = await request.get("/");
  const h = res.headers();
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-powered-by"]).toBeUndefined();
});
