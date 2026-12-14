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

test("security headers are sent", async ({ request }) => {
  const res = await request.get("/");
  const h = res.headers();
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-powered-by"]).toBeUndefined();
});
