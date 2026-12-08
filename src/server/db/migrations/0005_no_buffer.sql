ALTER TABLE "business_settings" ALTER COLUMN "buffer_min" SET DEFAULT 0;--> statement-breakpoint
-- D-14 changed 2026-12-09: no buffer between bookings for every existing shop.
UPDATE "business_settings" SET "buffer_min" = 0;
