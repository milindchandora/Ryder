-- D-61: bookings in half hours, and a 30-minute gap after each booking.
ALTER TABLE "business_settings" ALTER COLUMN "buffer_min" SET DEFAULT 30;--> statement-breakpoint
UPDATE "business_settings" SET "buffer_min" = 30 WHERE "buffer_min" = 0;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "minutes" integer;--> statement-breakpoint
UPDATE "bookings" SET "minutes" = "hours" * 60;--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "minutes" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_minutes_half_hours" CHECK ("bookings"."minutes" > 0 AND "bookings"."minutes" % 30 = 0);
