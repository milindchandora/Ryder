ALTER TABLE "business_settings" DROP CONSTRAINT "settings_late_note_when_enabled";--> statement-breakpoint
ALTER TABLE "business_settings" ALTER COLUMN "late_charge_enabled" SET DEFAULT true;--> statement-breakpoint
ALTER TABLE "bookings" DROP COLUMN "late_charge_note";--> statement-breakpoint
ALTER TABLE "business_settings" DROP COLUMN "late_charge_note";