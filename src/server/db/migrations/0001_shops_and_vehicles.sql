CREATE TYPE "public"."accept_mode" AS ENUM('MANUAL', 'AUTO');--> statement-breakpoint
CREATE TYPE "public"."vehicle_status" AS ENUM('ACTIVE', 'MAINTENANCE', 'INACTIVE');--> statement-breakpoint
CREATE TABLE "branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"city_id" uuid NOT NULL,
	"address" text NOT NULL,
	"area" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "business_settings" (
	"business_id" uuid PRIMARY KEY NOT NULL,
	"accept_mode" "accept_mode" DEFAULT 'MANUAL' NOT NULL,
	"default_reservation_fee_paise" integer DEFAULT 10000 NOT NULL,
	"late_charge_enabled" boolean DEFAULT false NOT NULL,
	"late_charge_note" text,
	"buffer_min" integer DEFAULT 15 NOT NULL,
	"accept_timeout_min" integer DEFAULT 10 NOT NULL,
	"booking_window_days" integer DEFAULT 2 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_default_fee_positive" CHECK ("business_settings"."default_reservation_fee_paise" > 0),
	CONSTRAINT "settings_late_note_when_enabled" CHECK (NOT "business_settings"."late_charge_enabled" OR length(trim(coalesce("business_settings"."late_charge_note", ''))) > 0),
	CONSTRAINT "settings_buffer_non_negative" CHECK ("business_settings"."buffer_min" >= 0),
	CONSTRAINT "settings_timeout_positive" CHECK ("business_settings"."accept_timeout_min" > 0),
	CONSTRAINT "settings_window_positive" CHECK ("business_settings"."booking_window_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "opening_hours" (
	"business_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"open_minute" integer NOT NULL,
	"close_minute" integer NOT NULL,
	CONSTRAINT "opening_hours_business_id_weekday_pk" PRIMARY KEY("business_id","weekday"),
	CONSTRAINT "opening_hours_weekday" CHECK ("opening_hours"."weekday" BETWEEN 0 AND 6),
	CONSTRAINT "opening_hours_range" CHECK ("opening_hours"."open_minute" >= 0 AND "opening_hours"."open_minute" < "opening_hours"."close_minute" AND "opening_hours"."close_minute" <= 1440)
);
--> statement-breakpoint
CREATE TABLE "vehicle_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_photos_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"vehicle_type_id" uuid NOT NULL,
	"brand" text NOT NULL,
	"model" text NOT NULL,
	"registration_number" text NOT NULL,
	"model_year" integer,
	"description" text,
	"hourly_price_paise" integer NOT NULL,
	"day_price_paise" integer NOT NULL,
	"reservation_fee_paise" integer NOT NULL,
	"min_duration_hours" integer DEFAULT 1 NOT NULL,
	"security_deposit_paise" integer DEFAULT 0 NOT NULL,
	"status" "vehicle_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicles_registration_number_unique" UNIQUE("registration_number"),
	CONSTRAINT "vehicles_prices_positive" CHECK ("vehicles"."hourly_price_paise" > 0 AND "vehicles"."day_price_paise" > 0),
	CONSTRAINT "vehicles_fee_positive" CHECK ("vehicles"."reservation_fee_paise" > 0),
	CONSTRAINT "vehicles_min_duration" CHECK ("vehicles"."min_duration_hours" >= 1),
	CONSTRAINT "vehicles_deposit_non_negative" CHECK ("vehicles"."security_deposit_paise" >= 0),
	CONSTRAINT "vehicles_min_rent_covers_fee" CHECK (("vehicles"."min_duration_hours" / 24)::bigint * "vehicles"."day_price_paise"
          + least(("vehicles"."min_duration_hours" % 24)::bigint * "vehicles"."hourly_price_paise", "vehicles"."day_price_paise")
          >= "vehicles"."reservation_fee_paise")
);
--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "trial_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_hours" ADD CONSTRAINT "opening_hours_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_photos" ADD CONSTRAINT "vehicle_photos_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_vehicle_type_id_vehicle_types_id_fk" FOREIGN KEY ("vehicle_type_id") REFERENCES "public"."vehicle_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "branches_business_idx" ON "branches" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "vehicle_photos_vehicle_idx" ON "vehicle_photos" USING btree ("vehicle_id","position");--> statement-breakpoint
CREATE INDEX "vehicles_business_idx" ON "vehicles" USING btree ("business_id");