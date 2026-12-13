CREATE TABLE "platform_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"payment_fee_bps" integer DEFAULT 236 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_settings_one_row" CHECK ("platform_settings"."id" = 1),
	CONSTRAINT "platform_settings_fee_bps" CHECK ("platform_settings"."payment_fee_bps" BETWEEN 0 AND 1000)
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "convenience_fee_paise" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_convenience_fee" CHECK ("bookings"."convenience_fee_paise" >= 0);--> statement-breakpoint
INSERT INTO "platform_settings" ("id", "payment_fee_bps") VALUES (1, 236) ON CONFLICT DO NOTHING;
