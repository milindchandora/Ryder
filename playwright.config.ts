/**
 * End-to-end tests (Phase 8): a real Chrome against a running RYDER server.
 * Start the app first (`npm run dev`), then `npm run test:e2e`. Uses the Chrome installed on this computer.
 * Tests create their own temporary customer and session and delete only those afterwards.
 */
import { defineConfig } from "@playwright/test";

process.loadEnvFile(".env.local");

export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  timeout: 90_000,
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    channel: "chrome",
    headless: true,
    viewport: { width: 390, height: 844 }, // a phone: RYDER is mobile-first
    trace: "retain-on-failure",
  },
});
