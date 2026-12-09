CREATE TYPE "public"."deposit_kind" AS ENUM('MONEY', 'DOCUMENT');--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "deposit_kind" "deposit_kind" DEFAULT 'MONEY' NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "deposit_document" text;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "deposit_kind" "deposit_kind" DEFAULT 'MONEY' NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "deposit_document" text;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_deposit_kind" CHECK (("vehicles"."deposit_kind" = 'MONEY' AND "vehicles"."deposit_document" IS NULL) OR ("vehicles"."deposit_kind" = 'DOCUMENT' AND "vehicles"."deposit_document" IS NOT NULL AND "vehicles"."security_deposit_paise" = 0));