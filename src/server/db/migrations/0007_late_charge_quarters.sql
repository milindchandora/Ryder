ALTER TABLE "bookings" ADD COLUMN "late_charge_percent" integer;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "late_charge_percent" integer DEFAULT 25 NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD CONSTRAINT "settings_late_percent" CHECK ("business_settings"."late_charge_percent" BETWEEN 1 AND 100);
--> statement-breakpoint
-- D-09 changed 2026-12-09: the late return charge is on by default for every shop.
UPDATE "business_settings" SET "late_charge_enabled" = true;
